import { seedSites } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import {
  AbstractMesh,
  FreeCamera,
  Mesh,
  NullEngine,
  Quaternion,
  Ray,
  Scene,
  Vector3,
} from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import Prefabs from '@/models/scene/Prefabs';
import WorldManager from '@/models/terrain/WorldManager';
import BuildingPlacementService, {
  historyPlacementIssue,
} from '@/services/BuildingPlacementService';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { productionItem } from '@/models/machines/Production';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { newExcavation, type SavedVolumePatch } from '@/models/terrain/ExcavationState';
import { engineToOre, activeOreFrame } from '@/models/terrain/OreCoordinates';

const design = BuildRegistry.getById('replicator_01')!;
const user = 'construction-pilot';
let engine: NullEngine, scene: Scene, placement: BuildingPlacementService;
function site(id: string, x = 0, z = 6): PlacedBuildingData {
  return {
    id,
    blueprintId: design.id,
    position: { x, y: 0, z },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: user,
    anchorVersion: 2,
  };
}
beforeEach(() => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(user);
  engine = new NullEngine();
  scene = new Scene(engine);
  new FreeCamera('construction-view', new Vector3(0, 15, 0), scene);
  new Mesh('playerFoot_' + user, scene);
  vi.stubGlobal('scene', scene);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0, chunkId: '' }) });
  vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(null);
  placement = new BuildingPlacementService(scene);
});
afterEach(() => {
  placement.dispose();
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
it('fits a no-earthworks pipe junction between nearby outdoor replicators without overlapping them', () => {
  const buildings = useBuildingStore();
  buildings.placedBuildings = [site('left', -2.25, 6), site('right', 2.25, 6)];
  const validate = (placement as any).validatePosition.bind(placement);
  const junction = BuildRegistry.getById('pipe_joint_01')!;
  expect(validate(junction, new Vector3(0, 0, 6))).toBe(true);
  // 0.88 m half-width + 0.45 m fitting + 0.25 m clearance.
  expect(validate(junction, new Vector3(0.65, 0, 6))).toBe(true);
  expect(validate(junction, new Vector3(0.7, 0, 6))).toBe(false);
  // Earthworking machines retain the terrain-vertex margin.
  buildings.placedBuildings = [site('left', 0, 6)];
  expect(validate(design, new Vector3(2.75, 0, 6))).toBe(false);
  expect(validate(design, new Vector3(2.8, 0, 6))).toBe(true);
});
it('keeps intact ground buildable within a sector and resolves the local support footprint', () => {
  const state = newExcavation(),
    production = useProductionStore();
  const target = new Vector3(0, 0, 6),
    center = engineToOre(target);
  const cut = { id: 'pit', center: { x: center.x + 6, y: center.y, z: center.z }, radius: 1 };
  state.patches.test = {
    frame: activeOreFrame(),
    origin: { x: center.x - 1, y: -32, z: center.z - 4 },
    width: 8,
    depth: 8,
    cuts: [cut],
  } as SavedVolumePatch;
  production.data.excavation = state;
  const validate = (placement as any).validatePosition.bind(placement);
  expect(validate(design, target)).toBe(true);
  cut.center.x = center.x;
  expect(validate(design, target)).toBe(false);
  expect(placement.routeConflict).toMatch(/excavation/i);
  cut.center.y = center.y - 80;
  expect(validate(design, target)).toBe(true);
  cut.center.y = center.y;
  Object.assign(cut, { backfilled: true });
  expect(validate(design, target)).toBe(true);
});

it('places a pipe fitting without earthworks in an excavated sector but still protects its support', () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  buildings.placedBuildings = [
    { ...site('a', -8, 6), blueprintId: 'pipe_joint_01' },
    { ...site('b', 8, 6), blueprintId: 'pipe_joint_01' },
  ];
  production.data.lines = [
    {
      id: 'pipe',
      kind: 'pipe',
      from: 'a',
      to: 'b',
      item: 'water',
      bends: [],
      reserve: 0,
      fast: false,
      paused: false,
      progress: 0,
      sections: 2,
    },
  ];
  const point = new Vector3(0, 0, 6),
    global = engineToOre(point),
    state = newExcavation();
  state.patches.test = {
    frame: activeOreFrame(),
    origin: { x: global.x - 4, y: -100, z: global.z - 4 },
    width: 8,
    depth: 8,
    cuts: [{ id: 'deep', center: { x: global.x, y: global.y - 80, z: global.z }, radius: 1 }],
  } as SavedVolumePatch;
  production.data.excavation = state;
  const validate = (placement as any).validatePosition.bind(placement);
  expect(validate(BuildRegistry.getById('pipe_joint_01'), point)).toBe(true);
  expect(validate(design, point)).toBe(false);
  state.patches.test.cuts[0].center.y = global.y - 2;
  expect(validate(BuildRegistry.getById('pipe_joint_01'), point)).toBe(false);
  expect(buildings.placementError).toMatch(/excavation|support/i);
});
it('suggests clear ground within reach, consumes repeat yaw once, and never redirects a deliberate target', async () => {
  const buildings = useBuildingStore();
  buildings.placedBuildings.push(site('first'));
  const proposal = placement.suggestAim(design, { x: 0, z: 6 })!;
  // Generated defaults must clear both measured faces and one terrain vertex.
  const gapX = Math.max(0, Math.abs(proposal.x) - 2 * 0.88);
  const gapZ = Math.max(0, Math.abs(proposal.z - 6) - 2 * 0.6);
  expect(Math.hypot(gapX, gapZ)).toBeGreaterThanOrEqual(WorldManager.chunkSize / 127);
  expect(Math.hypot(proposal.x, proposal.z)).toBeLessThanOrEqual(14);
  const distant = placement.suggestAim(design, { x: 0, z: 17.8 })!;
  expect(Math.hypot(distant.x, distant.z)).toBeLessThanOrEqual(14);
  buildings.openConstruction(design.id);
  placement.setNextYaw(Math.PI / 12);
  buildings.selectBlueprintToBuild(design.id);
  buildings.worldAim = proposal;
  await vi.waitFor(() => expect(placement.getGhostMesh()).not.toBeNull());
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(placement.placementYaw).toBeCloseTo(Math.PI / 12);
  expect(buildings.placementBlock).toBe('');
  buildings.worldAim = { x: 0, z: 6 };
  scene.onBeforeRenderObservable.notifyObservers(scene);
  expect(buildings.worldAim).toEqual({ x: 0, z: 6 });
  expect(buildings.placementBlock).toMatch(/Too close/);
  expect(buildings.canPlan).toBe(false);
  buildings.cancelPlacement();
  await nextTick();
  buildings.selectBlueprintToBuild(design.id);
  await nextTick();
  expect(placement.placementYaw).toBe(0);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => null });
  expect(placement.suggestAim(design, proposal)).toBeNull();
});
it('rechecks reach and operator clearance without moving the drone preview', async () => {
  const buildings = useBuildingStore();
  buildings.openConstruction(design.id);
  buildings.selectBlueprintToBuild(design.id);
  buildings.worldAim = { x: 0, z: 6 };
  await vi.waitFor(() => expect(placement.getGhostMesh()).not.toBeNull());
  const foot = scene.getMeshByName('playerFoot_' + user);
  if (!foot) throw Error('Missing operator');
  const check = (z: number) => {
    foot.position.z = z;
    scene.onBeforeRenderObservable.notifyObservers(scene);
    expect(buildings.worldAim).toEqual({ x: 0, z: 6 });
    expect(placement.getGhostMesh()?.position.z).toBe(6);
    return buildings.placementBlock;
  };
  expect(check(6)).toMatch(/Too close/);
  expect(check(8.1)).toBe('');
  expect(check(21)).toMatch(/Outside reach/);
  expect(check(11)).toBe('');
});
it('revalidates the exact saved location, including plans and support, in the current engine frame', () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  const saved = site('moved');
  const global = WorldManager.toGlobal(new Vector3(0, 0, 6));
  saved.globalPosition = { x: global.x, y: global.y, z: global.z };
  saved.position.z = 60;
  buildings.placedBuildings.push(site('moved'));
  buildings.placementError = 'Keep this message';
  placement.routeConflict = 'Keep this hint';
  expect(historyPlacementIssue(saved)).toBe('');
  buildings.placedBuildings.push(site('neighbor', 2));
  expect(historyPlacementIssue(saved)).toMatch(/Too close/);
  buildings.placedBuildings.pop();
  production.data.worksites = {
    job: { building: site('job'), required: { regolith: 3 }, delivered: {}, fill: 0 },
  };
  expect(historyPlacementIssue(saved)).toMatch(/blueprint/);
  production.data.worksites = {};
  expect(historyPlacementIssue({ ...saved, foundationId: 'lost' })).toMatch(/support/);
  expect(historyPlacementIssue(site('far', 30))).toMatch(/closer/);
  expect(historyPlacementIssue(site('suit', 0, 1))).toMatch(/Step clear/);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 3, chunkId: '' }) });
  expect(historyPlacementIssue(saved)).toMatch(/height changed/);
  expect(historyPlacementIssue(saved,true)).toBe('');
  expect(historyPlacementIssue({...saved,foundationId:'lost'},true)).toMatch(/support/);
  buildings.placedBuildings.push(site('neighbor',2));
  expect(historyPlacementIssue(saved,true)).toMatch(/Too close/);
  buildings.placedBuildings.pop();
  vi.stubGlobal('terrainManager',{sampleHeightAtEngine:()=>({y:5,chunkId:''})});
  expect(historyPlacementIssue(saved,true)).toMatch(/within 4 m/);
  expect(buildings.placementError).toBe('Keep this message');
  expect(placement.routeConflict).toBe('Keep this hint');
});
it('keeps one live collision set while moving and reversing, then re-adds a dismantled ID once', async () => {
  const collisions = {
    listCollisions: [] as AbstractMesh[],
    appendCollisionByMeshes(parts: AbstractMesh[]) {
      this.listCollisions.push(...parts);
    },
  };
  vi.stubGlobal('collisions', collisions);
  const buildings = useBuildingStore();
  const original = site('live', -6, 0),
    moved = site('live', 6, 0);
  moved.rotation = Quaternion.FromEulerAngles(0, Math.PI / 2, 0);
  const hit = (x: number) => {
    const ray = new Ray(new Vector3(x, 10, 0), Vector3.Down(), 12);
    return collisions.listCollisions.some((m) => m.checkCollisions && ray.intersectsMesh(m).hit);
  };
  await BuildingSpawnService.spawnSingleBuilding(scene, buildings, original);
  const meshes = [...collisions.listCollisions];
  expect(meshes.length).toBeGreaterThan(0);
  expect(hit(-6)).toBe(true);
  await BuildingSpawnService.spawnSingleBuilding(scene, buildings, moved);
  expect(collisions.listCollisions.length).toBe(meshes.length);
  expect(meshes.every((mesh, i) => collisions.listCollisions[i] === mesh)).toBe(true);
  expect(hit(-6)).toBe(false);
  expect(hit(6)).toBe(true);
  await BuildingSpawnService.spawnSingleBuilding(scene, buildings, original);
  expect(hit(-6)).toBe(true);
  expect(hit(6)).toBe(false);
  BuildingSpawnService.despawnSingleBuilding(scene, original.id);
  expect(collisions.listCollisions).toHaveLength(0);
  await BuildingSpawnService.spawnSingleBuilding(scene, buildings, original);
  expect(collisions.listCollisions).toHaveLength(meshes.length);
  expect(hit(-6)).toBe(true);
});

it('keeps a live wire through move, undo and redo and blocks extensions and unrelated obstacles', async () => {
  const { wiredSites } = await import('@/models/building/SitePlan');
  const buildings = useBuildingStore();
  const production = useProductionStore();
  const inventory = useInventoryStore();
  await inventory.initializeInventory(user);
  await inventory.addItem(user, productionItem('regolith', 3));
  await production.load();
  const generator = { ...site('solar', -7, -8), blueprintId: 'solar_array_01' };
  const pump = { ...site('pump', 7, -8), blueprintId: 'water_extractor_01' };
  buildings.placedBuildings.push(generator, pump);
  await seedSites([generator, pump]);
  await BuildingSpawnService.spawnPlacedBuildings(scene, buildings);
  const panel = scene.meshes.find((m) => m.metadata?.buildingId === generator.id)!;
  const originalX = panel.getAbsolutePosition().x;
  await production.transact(({ production: state }) => {
    state.lines = [
      {
        id: 'wire',
        kind: 'wire',
        from: generator.id,
        to: pump.id,
        bends: [],
        item: 'regolith',
        reserve: 0,
        fast: false,
        sections: 2,
        progress: 0,
        paused: false,
      },
    ];
    return 'Wired';
  });
  const wireLive = () =>
    wiredSites(buildings.placedBuildings, {}, production.data.lines!).has('pump');
  expect(wireLive()).toBe(true);
  buildings.openConstruction(generator.blueprintId);
  buildings.worldBuild!.moving = { id: generator.id, planned: false };
  buildings.selectBlueprintToBuild(generator.blueprintId);
  await vi.waitFor(() => expect(placement.getGhostMesh()).not.toBeNull());
  const aim = (x: number, z: number) => {
    buildings.worldAim = { x, z };
    scene.onBeforeRenderObservable.notifyObservers(scene);
    return buildings.placementBlock;
  };
  expect(aim(-7, -8)).toMatch(/different position/);
  expect(aim(-11, -8)).toMatch(/closer|Shorten/);
  // Moving one metre must ignore the existing footprint of this solar array only.
  expect(aim(-6, -8)).toBe('');
  expect(wireLive()).toBe(true);
  expect(generator.position.x).toBe(-7);
  expect(aim(6, -8)).toMatch(/Too close/);
  expect(aim(-6, -8)).toBe('');
  await vi.waitFor(() => expect(buildings.canPlan).toBe(true));
  expect(buildings.canPlace).toBe(true);
  placement.confirmPlacementAttempt();
  await vi.waitFor(() => expect(buildings.isPlacementPending).toBe(false), { timeout: 4000 });
  expect(buildings.placementError).toBeNull();
  expect(panel.getAbsolutePosition().x).toBeCloseTo(originalX + 1);
  expect(buildings.getResourceCount('Regolith')).toBe(2);
  expect(wireLive()).toBe(true);
  expect(await buildings.undoConstruction(), buildings.placementError ?? '').toMatchObject({
    id: generator.id,
  });
  expect(panel.getAbsolutePosition().x).toBeCloseTo(originalX);
  expect(wireLive()).toBe(true);
  expect(buildings.getResourceCount('Regolith')).toBe(3);
  expect(await buildings.redoConstruction(), buildings.placementError ?? '').toMatchObject({
    id: generator.id,
  });
  expect(panel.getAbsolutePosition().x).toBeCloseTo(originalX + 1);
  expect(wireLive()).toBe(true);
  expect(buildings.getResourceCount('Regolith')).toBe(2);
  expect(historyPlacementIssue(site('unrelated', 0, -8))).toMatch(/Wire in the way/);
});
