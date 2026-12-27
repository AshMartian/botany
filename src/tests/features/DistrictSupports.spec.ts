import { test, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { FreeCamera, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import { presetPlan } from '@/models/building/FloorPlan';
import { newProduction, restoreProduction } from '@/models/machines/Production';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import {
  districtRoutes,
  lanes,
  point,
  roadPoint,
  ROAD_SIDE,
  TOWER,
  type Link,
  type RoutePlan,
} from '@/services/DistrictRoutes';
import { startDistrictTransit } from '@/services/DistrictTransit';
import { fitSupports } from '@/services/DistrictSupports';

const site = (id: string, x: number, z: number, blueprintId = TOWER): PlacedBuildingData => ({
  id,
  blueprintId,
  placedByPlayerId: 'test',
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  position: { x, y: 0, z },
  floorPlan: blueprintId === TOWER ? presetPlan('Spire') : undefined,
});
const sites = [site('a', -22, 0), site('b', 22, 0)];
const high: RoutePlan = {
  from: 'a',
  to: 'b',
  levelA: 2,
  levelB: 2,
  rise: 0.7,
  kind: 'tube',
  roadLift: 7,
};
const low: RoutePlan = {
  from: 'c',
  to: 'd',
  levelA: 0,
  levelB: 0,
  rise: 0,
  kind: 'bridge',
  roadLift: 0,
};
const flat = () => 0;
function supports(line: Link) {
  return [
    ...(line.piers ?? []).map((p) => point(line, p.d, p.side)),
    ...(line.roadPiers ?? []).map((p) => roadPoint(line, p.d, p.side)),
  ];
}
test('a later crossing preserves vehicle headroom and moves existing bridge supports in either build order', () => {
  const crossing = [...sites, site('c', 0, -22), site('d', 0, 22)];
  const [original] = districtRoutes(sites, flat, [high]);
  expect(supports(original).some((p) => Math.abs(p.x) < 0.1)).toBe(true);
  for (const plans of [
    [high, low],
    [low, high],
  ]) {
    const links = districtRoutes(crossing, flat, plans);
    const upper = links.find((l) => l.a.id === 'a'),
      lower = links.find((l) => l.a.id === 'c');
    if (!upper?.road.length || !lower?.road.length)
      throw Error('Expected two independent road decks');
    expect(upper.piers?.length).toBeGreaterThanOrEqual(3);
    expect(upper.roadPiers?.length).toBeGreaterThanOrEqual(3);
    for (const p of supports(upper)) {
      expect(Math.abs(p.x)).toBeGreaterThan(1.4 + 0.76);
      expect(Math.abs(p.x - ROAD_SIDE)).toBeGreaterThan(1.76 + 0.76);
    }
  }
});

test('rebuilds the actual footings around a new structure and restores them on removal without flicker', () => {
  setActivePinia(createPinia());
  const scene = new Scene(new NullEngine());
  scene.activeCamera = new FreeCamera('cam', Vector3.Zero(), scene);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  vi.spyOn(scene.getEngine(), 'getDeltaTime').mockReturnValue(250);
  const buildings = useBuildingStore();
  buildings.placedBuildings = [...sites];
  useProductionStore().data.transitPlans = [high];
  startDistrictTransit(scene);
  const step = () => {
    for (let i = 0; i < 4; i++) scene.onBeforeRenderObservable.notifyObservers(scene);
  };
  const mesh = () => scene.getMeshByName('District transit');
  const hits = (x: number, z: number) => {
    const structure = mesh();
    if (!structure) throw Error('Missing bridge');
    structure.computeWorldMatrix(true);
    return new Ray(new Vector3(x, -0.5, z), Vector3.Up(), 3).intersectsMesh(structure).hit;
  };
  try {
    step();
    const original = mesh();
    expect(hits(0, 0)).toBe(true);
    expect(hits(0, -ROAD_SIDE)).toBe(true);
    step();
    expect(mesh()).toBe(original);
    buildings.placedBuildings.push(
      site('depot', 0, 0, 'storage_depot_01'),
      site('second', 0, -ROAD_SIDE, 'storage_depot_01')
    );
    step();
    const overpass = mesh();
    expect(overpass).not.toBe(original);
    const line = lanes.get(scene)?.[0];
    if (!line) throw Error('Lost corridor');
    for (const p of supports(line))
      expect(Math.abs(p.x) > 2.55 || Math.min(Math.abs(p.z), Math.abs(p.z + ROAD_SIDE)) > 1.9).toBe(
        true
      );
    for (const z of [0, -ROAD_SIDE])
      for (let x = -1.8; x <= 1.8; x += 0.15) expect(hits(x, z)).toBe(false);
    step();
    expect(mesh()).toBe(overpass);
    buildings.placedBuildings = [...sites];
    step();
    expect(hits(0, 0)).toBe(true);
    expect(hits(0, -ROAD_SIDE)).toBe(true);
  } finally {
    scene.getEngine().dispose();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});
test('legacy saves load automatically and route overrides reject duplicates and broken floor values', () => {
  const saved = { ...newProduction(), transitPlans: [high] };
  expect(restoreProduction(newProduction()).transitPlans).toBeUndefined();
  expect(restoreProduction(JSON.parse(JSON.stringify(saved))).transitPlans).toEqual([high]);
  for (const invalid of [
    { ...high, levelA: -1 },
    { ...high, levelB: 6 },
    { ...high, roadLift: NaN },
    { ...high, rise: -1 },
  ]) {
    expect(() => restoreProduction({ ...saved, transitPlans: [invalid] })).toThrow(/route/);
  }
  expect(() =>
    restoreProduction({ ...saved, transitPlans: [high, { ...high, from: 'b', to: 'a' }] })
  ).toThrow(/route/);
});

test('a low tower under a long span gets a full clear opening between its columns', () => {
  const left = site('a', 0, -19),
    right = site('b', 0, 19),
    low = site('court', 0, 0);
  const base = presetPlan('Court').floors[0];
  for (const tower of [left, right])
    tower.floorPlan = { floors: Array(5).fill(base), link: 'tube' };
  low.floorPlan = presetPlan('Court');
  const plans = [{ ...high, levelA: 4, levelB: 4, rise: 0, roadLift: 0 }];
  const line = districtRoutes([left, right, low], flat, plans).find(
    (l) => l.a.id === 'a' && l.b.id === 'b'
  );
  if (!line?.piers) throw Error('No bridge over lower tower');
  const stations = [0, ...line.piers.map((p) => p.d), line.length];
  expect(line.piers.length).toBeGreaterThanOrEqual(2);
  for (const pier of line.piers)
    expect(Math.abs(point(line, pier.d, pier.side).z)).toBeGreaterThan(6.75);
  for (let i = 1; i < stations.length; i++)
    expect(stations[i] - stations[i - 1]).toBeLessThanOrEqual(16);
});

test('parallel utility corridors get offset columns and keep both rows of footings clear', () => {
  const [link] = districtRoutes(sites, flat, [high]);
  const lanes = [0, -ROAD_SIDE].map((z) => ({
    id: 'utility:' + z,
    x: 0,
    z,
    yaw: 0,
    halfX: 16,
    halfZ: 0.45,
    bottom: 0,
    top: 0.91,
  }));
  expect(fitSupports(link, [], flat, lanes)).toBe(true);
  expect(link.piers?.length).toBe(5);
  expect(link.roadPiers?.length).toBe(5);
  for (const p of supports(link)) {
    for (const lane of lanes) expect(Math.abs(p.z - lane.z)).toBeGreaterThan(0.45 + 0.76);
  }
});

test('a rising bridge reserves headroom only where the lower span actually passes beneath', () => {
  const [template] = districtRoutes(sites, flat, [high]);
  const span = (z: number, length: number, a: number, b: number): Link => ({
    ...template,
    start: new Vector3(0, a, z),
    yaw: 0,
    length,
    slope: (b - a) / length,
    deck: Array.from({ length: 41 }, (_, i) => a + ((b - a) * i) / 40),
    road: [],
    piers: [],
    roadPiers: [],
  });
  const upper = span(-20, 40, 1.4, 9.5),
    lower = span(2, 18, 1.3, 1.3);
  expect(fitSupports(upper, [lower], flat, [])).toBe(true);
  expect(lower.piers?.some((p) => p.side === 0)).toBe(true);
  expect(upper.piers?.filter((p) => p.d > 22).every((p) => Math.abs(p.side) > 2.6)).toBe(true);
});
