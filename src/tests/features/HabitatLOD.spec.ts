import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { bindClimate } from '@/models/MarsClimate';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick, reactive } from 'vue';
import {
  FreeCamera,
  InstancedMesh,
  NullEngine,
  PBRMaterial,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { isHabitatGlazed } from '@/models/building/HabitatLOD';
import { createBuildingModel } from '@/models/building/BuildingModel';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { rooms } from '@/services/CrewRoute';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import Environment from '@/models/scene/Environment';
import Collisions from '@/models/mehanics/Collisions';
import WorldManager from '@/models/terrain/WorldManager';

let engine: NullEngine, scene: Scene, camera: FreeCamera;
const previousCollisions = globalThis.collisions;
const previousShadow = globalThis.shadowGenerator;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  globalThis.collisions = new Collisions();
  new Environment().setupLightAndShadow();
  camera = new FreeCamera('view', new Vector3(0, 2, -6), scene);
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  globalThis.shadowGenerator = previousShadow;
  globalThis.collisions = previousCollisions;
  globalThis.environment = undefined;
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
});
function frame(z: number, look = 1) {
  camera.position.z = z;
  camera.setTarget(new Vector3(0, 2, z + look));
  camera.getViewMatrix(true);
  camera.getProjectionMatrix(true);
  scene.onBeforeRenderObservable.notifyObservers(scene);
}
async function place(id: string, z: number, blueprintId = 'habitat_dome_01') {
  const store = useBuildingStore();
  const site = {
    id,
    blueprintId,
    anchorVersion: 2 as const,
    position: { x: 0, y: 0, z },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'lod',
  };
  store.placedBuildings.push(site);
  await BuildingSpawnService.spawnSingleBuilding(reactive(scene) as Scene, store, site);
}
const active = (id: string) =>
  scene.meshes.filter(
    (mesh) => mesh.metadata?.buildingId === id && mesh.isEnabled() && mesh.isVisible
  );

it('keeps forty distant homes instanced and defers furniture until the camera approaches', async () => {
  for (let n = 0; n < 40; n++) await place('home-' + n, 40 + 10 * n);
  frame(0);
  const shells = scene.meshes.filter((m) => m.metadata?.glazedHabitat);
  expect(shells).toHaveLength(40);
  expect(
    shells.every(
      (m) => m instanceof InstancedMesh && m.isPickable && m.checkCollisions && m.receiveShadows
    )
  ).toBe(true);
  expect(new Set(shells.map((m) => m.geometry)).size).toBe(1);
  expect(shells[0].material).toBeInstanceOf(PBRMaterial);
  expect(shells[0].isVerticesDataPresent('color')).toBe(true);
  expect(shells[0].material?.fogEnabled).toBe(true);
  expect(scene.meshes.some((m) => m.metadata?.furniture)).toBe(false);
  expect(isHabitatGlazed(scene, 'home-0')).toBe(true);
  frame(22, -1);
  expect(isHabitatGlazed(scene, 'home-0')).toBe(true);
  frame(22);
  expect(isHabitatGlazed(scene, 'home-0')).toBe(false);
  expect(active('home-0').some((m) => m.metadata?.furniture)).toBe(true);
  frame(36);
  expect(active('home-1').some((m) => m.metadata?.furniture)).toBe(true);
  const first = active('home-0').find((m) => m.metadata?.furniture);
  expect(active('home-1').some((m) => m.geometry === first?.geometry)).toBe(true);
  frame(0);
  expect(active('home-0')).toHaveLength(1);
  expect(globalThis.collisions?.listCollisions).toHaveLength(40);
});

it('tracks layout changes, near collisions, registered casters and origin changes across unloads', async () => {
  await place('home', 52);
  frame(0);
  useColonyStore().data.layouts.home = '3120';
  await nextTick();
  WorldManager.setGlobalPlayerPosition(new Vector3(0, 0, 44));
  BuildingSpawnService.rebaseBuildings(Vector3.Zero());
  frame(0);
  const fixtures = active('home').filter((m) => m.metadata?.bayIndex === 3);
  expect(fixtures.length).toBeGreaterThan(0);
  for (const mesh of fixtures) {
    expect(mesh.rotation.y).toBeCloseTo((rooms[0].angle * Math.PI) / 180);
    expect(mesh.isPickable && mesh.checkCollisions && mesh.receiveShadows).toBe(true);
  }
  const casters = globalThis.shadowGenerator?.getShadowMap()?.renderList;
  expect(fixtures.every((m) => casters?.includes(m))).toBe(true);
  frame(-52);
  expect(fixtures.every((m) => m.isDisposed() && !casters?.includes(m))).toBe(true);
  frame(0);
  expect(active('home').some((mesh) => mesh.metadata?.bayIndex === 3)).toBe(true);
  BuildingSpawnService.despawnSingleBuilding(scene, 'home');
  expect(active('home')).toHaveLength(0);
  expect(globalThis.collisions?.listCollisions).toHaveLength(0);
  expect(casters?.some((m) => m.metadata?.buildingId === 'home')).toBe(false);
  expect(isHabitatGlazed(scene, 'home')).toBe(false);
});

it('retains full previews, hysteresis and separate commons geometry', async () => {
  const bp = useBuildingStore().availableBlueprints.find((bp) => bp.id === 'commons_01');
  if (!bp) throw Error('Missing commons');
  const ghost = await createBuildingModel(bp, 'ghost_commons', scene);
  expect(ghost.getChildMeshes().some((m) => m.metadata?.furniture)).toBe(true);
  ghost.dispose();
  await place('shared', 0, 'commons_01');
  frame(-22);
  expect(isHabitatGlazed(scene, 'shared')).toBe(false);
  frame(-26);
  expect(isHabitatGlazed(scene, 'shared')).toBe(false);
  frame(-31);
  expect(isHabitatGlazed(scene, 'shared')).toBe(true);
  expect(active('shared')).toHaveLength(1);
});

it('shares wind turbine geometry and rotor time while keeping each site independently removable', async () => {
  await Promise.all([place('west', 10, 'wind_turbine_01'), place('east', 40, 'wind_turbine_01')]);
  const a = active('west'),
    b = active('east');
  expect(a.length).toBeGreaterThan(0);
  expect(b).toHaveLength(a.length);
  expect(
    a.every(
      (m) =>
        m.isPickable &&
        m.checkCollisions &&
        m.receiveShadows &&
        b.some((n) => n.geometry === m.geometry)
    )
  ).toBe(true);
  const hubs = scene.transformNodes.filter(
    (n) => n.name.endsWith('_rotorHub') && n.name.startsWith('placed_')
  );
  expect(hubs).toHaveLength(2);
  frame(0);
  expect(hubs[0].rotation.z).toBeGreaterThan(0);
  expect(hubs[0].rotation.z).toBe(hubs[1].rotation.z);
  const angles = hubs.map((h) => h.computeWorldMatrix(true).m[1]);
  scene.incrementRenderId();
  frame(0);
  for (const [i, hub] of hubs.entries()) {
    expect(hub.computeWorldMatrix().m[1]).not.toBe(angles[i]);
  }
  BuildingSpawnService.despawnSingleBuilding(scene, 'west');
  expect(globalThis.collisions?.listCollisions.some((m) => m.metadata?.buildingId === 'west')).toBe(
    false
  );
  expect(active('east')).toHaveLength(b.length);
  expect(a.every((m) => m.isDisposed())).toBe(true);
  expect(b.every((m) => m.getTotalVertices() > 0)).toBe(true);
  BuildingSpawnService.despawnSingleBuilding(scene, 'east');
});

it('stops a becalmed turbine independently of a second machine in a windy pass', async () => {
  const point = new Vector3(250, 0, 4608);
  WorldManager.setGlobalPlayerPosition(point);
  let calm = true;
  const release = bindClimate({
    landing: () => point,
    observer: () => point,
    clock: () => 1203,
    dustFactor: () => 1,
    channel: ({ z }) => (z > 4630 || !calm ? 1 : 0),
  });
  const time = vi.spyOn(performance, 'now').mockReturnValue(10);
  try {
    await place('plain', 10, 'wind_turbine_01');
    await place('pass', 40, 'wind_turbine_01');
    const hub = (id: string) => scene.getTransformNodeByName('placed_' + id + '_rotorHub')!;
    const start = hub('plain').rotation.z;
    frame(0);
    expect(hub('plain').rotation.z).toBe(start);
    expect(hub('pass').rotation.z).toBeGreaterThan(0);
    calm = false;
    time.mockReturnValue(1100);
    frame(0);
    expect(hub('plain').rotation.z).toBeGreaterThan(start);
  } finally {
    time.mockRestore();
    release();
  }
});
