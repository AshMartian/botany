import { expect, it, vi } from 'vitest';
import { createPinia, getActivePinia, setActivePinia } from 'pinia';
import {
  Color4,
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Quaternion,
  Scene,
  type UniformBuffer,
  Vector3,
  TransformNode,
} from '@babylonjs/core';
import { createPioneerPlanetScene } from '@/services/PioneerPlanetScene';
import { installAtmosphere, setSkyObserver } from '@/models/scene/Atmosphere';
import { sampleMars } from '@/models/MarsClimate';
import * as tiles from '@/models/navigation/LiveMapTileAdapter';
import { flightMetresPerSceneUnit } from '@/models/starship/FlightSceneFrame';
import { COMPRESSED_MARS, PIONEER_VEHICLE } from '@/models/starship/PlanetFlightConfig';

it('presents a curved reference surface in space, preserves radial camera framing and restores the terrain view', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.fogEnabled = true;
  scene.clearColor = new Color4(0.8, 0.5, 0.3, 1);
  const sky = MeshBuilder.CreateBox('Mars sky', {}, scene);
  sky.visibility = 0.8;
  const terrain = MeshBuilder.CreateGround('terrain_chunk_0_0', {}, scene);
  terrain.visibility = 0.7;
  const camera = new FreeCamera('test', Vector3.Zero(), scene);
  const adapter = createPioneerPlanetScene(scene),
    R = COMPRESSED_MARS.radius;
  const position = { x: R + 8000, y: 20 - R, z: 0 };
  const p = new Vector3(position.x, position.y, position.z);
  camera.position.copyFrom(p.add(new Vector3(0, 10, 30)));
  camera.setTarget(p);
  try {
    adapter.update(
      {
        position,
        velocity: { x: 0, y: 0, z: 0 },
        fuel: 0.3,
        throttle: 0,
        pitch: 0,
        yaw: 0,
        roll: 0,
      },
      { planet: COMPRESSED_MARS, vehicle: PIONEER_VEHICLE, anchor: { x: 0, y: 20, z: 0 } },
      camera
    );
    expect(scene.getMeshByName('Pioneer curved Mars')!.isEnabled()).toBe(true);
    expect(scene.getMeshByName('Pioneer orbital stars')!.isEnabled()).toBe(true);
    expect(scene.fogEnabled).toBe(false);
    expect(sky.visibility).toBe(0);
    expect(terrain.visibility).toBe(0);
    expect(camera.position.x - p.x).toBeCloseTo(0, 6);
    expect(camera.position.y - p.y).toBeCloseTo(10, 6);
    expect(camera.maxZ).toBeGreaterThan(100000);
    adapter.restore();
    expect(scene.fogEnabled).toBe(true);
    expect(scene.clearColor.asArray()).toEqual([0.8, 0.5, 0.3, 1]);
    expect(sky.visibility).toBe(0.8);
    expect(terrain.visibility).toBe(0.7);
    expect(scene.getMeshByName('Pioneer curved Mars')!.isEnabled()).toBe(false);
  } finally {
    adapter.dispose();
    scene.dispose();
    engine.dispose();
  }
});

function surfaceHeightTick(
  adapter: ReturnType<typeof createPioneerPlanetScene>,
  camera: FreeCamera,
  height: number,
  k = 1,
  globeOnly = false
) {
  adapter.update(
    {
      position: { x: 0, y: (20 + height) * k, z: 0 },
      velocity: { x: 0, y: 0, z: 0 },
      fuel: 0.3,
      throttle: 0,
      pitch: 0,
      yaw: 0,
      roll: 0,
    },
    {
      planet: COMPRESSED_MARS,
      vehicle: PIONEER_VEHICLE,
      anchor: { x: 0, y: 20 * k, z: 0 },
      metresPerSceneUnit: k,
      frameRadius: COMPRESSED_MARS.radius + 20 * k,
    },
    camera,
    { x: 0, z: 4608 },
    globeOnly
  );
}

it('fades from the current twilight horizon and preserves fresh walking light on Watch return', () => {
  const prior = getActivePinia();
  setActivePinia(createPinia());
  const engine = new NullEngine(), scene = new Scene(engine);
  const walking = new FreeCamera('walk', Vector3.Zero(), scene);
  const watch = new FreeCamera('watch', Vector3.Zero(), scene);
  const point = { x: 0, z: 4608 };
  let seconds = 0;
  installAtmosphere(scene, () => sampleMars(point, seconds, 0));
  scene.activeCamera = walking;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const startup = scene.clearColor.clone();
  const map = vi.spyOn(tiles, 'getLiveMapTileAdapter').mockImplementation(() => {
    throw Error('No terrain tiles in this sky fixture');
  });
  const adapter = createPioneerPlanetScene(scene);
  try {
    seconds = 500;
    scene.activeCamera = watch;
    setSkyObserver(watch, {
      address: point, origin: point, chart: 'raster', sceneToSky: Quaternion.Identity(),
    });
    const twilight = scene.clearColor.clone();
    expect(twilight.r).toBeLessThan(startup.r);
    // At k=1 the fade spans 520–6000 m above datum, with a 20 m launch site.
    surfaceHeightTick(adapter, watch, 3240);
    expect(scene.getMeshByName('Mars sky')!.visibility).toBeCloseTo(0.5, 6);
    const half = Color4.Lerp(twilight, new Color4(0.001, 0.002, 0.007, 1), 0.5);
    expect(scene.clearColor.asArray()).toEqual(half.asArray());
    surfaceHeightTick(adapter, watch, 1000);
    expect(scene.clearColor.asArray()).toEqual(twilight.asArray());
    surfaceHeightTick(adapter, watch, 3240);
    seconds = 840;
    scene.activeCamera = walking;
    const native = scene.clearColor.clone();
    expect(native.r).toBeLessThan(twilight.r);
    expect(scene.metadata.skyProjection).toBeUndefined();
    adapter.restore();
    expect(scene.clearColor.asArray()).toEqual(native.asArray());
  } finally {
    adapter.dispose();
    engine.dispose();
    map.mockRestore();
    setActivePinia(prior);
  }
});

it.each([1, flightMetresPerSceneUnit(COMPRESSED_MARS)])(
  'matches the native sky belt before terrain fades in and restores orbital depth at %f metres per unit',
  (k) => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      camera = new FreeCamera('join camera', Vector3.Zero(), scene),
      terrain = MeshBuilder.CreateGround('terrain_chunk_0_0', {}, scene);
    scene.fogEnabled = true;
    scene.fogMode = Scene.FOGMODE_EXP;
    scene.fogDensity = 0.007;
    scene.fogEnd = 250;
    const adapter = createPioneerPlanetScene(scene);
    const globe = scene.getMeshByName('Pioneer curved Mars')!;
    const backing = globe.material!;
    const light = backing.pluginManager!.getPlugin('FlightRegolithLight')!;
    const updateFloat4 = vi.fn();
    const buffer = { updateFloat4, updateFloat3: vi.fn() } as unknown as UniformBuffer;
    const check = (height: number, haze: number, visibility: number) => {
      surfaceHeightTick(adapter, camera, height, k);
      expect(terrain.visibility).toBeCloseTo(visibility, 6);
      expect(globe.isEnabled()).toBe(height > 70);
      expect(scene.fogDensity).toBe(0.007);
      expect(scene.fogEnabled).toBe(haze > 0);
      expect(backing.fogEnabled).toBe(haze > 0);
      expect(backing.disableDepthWrite).toBe(haze > 0);
      expect(backing.needAlphaBlendingForMesh(globe)).toBe(haze > 0);
      expect(globe.alphaIndex).toBeLessThan(terrain.alphaIndex);
      updateFloat4.mockClear();
      light.bindForSubMesh(buffer, scene, engine, globe.subMeshes[0]);
      const view = updateFloat4.mock.calls.find(([name]) => name === 'flightView')!;
      expect(view[3]).toBe(250);
      expect(view[4]).toBeCloseTo(haze, 6);
    };
    try {
      check(1800, 0, 0);
      check(230, 0.5, 0);
      check(200, 1, 0);
      check(141, 1, 59 / 120);
      check(94, 1, 106 / 120);
      check(80, 1, 1);
      check(66, 1, 1);
      check(141, 1, 59 / 120);
      check(230, 0.5, 0);
      check(1800, 0, 0);
      adapter.restore();
      expect(scene.fogEnabled).toBe(true);
      expect(terrain.visibility).toBe(1);
    } finally {
      adapter.dispose();
      scene.dispose();
      engine.dispose();
    }
  }
);

it('fades anchored building instances and resources with terrain, preserving hidden state and exact descent visibility', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const root = new TransformNode('colony-root', scene);
  root.metadata = { type: 'placedBuilding', buildingId: 'habitat' };
  const building = MeshBuilder.CreateBox('habitat-shell', {}, scene);
  building.parent = root;
  building.visibility = 0.8;
  const source = MeshBuilder.CreateBox('hidden-building-source', {}, scene);
  source.metadata = { type: 'placedBuilding' };
  source.isVisible = false;
  source.visibility = 0.6;
  const instance = source.createInstance('habitat-instance');
  instance.parent = root;
  const resource = MeshBuilder.CreateBox('native-water', {}, scene);
  resource.metadata = { isResource: true };
  resource.visibility = 0;
  resource.setEnabled(false);
  const camera = new FreeCamera('fade-camera', Vector3.Zero(), scene),
    adapter = createPioneerPlanetScene(scene);
  const pose = building.position.clone();
  try {
    surfaceHeightTick(adapter, camera, 140);
    expect(building.visibility).toBeCloseTo(0.4);
    expect(instance.visibility).toBeCloseTo(0.3);
    expect(source.isVisible).toBe(false);
    expect(resource.visibility).toBe(0);
    expect(resource.isEnabled()).toBe(false);
    expect(building.position.equals(pose)).toBe(true);
    surfaceHeightTick(adapter, camera, 0);
    expect(building.visibility).toBe(0.8);
    expect(instance.visibility).toBe(0.6);
    expect(resource.visibility).toBe(0);
    expect(resource.isEnabled()).toBe(false);
    surfaceHeightTick(adapter, camera, 220);
    expect(building.visibility).toBe(0);
    adapter.restore();
    expect(building.visibility).toBe(0.8);
    expect(instance.visibility).toBe(0.6);
  } finally {
    adapter.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('discovers late metadata and parenting through the cached queue and restores it on disposal', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera('late-camera', Vector3.Zero(), scene);
  const adapter = createPioneerPlanetScene(scene);
  try {
    surfaceHeightTick(adapter, camera, 220);
    const late = MeshBuilder.CreateBox('loading-part', {}, scene);
    late.visibility = 0.35;
    clock.mockReturnValue(100);
    surfaceHeightTick(adapter, camera, 220);
    expect(late.visibility).toBe(0.35);
    const root = new TransformNode('late-colony', scene);
    root.metadata = { buildingId: 'late' };
    late.parent = root;
    clock.mockReturnValue(200);
    surfaceHeightTick(adapter, camera, 220);
    expect(late.visibility).toBe(0);
    late.dispose();
    const resource = MeshBuilder.CreateBox('late-resource', {}, scene);
    resource.metadata = { nativeChunkId: '1_2' };
    resource.visibility = 0.7;
    clock.mockReturnValue(300);
    surfaceHeightTick(adapter, camera, 220);
    expect(resource.visibility).toBe(0);
    adapter.dispose();
    expect(resource.visibility).toBe(0.7);
  } finally {
    scene.dispose();
    engine.dispose();
    clock.mockRestore();
  }
});

it('excludes ship hierarchies, landing targets and staged terrain from the fine-world fade', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const ship = new TransformNode('pioneer-shuttle', scene);
  const hull = MeshBuilder.CreateBox('hull-child', {}, scene);
  hull.parent = ship;
  hull.metadata = { buildingId: 'ship' };
  hull.visibility = 0.8;
  const marker = MeshBuilder.CreateBox('green-landing-marker', {}, scene);
  marker.metadata = { landingTarget: true };
  marker.visibility = 0.65;
  const stage = MeshBuilder.CreateBox('flight_staged_3_4', {}, scene);
  stage.metadata = { isTerrainChunk: true };
  stage.visibility = 0.45;
  stage.setEnabled(false);
  const camera = new FreeCamera('excluded-camera', Vector3.Zero(), scene),
    adapter = createPioneerPlanetScene(scene);
  try {
    surfaceHeightTick(adapter, camera, 220);
    expect(hull.visibility).toBe(0.8);
    expect(marker.visibility).toBe(0.65);
    expect(stage.visibility).toBe(0.45);
    expect(stage.isEnabled()).toBe(false);
    expect(scene.getMeshByName('Pioneer curved Mars')!.isEnabled()).toBe(true);
    adapter.dispose();
    expect(hull.visibility).toBe(0.8);
    expect(marker.visibility).toBe(0.65);
    expect(stage.visibility).toBe(0.45);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('bounds late-spawn discovery to 64 cached candidates per refresh', () => {
  const clock = vi.spyOn(performance, 'now').mockReturnValue(0);
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera('bounded-camera', Vector3.Zero(), scene);
  const adapter = createPioneerPlanetScene(scene);
  const resources = Array.from({ length: 70 }, (_, index) => {
    const mesh = MeshBuilder.CreateBox(`batch-resource-${index}`, {}, scene);
    mesh.metadata = { isResource: true };
    return mesh;
  });
  try {
    surfaceHeightTick(adapter, camera, 220);
    expect(resources.filter((mesh) => mesh.visibility === 0)).toHaveLength(64);
    clock.mockReturnValue(100);
    surfaceHeightTick(adapter, camera, 220);
    expect(resources.every((mesh) => mesh.visibility === 0)).toBe(true);
    adapter.restore();
    expect(resources.every((mesh) => mesh.visibility === 1)).toBe(true);
  } finally {
    adapter.dispose();
    scene.dispose();
    engine.dispose();
    clock.mockRestore();
  }
});

it('keeps a continuously climbing shuttle in the helper camera aim instead of reusing the previous frame target', async () => {
  const { createPioneerFlightCamera } = await import('@/services/PioneerFlightCamera');
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const helper = createPioneerFlightCamera(scene),
    adapter = createPioneerPlanetScene(scene);
  scene.activeCamera = helper.camera;
  const environment = {
    planet: COMPRESSED_MARS,
    vehicle: PIONEER_VEHICLE,
    anchor: { x: 0, y: 20, z: 0 },
  };
  try {
    for (let i = 0; i < 100; i++) {
      const p = new Vector3(0, 20 + i * 1.5, 0);
      helper.update(p, 0, 0.05);
      adapter.update(
        {
          position: p,
          velocity: { x: 0, y: 30, z: 0 },
          fuel: 0.3,
          throttle: 1,
          pitch: 0,
          yaw: 0,
          roll: 0,
        },
        environment,
        helper.camera
      );
      const wanted = p
        .add(new Vector3(0, 4, 0))
        .subtract(helper.camera.position)
        .normalize();
      const actual = helper.camera.getForwardRay().direction.normalize();
      expect(Vector3.Dot(actual, wanted), `climb frame ${i}`).toBeGreaterThan(0.9999);
      expect(helper.camera.getTarget().y).toBeCloseTo(p.y + 4, 3);
    }
  } finally {
    adapter.dispose();
    helper.dispose();
    scene.dispose();
    engine.dispose();
  }
});

it('keeps a globe beneath low remote Watch until visible terrain is available', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    camera = new FreeCamera('watch', Vector3.Zero(), scene),
    terrain = MeshBuilder.CreateGround('terrain_chunk_0_0', {}, scene),
    staged = MeshBuilder.CreateGround('flight_staged_terrain', {}, scene);
  staged.setEnabled(false);
  terrain.visibility = 0.75;
  const adapter = createPioneerPlanetScene(scene);
  const globe = scene.getMeshByName('Pioneer curved Mars')!;
  const k = flightMetresPerSceneUnit(COMPRESSED_MARS);
  try {
    surfaceHeightTick(adapter, camera, 2, k, true);
    expect(globe.isEnabled()).toBe(true);
    expect(terrain.visibility).toBe(0);
    expect(staged.isEnabled()).toBe(false);
    surfaceHeightTick(adapter, camera, 2, k, false);
    expect(globe.isEnabled()).toBe(false);
    expect(terrain.visibility).toBe(0.75);
    expect(staged.isEnabled()).toBe(false);
  } finally {
    adapter.dispose();
    scene.dispose();
    engine.dispose();
  }
});
