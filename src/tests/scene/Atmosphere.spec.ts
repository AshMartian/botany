import { sunDirection } from '@/models/scene/SunShadows';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  ImageProcessingConfiguration,
  MeshBuilder,
  NullEngine,
  PBRMaterial,
  PBRMetallicRoughnessMaterial,
  type UniformBuffer,
  Vector4,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { installAtmosphere, localClimate } from '@/models/scene/Atmosphere';
import { updateFogBanks } from '@/models/scene/FogBanks';
import { usePerformanceStore } from '@/stores/performanceStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { planted } from '../seededFields';
import { SEEDER, MATURE_LITRES } from '@/models/machines/Irrigation';
import WorldManager from '@/models/terrain/WorldManager';
import Environment from '@/models/scene/Environment';

it('keeps weather continuous across UTC midnight, and distinguishes basins and irrigated sites', () => {
  const climate = localClimate(7700, 3100, 0, 0, 0);
  expect(localClimate(7700, 3100, 86400, 0, 0)).toEqual(climate);
  expect(localClimate(7700, 3100, 600, 0, 0).dust).not.toEqual(climate.dust);
  expect(localClimate(7700, 3100, 0, 12, 0).density).toBeGreaterThan(climate.density);
  expect(localClimate(7700, 3100, 0, 0, 1).density).toBeLessThan(climate.density);
});

it('scopes the height integral and in-material ACES to the surface scene', () => {
  setActivePinia(createPinia());
  const engine = new NullEngine();
  try {
    const surface = new Scene(engine);
    const atlas = new Scene(engine);
    const existing = new PBRMetallicRoughnessMaterial('imported', surface);
    installAtmosphere(surface);
    expect(existing.pluginManager?.getPlugin('MarsHeightFog')).toBeTruthy();
    const processing = surface.imageProcessingConfiguration;
    expect(processing.toneMappingType).toBe(ImageProcessingConfiguration.TONEMAPPING_ACES);
    expect(processing.toneMappingEnabled).toBe(true);
    expect(processing.applyByPostProcess).toBe(false);
    expect(new PBRMaterial('ice', surface).pluginManager?.getPlugin('MarsHeightFog')).toBeTruthy();
    expect(new PBRMaterial('map', atlas).pluginManager?.getPlugin('MarsHeightFog')).toBeFalsy();
    expect(atlas.imageProcessingConfiguration.toneMappingEnabled).toBe(false);
    surface.dispose();
  } finally {
    engine.dispose();
  }
});

it('keeps off-camera casters close to the eye even with a distant look target, and tracks travel', () => {
  const engine = new NullEngine();
  try {
    const scene = new Scene(engine);
    globalThis.scene = scene;
    const environment = new Environment();
    environment.setupLightAndShadow();
    const camera = new FreeCamera('surface', new Vector3(0, 300, 0), scene);
    camera.setTarget(new Vector3(0, 300, 280));
    const generator = environment.shadowGenerator;
    const map = generator?.getShadowMap();
    if (!generator || !map) throw new Error('Expected directional shadow map');
    const near = MeshBuilder.CreateBox('roof', {}, scene);
    const far = MeshBuilder.CreateBox('ore', {}, scene);
    near.position.set(2, 305, -6);
    far.position.set(195, 300, 0);
    for (const mesh of [near, far]) {
      mesh.computeWorldMatrix(true);
      generator.addShadowCaster(mesh, false);
    }
    const selected = () => {
      scene.onBeforeRenderObservable.notifyObservers(scene);
      const list = map.renderList;
      if (!list || !map.getCustomRenderList) throw new Error('Missing caster filter');
      return map.getCustomRenderList(0, list, list.length) ?? [];
    };
    expect(selected().map((m) => m.name)).toEqual(['roof']);
    camera.position.x = 195;
    expect(selected().map((m) => m.name)).toEqual(['ore']);
    expect(map.renderList).toHaveLength(2);
  } finally {
    engine.dispose();
    globalThis.environment = undefined;
  }
});

it('covers the ground ahead in an aerial view then restores ground-level precision', () => {
  const engine = new NullEngine();
  const old = window.terrainManager;
  try {
    const scene = new Scene(engine);
    globalThis.scene = scene;
    const environment = new Environment();
    environment.setupLightAndShadow();
    const cam = new FreeCamera('view', new Vector3(0, 355, -80), scene);
    cam.setTarget(new Vector3(0, 300, 0));
    cam.getViewMatrix(true);
    window.terrainManager = {
      sampleHeightAtEngine: () => ({ y: 300 }),
    } as unknown as typeof window.terrainManager;
    const light = environment.shadowGenerator?.getLight();
    if (!light) throw Error('Missing sun');
    scene.onBeforeRenderObservable.notifyObservers(scene);
    // The map is projected down the sun ray, so check its aim point
    // independently of the hemisphere the light happens to occupy.
    const focus = () => light.position.add(sunDirection.scale(70));
    expect(Vector3.Distance(focus(), new Vector3(0, 305, 0))).toBeLessThan(0.15);
    cam.position.y = 302;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(Vector3.Distance(focus(), cam.position)).toBeLessThan(0.08);
  } finally {
    window.terrainManager = old;
    engine.dispose();
    globalThis.environment = undefined;
  }
});

it('keeps drifting banks stable through midnight and rebasing and follows terrain and moisture', () => {
  function field(seconds: number, dx = 0, ground = 200, dust = 1, green = 0) {
    const banks = Array.from({ length: 4 }, () => Vector4.Zero());
    updateFogBanks(
      banks,
      dx,
      0,
      3712 - dx,
      3712,
      seconds,
      dust,
      () => ground,
      () => green
    );
    return banks;
  }
  const a = field(0);
  expect(field(86400)).toEqual(a);
  expect(field(14)).not.toEqual(a);
  const rebased = field(0, 128);
  const raised = field(0, 0, 215);
  const irrigated = field(0, 0, 200, 1, 1);
  const calm = field(0, 0, 200, 0);
  for (let i = 0; i < a.length; i++) {
    expect(rebased[i].x - 128).toBeCloseTo(a[i].x);
    expect(rebased[i].w).toBe(a[i].w);
    expect(raised[i].y).toBeCloseTo(a[i].y + 15);
    expect(irrigated[i].w).toBeLessThan(a[i].w);
    expect(calm[i].w).toBeLessThan(a[i].w);
  }
});

it('publishes the climate on the surface clock and limits local volumes to High', () => {
  setActivePinia(createPinia());
  const engine = new NullEngine();
  const terrain = window.terrainManager;
  try {
    const quality = usePerformanceStore();
    quality.mode = 'high';
    const scene = new Scene(engine);
    scene.metadata = { preserved: true };
    const origin = WorldManager.getGlobalPlayerPosition();
    const eye = new Vector3(3712 - origin.x, 202, 3712 - origin.z);
    new FreeCamera('eye', eye, scene);
    const samples: number[] = [];
    window.terrainManager = {
      sampleHeightAtEngine: (x: number, z: number) => {
        samples.push(x);
        return { y: x === eye.x && z === eye.z ? 200 : 212 };
      },
    } as unknown as typeof window.terrainManager;
    let seconds = 1520;
    installAtmosphere(scene, () => seconds);
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(scene.metadata).toMatchObject({
      preserved: true,
      climate: { dust: 0, moss: 0, basin: 1 },
    });
    expect(samples.length).toBe(25);
    const fog = new PBRMaterial('test wall', scene).pluginManager?.getPlugin('MarsHeightFog');
    if (!fog) throw new Error('Expected a surface material with weather');
    let data = new Float32Array(24);
    const uniforms: string[] = [];
    const buffer = {
      useUbo: true,
      isDynamic: () => false,
      getData: () => data,
      updateFloat3: (key: string) => uniforms.push(key),
      updateFloat4: (key: string) => uniforms.push(key),
    } as unknown as UniformBuffer;
    const wall = MeshBuilder.CreateBox('wall', {}, scene);
    const bind = () => fog.bindForSubMesh(buffer, scene, engine, wall.subMeshes[0]);
    bind();
    bind();
    expect(uniforms).toEqual(['marsFog', 'marsBankX', 'marsBankY', 'marsBankZ', 'marsBankWeight']);
    data = new Float32Array(24);
    bind();
    expect(uniforms.length).toBe(10);
    seconds = 2340;
    samples.length = 0;
    useBuildingStore().placedBuildings.push({
      id: 'moss',
      blueprintId: SEEDER,
      irrigatedLitres: MATURE_LITRES,
      globalPosition: { x: 3712, y: 200, z: 3712 },
      position: { x: 0, y: 200, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'site',
    });
    useProductionStore().data.biology = planted(useBuildingStore().placedBuildings);
    quality.mode = 'balanced';
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(scene.metadata.climate).toEqual({ dust: 1, moss: 1, basin: 1 });
    expect(samples.length).toBe(5);
    bind();
    expect(uniforms.slice(10)).toEqual(['marsFog']);
  } finally {
    window.terrainManager = terrain;
    engine.dispose();
  }
});
