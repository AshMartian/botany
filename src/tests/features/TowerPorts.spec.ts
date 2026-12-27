import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  MeshBuilder,
  NullEngine,
  Quaternion,
  Ray,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { floorY, portCell, presetPlan } from '@/models/building/FloorPlan';
import { reportOccupants } from '@/models/building/PressureDoors';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { startDistrictTransit } from '@/services/DistrictTransit';
import { districtRoutes, lanes, point, TOWER } from '@/services/DistrictRoutes';
import { liftAt, recoverBasementRider, roomAt } from '@/services/StationLift';

let engine: NullEngine;
let scene: Scene;

function tower(id: string, x: number, y: number, yaw: number, style = 'Court') {
  return {
    id,
    blueprintId: TOWER,
    position: { x, y, z: 0 },
    rotation: Quaternion.FromEulerAngles(0, yaw, 0),
    placedByPlayerId: 'local',
    anchorVersion: 2 as const,
    floorPlan: presetPlan(style),
  };
}

beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  vi.stubGlobal('scene', scene);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(50);
});

afterEach(() => {
  for (const site of useBuildingStore().placedBuildings)
    BuildingSpawnService.despawnSingleBuilding(scene, site.id);
  scene.dispose();
  engine.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function tick(frames = 1) {
  for (let i = 0; i < frames; i++) {
    scene.onBeforeRenderObservable.notifyObservers(scene);
    scene.onBeforeActiveMeshesEvaluationObservable.notifyObservers(scene);
    for (const mesh of scene.meshes) mesh.computeWorldMatrix(true);
    scene.onAfterActiveMeshesEvaluationObservable.notifyObservers(scene);
  }
}

const doors = (kind: string) =>
  scene.meshes.filter((mesh) => mesh.isEnabled() && mesh.metadata?.slidingDoor === kind);

it('connects a third storey to a rotated street entrance and restores its canopy on removal', async () => {
  const store = useBuildingStore();
  const a = tower('lower', 0, 0, Math.PI / 2, 'Spire');
  const b = tower('higher', 35, floorY(2) - floorY(0), -Math.PI / 2);
  const sites = [a, b];
  store.placedBuildings = sites;
  await BuildingSpawnService.spawnPlacedBuildings(scene, store);
  tick();
  const canopies = () =>
    scene.meshes.filter((mesh) => mesh.isEnabled() && mesh.name.includes('_canopy_'));
  const originalCount = canopies().length;
  const streetAtB = () =>
    doors('street')
      .find((panel) => panel.metadata.buildingId === b.id)
      ?.getAbsolutePosition();
  const hasSeat = () =>
    scene.pickWithRay(
      new Ray(new Vector3(35, floorY(2) + 1.1, 5.29), Vector3.Down(), 0.9),
      (mesh) => mesh.isEnabled() && mesh.checkCollisions
    )?.hit;
  expect(originalCount).toBeGreaterThan(0);
  expect(streetAtB()?.x).toBeCloseTo(29);
  expect(hasSeat()).toBe(true);

  const links = districtRoutes(sites, () => 0, [
    { from: a.id, to: b.id, kind: 'tube', levelA: 2, levelB: 0, rise: 0, roadLift: 0 },
  ]);
  expect(links[0]).toMatchObject({ sideA: 0, sideB: 0, levelA: 2, levelB: 0 });
  lanes.set(scene, links);
  tick();
  expect(doors('tube')).toHaveLength(4);
  expect(doors('bridge')).toHaveLength(0);
  expect(canopies()).toHaveLength(originalCount);
  expect(doors('street')).toHaveLength(4);
  expect(streetAtB()?.x).toBeCloseTo(35);
  expect(streetAtB()?.z).toBeCloseTo(6);
  expect(hasSeat()).toBe(false);
  expect(
    canopies()
      .find((mesh) => mesh.metadata.buildingId === b.id)
      ?.getAbsolutePosition().z
  ).toBeCloseTo(6);
  const [link] = links;
  for (const panel of doors('tube')) {
    const end = panel.metadata.buildingId === a.id ? 0 : link.length;
    expect(Vector3.Distance(panel.getAbsolutePosition(), point(link, end))).toBeLessThan(0.001);
  }
  const lowLift = new Vector3(0, floorY(2) + 0.98, 0);
  const highLift = new Vector3(35, lowLift.y, 0);
  expect(liftAt(scene, sites, lowLift)?.stops.map((stop) => stop.name)).toEqual([
    '1 · Street',
    '2',
    '3 · Transit',
    '4',
    '5',
  ]);
  expect(liftAt(scene, sites, highLift)?.stops[0].name).toBe('1 · Street · Transit');
  expect(roomAt(sites, lowLift, scene)?.exits).toEqual([
    portCell(a.floorPlan.floors[2], 0),
    -1,
    -1,
    -1,
  ]);
  lanes.set(scene, []);
  tick();
  expect(doors('tube')).toHaveLength(0);
  expect(doors('street')).toHaveLength(4);
  expect(canopies()).toHaveLength(originalCount);
  expect(streetAtB()?.x).toBeCloseTo(29);
  expect(hasSeat()).toBe(true);
  expect(liftAt(scene, sites, highLift)?.stops[0].name).toBe('1 · Street');
});

it('walks uphill between two B1 lifts and evacuates the local rider on a live reroute', async () => {
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: (x: number) => ({ y: 32 + 0.1 * x }) });
  scene.activeCamera = new FreeCamera('visitor', new Vector3(0, 30, -2), scene);
  const store = useBuildingStore();
  const a = tower('west', 0, 32, Math.PI / 2);
  const b = tower('east', 30, 35, 0);
  const sites = [a, b];
  store.placedBuildings = sites;
  const production = useProductionStore().data;
  const bore = {
    from: a.id,
    to: b.id,
    kind: 'tube' as const,
    levelA: -1,
    levelB: -1,
    rise: 0,
    roadLift: 0,
  };
  production.transitPlans = [bore];
  await BuildingSpawnService.spawnPlacedBuildings(scene, store);
  startDistrictTransit(scene);
  tick();
  expect(doors('tube')).toHaveLength(4);
  expect(lanes.get(scene)?.[0]).toMatchObject({ levelA: -1, levelB: -1 });
  usePlayerStore().selfPlayerId = 'local';
  const foot = MeshBuilder.CreateBox(
    'playerFoot_local',
    { width: 0.6, height: 1.78, depth: 0.6 },
    scene
  );
  foot.ellipsoid.set(0.3, 0.89, 0.3);
  foot.position.set(0, a.position.y + floorY(-1) + 0.98, 0);
  reportOccupants(scene, [foot.position]);
  tick(8);
  for (let step = 0; step < 150; step++) {
    const support = scene.pickWithRay(
      new Ray(foot.position, Vector3.Down(), 1.25),
      (mesh) => mesh.checkCollisions && mesh.isEnabled()
    );
    if (!support?.pickedPoint) throw Error('Missing deck at x = ' + foot.position.x);
    foot.moveWithCollisions(new Vector3(0.2, support.pickedPoint.y + 0.96 - foot.position.y, 0));
    tick();
  }
  expect(foot.position.x).toBeCloseTo(30, 0);
  expect(liftAt(scene, sites, foot.position)).toMatchObject({ site: b.id, current: 0 });
  production.transitPlans = [{ ...bore, kind: 'bridge', levelA: 1, levelB: 1 }];
  tick(16);
  expect(doors('tube')).toHaveLength(0);
  expect(doors('bridge')).toHaveLength(4);
  expect(foot.position.y).toBeCloseTo(b.position.y + floorY(0) + 0.98);
  expect(roomAt(sites, foot.position, scene)).toMatchObject({ level: 0, name: 'Lift' });
});

it('restores a walkable B1, seals its spare ports and removes the bay without moving the street', async () => {
  const store = useBuildingStore();
  const a = tower('west', 0, 32, Math.PI / 2);
  const b = tower('east', 30, 35, 0);
  const sites = [a, b];
  store.placedBuildings = sites;
  const links = districtRoutes(sites, (x) => 32 + 0.1 * x, [
    { from: b.id, to: a.id, kind: 'tube', levelA: -1, levelB: -1, rise: 0, roadLift: 0 },
  ]);
  expect(links).toHaveLength(1);
  lanes.set(scene, links);
  await BuildingSpawnService.spawnPlacedBuildings(scene, store);
  tick();
  expect(doors('tube')).toHaveLength(4);
  const landing = new Vector3(0, 32 - 6 + 0.98, 0);
  const lobby = new Vector3(0, 32 + floorY(0) + 0.98, 0);
  const hit = (p: Vector3, direction: Vector3) =>
    scene.pickWithRay(new Ray(p, direction, 3), (mesh) => mesh.checkCollisions && mesh.isEnabled());
  const before = hit(lobby, Vector3.Down())?.pickedPoint;
  expect(before?.y).toBeCloseTo(32 + floorY(0) + 0.057);
  expect(hit(landing, Vector3.Down())?.pickedPoint?.y).toBeCloseTo(26.057);
  expect(hit(landing, Vector3.Up())?.hit).toBe(true);
  expect(liftAt(scene, sites, landing)).toMatchObject({
    current: 0,
    stops: [{ name: 'B1 · Transit' }, { name: '1 · Street' }, { name: '2' }],
  });
  expect(roomAt(sites, landing, scene)).toMatchObject({
    level: -1,
    name: 'Lift',
    exits: [12, -1, -1, -1],
  });
  expect(roomAt(sites, landing.add(new Vector3(0, 0, 4)), scene)).toBeUndefined();
  const foot = MeshBuilder.CreateBox(
    'playerFoot_test',
    { width: 0.6, height: 1.78, depth: 0.6 },
    scene
  );
  foot.ellipsoid.set(0.3, 0.89, 0.3);
  foot.position.copyFrom(landing);
  reportOccupants(scene, [foot.position]);
  tick(9);
  expect(hit(landing, Vector3.Right())?.hit).toBe(false);
  for (const side of [Vector3.Left(), Vector3.Forward(), Vector3.Backward()])
    expect(hit(landing, side)?.hit).toBe(true);
  for (let step = 0; step < 27; step++) {
    foot.computeWorldMatrix(true);
    foot.moveWithCollisions(new Vector3(0.1, 0, 0));
  }
  expect(foot.position.x).toBeCloseTo(2.7);
  recoverBasementRider(scene, 'test', sites, links, [...links]);
  expect(foot.position.x).toBeCloseTo(2.7);
  recoverBasementRider(scene, 'test', sites, links, []);
  expect(foot.position.equals(lobby)).toBe(true);
  foot.position.copyFrom(landing);
  recoverBasementRider(scene, 'test', sites, links, []);
  expect(foot.position.equals(lobby)).toBe(true);
  lanes.set(scene, []);
  tick();
  expect(hit(landing, Vector3.Down())?.hit).toBe(false);
  expect(hit(lobby, Vector3.Down())?.pickedPoint).toEqual(before);
  expect(liftAt(scene, sites, landing)).toBeUndefined();
  expect(liftAt(scene, sites, lobby)?.current).toBe(0);
  expect(roomAt(sites, landing, scene)).toBeUndefined();
  expect(doors('tube')).toHaveLength(0);
  lanes.set(scene, [...links]);
  tick();
  expect(hit(landing, Vector3.Down())?.pickedPoint?.y).toBeCloseTo(26.057);
  expect(doors('tube')).toHaveLength(4);
  expect(hit(landing, Vector3.Right())?.pickedMesh?.metadata?.slidingDoor).toBe('tube');
});
