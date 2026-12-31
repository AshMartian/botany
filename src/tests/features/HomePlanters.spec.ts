import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FreeCamera, NullEngine, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { newSoyTray } from '@/models/biology/Soy';
import { newBiosphere } from '@/models/biology/Biosphere';
import { wildPlant, type FlowerPlot } from '@/models/biology/FlowerGenes';
import { homePlanters, type PlanterSpan } from '@/models/biology/HomePlanters';
import { modularTower } from '@/models/building/ModularTower';
import { floorY, planIssue, presetPlan } from '@/models/building/FloorPlan';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { nextTick } from 'vue';

let scene: Scene, engine: NullEngine, camera: FreeCamera;
beforeEach(() => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  camera = new FreeCamera('visitor', new Vector3(0, 1.53, 0), scene);
  vi.spyOn(engine, 'getDeltaTime').mockReturnValue(200);
  useProductionStore().data.biology = { ...newBiosphere(), planters: {} };
});
afterEach(() => {
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
});
async function spawn(blueprintId: string, id = 'home') {
  await BuildingSpawnService.spawnSingleBuilding(scene, useBuildingStore(), {
    id,
    blueprintId,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    anchorVersion: 2,
    placedByPlayerId: 'tester',
  });
  const root = scene.getTransformNodeByName('placed_' + id + '_root');
  if (!root) throw Error('Missing home.');
  return root;
}
function plant(values: Record<string, FlowerPlot>) {
  const planters = useProductionStore().data.biology?.planters;
  if (!planters) throw Error('Missing planter record.');
  planters.home = values;
}
function step() {
  camera.getViewMatrix(true);
  scene.onBeforeRenderObservable.notifyObservers(scene);
}
const specimens = (root: TransformNode) =>
  root.getChildMeshes().filter((m) => m.metadata?.speciesKey);
const stock = (root: TransformNode) =>
  root.getChildMeshes().filter((m) => m.metadata?.planters?.length);
const tree = { genes: wildPlant('ash', 0, 'tree'), growth: 1 };
const herb = { genes: wildPlant('ash', 1, 'flower'), growth: 1 };

it('rotates with the hydroponics bay and releases all detailed growth at the glazed LOD', async () => {
  const home = await spawn('habitat_dome_01');
  step();
  expect(stock(home)).toHaveLength(2);
  expect(specimens(home)).toHaveLength(0);
  plant({ 'hydro-1': tree, 'hydro-2': herb });
  step();
  const [plantMesh] = specimens(home);
  expect(specimens(home)).toHaveLength(2);
  expect(stock(home).every((m) => !m.isVisible)).toBe(true);
  expect(home.getChildMeshes().filter((m) => m.name.endsWith('_remaining'))).toHaveLength(2);
  const first = plantMesh.computeWorldMatrix(true).getTranslation();
  expect(first.x).toBeGreaterThan(1);
  expect(first.y).toBeCloseTo(1.282, 3);
  for (const m of specimens(home)) {
    m.computeWorldMatrix(true);
    expect(m.getBoundingInfo().boundingBox.maximumWorld.y).toBeLessThan(2.02);
    expect(m.isPickable || m.checkCollisions).toBe(false);
  }
  useColonyStore().data.layouts.home = '3120';
  await nextTick();
  step();
  expect(plantMesh.computeWorldMatrix(true).getTranslation().x).toBeLessThan(-1);
  camera.position.z = 80;
  step();
  expect(plantMesh.isDisposed()).toBe(true);
  expect(stock(home)).toHaveLength(0);
  camera.position.z = 0;
  step();
  expect(specimens(home)).toHaveLength(2);
  expect(specimens(home)[0].computeWorldMatrix(true).getTranslation().x).toBeLessThan(-1);
  BuildingSpawnService.despawnSingleBuilding(scene, 'home');
  step();
  expect(scene.meshes.some((m) => m.metadata?.speciesKey)).toBe(false);
});

it('fits three hydroponic fruiting cups and never changes another garden sharing the model', async () => {
  const root = await spawn('hydroponics_01');
  const twin = await spawn('hydroponics_01', 'twin');
  const [original] = stock(twin);
  const all = original.getTotalIndices();
  const crop = (r: TransformNode) => r.getChildMeshes().find((m) => m.name.endsWith('_soy'));
  expect(crop(root)).toBeUndefined();
  expect(root.getChildMeshes().some((m) => m.name.endsWith('_leaf'))).toBe(false);
  const production = useProductionStore();
  production.data.soy = { home: newSoyTray(14) };
  await nextTick();
  const batch = crop(root)!;
  expect(batch.isPickable || batch.checkCollisions).toBe(false);
  const top = () => batch.getBoundingInfo().boundingBox.maximum.y;
  const seeds = top();
  production.data.soy.home.progress = 6;
  await nextTick();
  const sprouted = top();
  expect(sprouted).toBeGreaterThan(seeds);
  production.data.soy.home.progress = 27;
  await nextTick();
  const mature = batch.getTotalIndices();
  expect(top()).toBeGreaterThan(sprouted);
  const slots = homePlanters({ blueprintId: 'hydroponics_01' });
  plant(Object.fromEntries(slots.map(({ id }, i) => [id, i === 0 ? tree : herb])));
  step();
  expect(specimens(root)).toHaveLength(3);
  expect(specimens(twin)).toHaveLength(0);
  expect(original.isVisible).toBe(true);
  expect(original.getTotalIndices()).toBe(all);
  await nextTick();
  expect(crop(twin)).toBeUndefined();
  expect(crop(root)).toBe(batch);
  // Nine leaves of four triangles per occupied soy cup yield to the specialty plants.
  expect(batch.getTotalIndices()).toBe(mature - 3 * 9 * 4 * 3);
  for (const m of specimens(root)) {
    const world = m.computeWorldMatrix(true);
    const vertices = m.getVerticesData('position') ?? [];
    let far = 0;
    for (let i = 0; i < vertices.length; i += 3) {
      const p = Vector3.TransformCoordinates(Vector3.FromArray(vertices, i), world);
      far = Math.max(far, Math.hypot(p.x, p.y - 0.42, p.z));
    }
    expect(far).toBeLessThan(1.83);
  }
  plant({});
  step();
  expect(specimens(root)).toHaveLength(0);
  await nextTick();
  expect(batch.getTotalIndices()).toBe(mature);
  expect(stock(root)[0].isVisible).toBe(true);
  production.data.soy.home.planted = 0;
  await nextTick();
  expect(top()).toBeLessThan(seeds);
  BuildingSpawnService.despawnSingleBuilding(scene, 'home');
  expect(batch.isDisposed()).toBe(true);
});

it('swaps only the occupied lobby rosette and restores its exact source indices out of range', async () => {
  const tower = await spawn('residential_tower_01');
  const [surface] = stock(tower);
  const full = Array.from(surface.getIndices() ?? []);
  const [slot] = surface.metadata.planters as PlanterSpan[];
  plant({ [slot.id]: { ...tree, growth: 0 } });
  step();
  const [sprout] = specimens(tower);
  sprout.computeWorldMatrix(true);
  const small = sprout.getBoundingInfo().boundingBox.maximumWorld.y;
  expect(surface.getTotalIndices()).toBe(full.length - (slot.end - slot.first));
  plant({ [slot.id]: tree });
  step();
  const [mature] = specimens(tower);
  mature.computeWorldMatrix(true);
  expect(mature.getBoundingInfo().boundingBox.maximumWorld.y).toBeGreaterThan(small + 0.75);
  step();
  expect(specimens(tower)[0]).toBe(mature);
  camera.position.z = 25;
  step();
  expect(specimens(tower)).toHaveLength(0);
  expect(Array.from(surface.getIndices() ?? [])).toEqual(full);
});

it('agrees with actual unshelved bays, and keys custom fixtures by position across furniture edits', () => {
  const plan = presetPlan();
  const expected = () =>
    homePlanters({ blueprintId: 'residential_tower_01', floorPlan: plan })
      .map((x) => x.id)
      .sort();
  const actual = () => {
    const root = modularTower(scene, 'placed_test', plan);
    const slots = stock(root).flatMap((m) => m.metadata.planters as PlanterSpan[]);
    root.dispose();
    expect(slots.map((s) => s.id).sort()).toEqual(expected());
    return slots;
  };
  expect(actual().length).toBeGreaterThan(0);
  const items = [
    { kind: 'pot' as const, x: -4, z: 4, turn: 0 },
    { kind: 'grow' as const, x: 4, z: 5.25, turn: 0 },
  ];
  plan.interiors = { 0: { items, walls: [] } };
  expect(planIssue(plan)).toBe('');
  const ids = expected();
  const custom = actual();
  expect(custom.some((s) => s.x === -4 && s.z === 4 && s.y === floorY(0) + 0.59)).toBe(true);
  expect(custom.some((s) => s.x === 4 && s.y === floorY(0) + 0.72)).toBe(true);
  items.reverse();
  expect(expected()).toEqual(ids);
  expect(homePlanters({ blueprintId: 'industrial_factory_01' })).toEqual([]);
});

it('gives each kind of fixture the right mature socket, including room edits', () => {
  const fixtures = (blueprintId: string) => homePlanters({ blueprintId }).map((s) => s.socket);
  expect(fixtures('habitat_dome_01')).toEqual(['Small', 'Small']);
  expect(fixtures('hydroponics_01')).toEqual(['Small', 'Small', 'Small']);
  expect(fixtures('residential_tower_01')).toEqual(['Large', 'Large']);
  const floorPlan = presetPlan();
  floorPlan.interiors = {
    0: {
      walls: [],
      items: [
        { kind: 'pot', x: 4, z: 4, turn: 0 },
        { kind: 'grow', x: -4, z: 5.25, turn: 0 },
      ],
    },
  };
  const sockets = homePlanters({ blueprintId: 'residential_tower_01', floorPlan });
  expect(sockets.slice(0, 2).map((s) => s.socket)).toEqual(['Large', 'Medium']);
  expect(sockets.slice(2).every((s) => s.socket === 'Medium')).toBe(true);
});
