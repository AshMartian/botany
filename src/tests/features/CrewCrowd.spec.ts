import 'fake-indexeddb/auto';
import { test, expect, vi, afterEach } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { FreeCamera, Mesh, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { crewRoute } from '@/services/CrewRoute';
import { allocateBeds, restoreResidents } from '@/services/Residents';
import { crewCrowd, rigSlots } from '@/services/CrewCrowd';
import { districtRoutes, lanes, TOWER } from '@/services/DistrictRoutes';
import { startCrew } from '@/services/CrewService';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { isHabitatGlazed } from '@/models/building/HabitatLOD';
import { makeOutfit } from '@/services/Outfit';

vi.mock('@/models/building/HabitatLOD', () => ({ isHabitatGlazed: vi.fn(() => false) }));
vi.mock('@/services/Outfit', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/services/Outfit')>()),
  makeOutfit: vi.fn(() => Promise.reject(Error('No rig in test'))),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function sample(index: number, distance: number) {
  const person = restoreResidents([{ id: index + 1, home: 'home', bed: index % 4 }], 1)[0];
  return {
    person,
    index,
    x: distance,
    y: 1,
    z: 5,
    distance2: distance ** 2,
    route: crewRoute(2, index % 4, 0, true),
  };
}
test('close equipped berths take priority and rig selection retains a distance buffer', () => {
  const all = Array.from({ length: 12 }, (_, i) => sample(i, i >= 8 ? 4 : 13));
  const selected = rigSlots(all, new Map(), 8);
  expect(selected.map((s) => s.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  const moved = [sample(0, 26), sample(1, 23), sample(2, 23), sample(9, 4)];
  expect(
    rigSlots(
      moved,
      new Map([
        [0, true],
        [1, true],
      ]),
      8
    ).map((s) => s.index)
  ).toEqual([1, 9]);
});

test('reuses two meshes as the sealed crowd grows and shrinks, without phantom originals', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const update = crewCrowd(scene);
  const body = scene.getMeshByName('Crew silhouettes') as Mesh;
  const legs = scene.getMeshByName('Crew strides') as Mesh;
  const crowd = Array.from({ length: 208 }, (_, i) => sample(i, 36));
  for (const { route } of crowd) route.sealed = true;
  for (const count of [0, 4, 208, 8, 0]) {
    update(crowd.slice(0, count), 224, 8, 2);
    expect(scene.meshes.map((m) => m.name)).toEqual([body.name, legs.name]);
    expect(body.metadata).toMatchObject({
      rosterCount: 224,
      detailedCount: 8,
      proxyCount: count,
      hiddenCount: 216 - count,
    });
    expect(body.isEnabled()).toBe(count > 0);
    expect(legs.isEnabled()).toBe(count > 0);
    expect(body.thinInstanceCount).toBe(count);
    expect(legs.thinInstanceCount).toBe(count * 2);
    expect(body.isPickable).toBe(false);
  }
  expect(scene.skeletons).toHaveLength(0);
  expect(scene.animationGroups).toHaveLength(0);
  engine.dispose();
});

test('real roster scales beyond eight, skips occluded interiors and avoids loading far rigs', () => {
  setActivePinia(createPinia());
  const engine = new NullEngine(),
    scene = new Scene(engine);
  scene.activeCamera = new FreeCamera('camera', Vector3.Zero(), scene);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(101);
  const buildings = useBuildingStore(),
    colony = useColonyStore();
  const homes = Array.from({ length: 52 }, (_, i) => 'habitat' + i);
  buildings.placedBuildings = homes.map((id, i) => ({
    id,
    blueprintId: 'habitat_dome_01',
    position: { x: 32 + 8 * (i % 7), y: 0, z: 8 * Math.floor(i / 7) },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'fixture',
  }));
  Object.assign(colony.data, { settlers: 208, residents: [], clock: 20, nextResident: 1 });
  allocateBeds(colony.data, homes);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  startCrew(scene);
  const render = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  render();
  const mesh = scene.getMeshByName('Crew silhouettes') as Mesh;
  expect(mesh.metadata.proxyCount).toBe(208);
  expect(mesh.metadata.residents[207].id).toBe(208);
  vi.mocked(isHabitatGlazed).mockReturnValue(true);
  render();
  expect(mesh.metadata.proxyCount).toBeGreaterThan(0);
  expect(mesh.metadata.hiddenCount).toBeGreaterThan(0);
  expect(mesh.metadata.proxyCount + mesh.metadata.hiddenCount).toBe(208);
  for (const home of buildings.placedBuildings) home.position.x += 200;
  render();
  expect(mesh.metadata.hiddenCount).toBe(208);
  expect(makeOutfit).not.toHaveBeenCalled();
  expect(colony.data.residents).toHaveLength(208);
  engine.dispose();
});

test('tower residents commute on the raised span and return to their own yard on power loss', () => {
  setActivePinia(createPinia());
  const engine = new NullEngine();
  const scene = new Scene(engine);
  scene.activeCamera = new FreeCamera('camera', Vector3.Zero(), scene);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(101);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: -1 }) });
  const buildings = useBuildingStore();
  const colony = useColonyStore();
  buildings.placedBuildings = [TOWER, 'industrial_factory_01'].map((blueprintId, i) => ({
    id: 'station' + i,
    blueprintId,
    position: { x: 36 + 30 * i, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'fixture',
  }));
  Object.assign(colony.data, { settlers: 4, residents: [], clock: 8, nextResident: 1 });
  allocateBeds(colony.data, ['station0']);
  const links = districtRoutes(buildings.placedBuildings, () => -1);
  lanes.set(scene, links);
  links[0].powered = true;
  startCrew(scene);
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const mesh = scene.getMeshByName('Crew silhouettes') as Mesh;
  expect(mesh.metadata.proxyCount).toBe(4);
  for (const person of mesh.metadata.residents) {
    expect(person.y).toBeCloseTo(5.4);
    expect(person.x).toBeGreaterThan(40);
    expect(person.x).toBeLessThan(60);
  }
  links[0].powered = false;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(mesh.metadata.proxyCount).toBe(4);
  for (const person of mesh.metadata.residents) {
    expect(person.y).toBe(-1);
    expect(person.z).toBeGreaterThan(6.9);
  }
  // Even an earned milestone cannot substitute for actually breathing air.
  const { atmosphere } = colony.data;
  Object.assign(atmosphere, {
    awards: 4,
    imported: 100,
    oxygen: 210000,
    co2: 66000,
    sequestered: 678500,
    solarHeat: 92,
  });
  scene.onBeforeRenderObservable.notifyObservers(scene);
  colony.data.clock += 2;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  const open = scene.getMeshByName('Crew unsealed silhouettes') as Mesh;
  expect(open?.thinInstanceCount).toBe(4);
  expect(mesh.thinInstanceCount).toBe(0);
  expect(mesh.metadata.residents.every((s: { sealed: boolean }) => !s.sealed)).toBe(true);
  atmosphere.solarHeat = 0;
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(open.thinInstanceCount).toBe(0);
  expect(mesh.thinInstanceCount).toBe(4);
  expect(mesh.metadata.residents.every((s: { sealed: boolean }) => s.sealed)).toBe(true);
  lanes.delete(scene);
  engine.dispose();
});
