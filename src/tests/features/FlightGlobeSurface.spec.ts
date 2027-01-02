import { afterEach, expect, it, vi } from 'vitest';
import {
  type AbstractMesh,
  DirectionalLight,
  NullEngine,
  PBRMaterial,
  Quaternion,
  Scene,
  type UniformBuffer,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { FlightGlobeSurface } from '@/models/starship/FlightGlobeSurface';
import { flightMetresPerSceneUnit } from '@/models/starship/FlightSceneFrame';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';
import type { LiveMapTile, LiveMapRequest } from '@/models/navigation/LiveMapTypes';

afterEach(() => vi.restoreAllMocks());
function tile(request?: LiveMapRequest): LiveMapTile {
  const size = request ? 128 * 2 ** request.lod : 18432;
  return {
    key: request ? `${request.lod}:${request.x}:${request.z}` : 'overview',
    chart: 'raster',
    x: request?.x ?? 0,
    z: request?.z ?? 0,
    lod: request?.lod ?? 8,
    width: 4,
    height: 2,
    bounds: {
      x: (request?.x ?? 0) * size,
      z: (request?.z ?? 0) * size,
      width: size,
      height: request ? size : 9216,
    },
    revision: 1,
    rgba: new Uint8ClampedArray(32),
    heights: new Float32Array(8).fill(75),
    coverage: { native: 0, overview: 8, missing: 0 },
    waterMode: 'none',
  };
}

it('orients native-height globe geometry into the launch tangent frame with a uniform unit conversion', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    surface = new FlightGlobeSurface(scene);
  const k = flightMetresPerSceneUnit(COMPRESSED_MARS),
    R = COMPRESSED_MARS.radius;
  surface.connect({
    overview: async () => tile(),
    request: () => new Promise(() => {}),
    subscribe: () => () => {},
    onCapacityAvailable: () => () => {},
  });
  const environment = {
    planet: COMPRESSED_MARS,
    vehicle: PIONEER_VEHICLE,
    metresPerSceneUnit: k,
    anchor: { x: 50 * k, y: 75 * k, z: -10 * k },
    frameRadius: R + 75 * k,
  };
  const state = {
    position: { x: 50 * k, y: 75 * k + 5000, z: -10 * k },
    velocity: { x: 0, y: 0, z: 0 },
    fuel: 0.3,
    throttle: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
  };
  try {
    surface.update(state, environment, { x: 0, z: 4608 }, true, 5000);
    expect(await surface.prepareOverview()).toBe(true);
    const positions = surface.mesh.getVerticesData(VertexBuffer.PositionKind)!;
    const launchVertex = Vector3.FromArray(positions, 48 * 193 * 3);
    const world = Vector3.TransformCoordinates(launchVertex, surface.mesh.computeWorldMatrix(true));
    expect(world.x).toBeCloseTo(50, 2);
    expect(world.y).toBeCloseTo(75, 2);
    expect(world.z).toBeCloseTo(-10, 2);
    expect(surface.heightAt({ x: 0, z: 4608 })).toBe(75);
  } finally {
    surface.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('adapts the bare globe, overview and detail to night without turning on the sun', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    surface = new FlightGlobeSurface(scene);
  const sun = new DirectionalLight('MainDirectionLight', Vector3.Up(), scene);
  sun.intensity = 0;
  const toSun = new Vector3(0, -0.26, 0);
  scene.metadata = { toSun };
  const check = (mesh: AbstractMesh, textured: boolean) => {
    const material = mesh.material as PBRMaterial;
    expect(material).toBeInstanceOf(PBRMaterial);
    expect(material.unlit).toBe(false);
    expect(material.emissiveColor.asArray()).toEqual([0, 0, 0]);
    expect(material.fogEnabled).toBe(false);
    expect(material.environmentIntensity).toBeGreaterThan(0);
    if (textured) {
      expect(material.albedoTexture?.gammaSpace).toBe(true);
      expect(material.albedoColor.asArray()).toEqual([1, 1, 1]);
    }
    const light = material.pluginManager!.getPlugin('FlightRegolithLight')!;
    const updateFloat3 = vi.fn();
    const updateFloat4 = vi.fn();
    const buffer = { updateFloat3, updateFloat4 } as unknown as UniformBuffer;
    for (const up of [-0.26, 0.01, 0.5]) {
      toSun.y = up;
      light.bindForSubMesh(buffer, scene, engine, mesh.subMeshes[0]);
    }
    expect(updateFloat3.mock.calls[0]).toEqual(['flightAmbient', 0.1, 0.22, 0.47]);
    expect(updateFloat3.mock.calls[1][1]).toBeCloseTo(0.05);
    expect(updateFloat3.mock.calls[2]).toEqual(['flightAmbient', 0, 0, 0]);
    expect(updateFloat4).toHaveBeenCalledWith('flightSkyFrame', 0, 0, 0, 1);
    // The sun is high in the launch frame but below the observer's horizon.
    const sceneToSky = Quaternion.RotationAxis(Vector3.Right(), Math.PI);
    scene.metadata.skyProjection = { sun: toSun.applyRotationQuaternion(sceneToSky), sceneToSky };
    light.bindForSubMesh(buffer, scene, engine, mesh.subMeshes[0]);
    expect(updateFloat3).toHaveBeenLastCalledWith('flightAmbient', 0.1, 0.22, 0.47);
    expect(updateFloat4).toHaveBeenCalledWith('flightSkyFrame', ...sceneToSky.asArray());
    delete scene.metadata.skyProjection;
    expect(sun.intensity).toBe(0);
  };
  try {
    check(surface.mesh, false);
    surface.connect({
      overview: async () => tile(),
      request: async (r) => tile(r),
      subscribe: () => () => {},
      onCapacityAvailable: () => () => {},
    });
    surface.update(
      {
        position: { x: 0, y: 4000, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        fuel: 0.3,
        throttle: 0,
        pitch: 0,
        yaw: 0,
        roll: 0,
      },
      { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE },
      { x: 4000, z: 4608 },
      true,
      4000
    );
    expect(await surface.prepareOverview()).toBe(true);
    check(surface.mesh, true);
    const detail = scene.meshes.find((mesh) => mesh.name.startsWith('Pioneer globe detail'))!;
    check(detail, true);
  } finally {
    surface.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('retains coarse coverage while replacing detail within nine GPU patches and two jobs', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    surface = new FlightGlobeSurface(scene);
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const source = tile();
  const request = vi.fn(async (r: LiveMapRequest) => tile(r));
  surface.connect({
    overview: async () => source,
    request,
    subscribe: () => () => {},
    onCapacityAvailable: () => () => {},
  });
  const environment = {
    planet: COMPRESSED_MARS,
    vehicle: PIONEER_VEHICLE,
    anchor: { x: 0, y: 0, z: 0 },
  };
  const state = {
    position: { x: 0, y: 5000, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    fuel: 0.3,
    throttle: 0,
    pitch: 0,
    yaw: 0,
    roll: 0,
  };
  try {
    for (let i = 0; i < 24; i++) {
      now += 600;
      state.position.x = i < 12 ? 0 : 18000;
      surface.update(state, environment, { x: 4000, z: 4608 }, true, 5000, i < 12 ? 0 : 1);
      expect(surface.diagnostics().pending).toBeLessThanOrEqual(2);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      expect(surface.diagnostics().patches).toBeLessThanOrEqual(9);
      expect(surface.mesh.isEnabled()).toBe(true);
    }
    expect(surface.diagnostics().patches).toBe(9);
    // The orbital clear colour can still be fading from space at this point.
    const light = surface.mesh.material!.pluginManager!.getPlugin('FlightRegolithLight')!;
    const updateFloat3 = vi.fn();
    scene.metadata = {
      toSun: Vector3.Up(),
      skyProjection: {
        sceneToSky: Quaternion.RotationAxis(Vector3.Right(), Math.PI),
        sun: Vector3.Down(),
        horizon: { r: 0.15, g: 0.16, b: 0.23 },
      },
    };
    light.bindForSubMesh(
      { updateFloat3, updateFloat4: vi.fn() } as unknown as UniformBuffer,
      scene, engine, surface.mesh.subMeshes[0]
    );
    expect(updateFloat3).toHaveBeenCalledWith('flightSun', 0, -1, 0);
    expect(updateFloat3).toHaveBeenCalledWith('flightHorizon', 0.15, 0.16, 0.23);
    // Asynchronous replacements during approach must also land behind native
    // chunks, without clipping them or masking the overview with stale depth.
    const details = scene.meshes.filter((m) => m.name.startsWith('Pioneer globe detail'));
    expect(details).toHaveLength(9);
    for (const patch of details) {
      expect(patch.alphaIndex).toBeGreaterThan(surface.mesh.alphaIndex);
      expect(patch.alphaIndex).toBeLessThan(0);
      expect(patch.material!.needAlphaBlendingForMesh(patch)).toBe(true);
      expect(patch.material!.disableDepthWrite).toBe(true);
      expect(patch.material!.fogEnabled).toBe(true);
    }
    surface.update(state, environment, { x: 4000, z: 4608 }, true, 5000);
    for (const patch of details) {
      expect(patch.material!.needAlphaBlendingForMesh(patch)).toBe(false);
      expect(patch.material!.disableDepthWrite).toBe(false);
      expect(patch.material!.fogEnabled).toBe(false);
    }
    expect(source.revision).toBe(1);
    expect(request).toHaveBeenCalled();
  } finally {
    surface.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('discards an overview completed after terrain edits and refreshes through the shared cache', async () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    surface = new FlightGlobeSurface(scene);
  let now = 0,
    changed = () => {},
    finish!: (value: LiveMapTile) => void;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  const overview = vi.fn(
    () =>
      new Promise<LiveMapTile>((resolve) => {
        finish = resolve;
      })
  );
  surface.connect({
    overview,
    request: () => new Promise(() => {}),
    subscribe: (listener) => {
      changed = () =>
        listener({ chart: 'raster', rect: { x: 0, z: 0, width: 128, height: 128 }, revision: 2 });
      return () => {};
    },
    onCapacityAvailable: () => () => {},
  });
  try {
    const initialOverview = surface.prepareOverview();
    changed();
    changed();
    finish(tile());
    expect(await initialOverview).toBe(false);
    expect(surface.heightAt({ x: 0, z: 4608 })).toBeNull();
    now = 2000;
    surface.update(
      {
        position: { x: 0, y: 5000, z: 0 },
        velocity: { x: 0, y: 0, z: 0 },
        fuel: 0.3,
        throttle: 0,
        pitch: 0,
        yaw: 0,
        roll: 0,
      },
      { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE },
      { x: 0, z: 4608 },
      true,
      5000
    );
    expect(overview).toHaveBeenCalledTimes(2);
    const fresh = tile();
    fresh.heights.fill(90);
    finish(fresh);
    expect(await surface.prepareOverview()).toBe(true);
    expect(surface.heightAt({ x: 0, z: 4608 })).toBe(90);
  } finally {
    surface.dispose();
    scene.dispose();
    engine.dispose();
  }
});
