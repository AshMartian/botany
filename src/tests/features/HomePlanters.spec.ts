import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  FreeCamera,
  PBRMaterial,
  NullEngine,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import { soySpecimen } from '@/models/biology/Specimen';
import { SOY_SECONDS, newSoyTray } from '@/models/biology/Soy';
import { newBiosphere } from '@/models/biology/Biosphere';
import { wildPlant, type FlowerPlot } from '@/models/biology/FlowerGenes';
import { homePlanters, type PlanterSpan } from '@/models/biology/HomePlanters';
import { createFurnishing, modularTower } from '@/models/building/ModularTower';
import { floorY, planIssue, presetPlan } from '@/models/building/FloorPlan';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { nextTick, ref } from 'vue';
import { bindClimate, SOL_SECONDS } from '@/models/MarsClimate';
import { PLANET_HEIGHT, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { localGrowLight, setGrowLights } from '@/models/building/GrowLamps';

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
  // Tiny shoots need the seed's gold surface to stand out against bare soil.
  const gold = () => {
    const colors = batch.getVerticesData('color')!;
    let count = 0;
    for (let i = 0; i < colors.length; i += 4)
      if (colors[i] > 0.45 && colors[i + 1] > 0.3 && colors[i + 2] < 0.3) count++;
    return count;
  };
  const seedColor = gold();
  expect(seedColor).toBeGreaterThan(0);
  production.data.soy.home.progress = 2;
  await nextTick();
  expect(gold()).toBe(seedColor);
  production.data.soy.home.progress = 6;
  await nextTick();
  const sprouted = top();
  expect(gold()).toBe(0);
  expect(sprouted).toBeGreaterThan(seeds);
  production.data.soy.home.progress = 27;
  await nextTick();
  const mature = batch.getTotalIndices();
  const matureShape = Array.from(batch.getVerticesData('position')!);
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
  // Cups 0, 3 and 6 all use the first shape. Each yields its entire specimen.
  const shape = soySpecimen(27 / (SOY_SECONDS - 1), 0);
  expect(batch.getTotalIndices()).toBe(mature - 3 * shape.indices!.length);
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
  expect(Array.from(batch.getVerticesData('position')!)).toEqual(matureShape);
  production.data.soy.home.progress = 0;
  await nextTick();
  expect(top()).toBeCloseTo(seeds);
  expect(stock(root)[0].isVisible).toBe(true);
  production.data.soy.home.planted = 0;
  await nextTick();
  expect(top()).toBeLessThan(seeds);
  BuildingSpawnService.despawnSingleBuilding(scene, 'home');
  expect(batch.isDisposed()).toBe(true);
});

it('keeps the full growth cycle in one batch inside the greenhouse struts', async () => {
  const root = await spawn('hydroponics_01');
  const data = useProductionStore().data;
  data.soy = { home: newSoyTray(14) };
  // The struts are straight segments on the arc, each spanning pi / 16.
  const clearance = 1.837 * Math.cos(Math.PI / 32) - 0.036;
  for (let t = 0; t < SOY_SECONDS; t++) {
    data.soy.home.progress = t;
    await nextTick();
    const batches = root.getChildMeshes().filter((m) => m.name.endsWith('_soy'));
    expect(batches).toHaveLength(1);
    const p = batches[0].getVerticesData('position')!;
    let radius = 0;
    for (let i = 0; i < p.length; i += 3)
      radius = Math.max(radius, Math.hypot(p[i], p[i + 1] - 0.42, p[i + 2]));
    expect(radius, 'Soy at ' + t + ' s').toBeLessThan(clearance);
  }
});

it('grows soy within a tray icon stage and restores the same shape on a second building', async () => {
  const first = await spawn('hydroponics_01');
  const second = await spawn('hydroponics_01', 'other');
  const data = useProductionStore().data;
  data.soy = { home: { ...newSoyTray(14), progress: 7 } };
  await nextTick();
  const crop = (r: TransformNode) => r.getChildMeshes().find((m) => m.name.endsWith('_soy'))!;
  const frame = (r: TransformNode) => Array.from(crop(r).getVerticesData('position')!);
  const early = frame(first);
  const buffer = crop(first).getVertexBuffer('position');
  data.soy.home.progress = 7.5;
  await nextTick();
  expect(crop(first).getVertexBuffer('position')).toBe(buffer);
  data.soy.other = { ...newSoyTray(14), progress: 7 };
  data.soy.home.progress = 10;
  await nextTick();
  expect(frame(first)).not.toEqual(early);
  expect(frame(second)).toEqual(early);
  data.soy.home.progress = 7;
  await nextTick();
  expect(frame(first)).toEqual(early);
  expect(frame(second)).toEqual(early);
  BuildingSpawnService.despawnSingleBuilding(scene, 'other');
  expect(crop(first).isDisposed()).toBe(false);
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

const bulb = (root: TransformNode) => {
  const lamp = root.getChildMeshes().find((mesh) => mesh.material?.metadata?.growLamp);
  if (!(lamp?.material instanceof PBRMaterial)) throw Error('No grow lamp');
  return lamp.material;
};
it('dims each greenhouse and its crop independently as local sunlight and grid power change', async () => {
  const site = (id: string, x: number, blueprintId = 'hydroponics_01') => ({
    id,
    blueprintId,
    globalPosition: { x, y: 0, z: PLANET_HEIGHT / 2 },
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'tester',
  });
  const east = site('home', 0),
    west = site('twin', PLANET_WIDTH / 2);
  const store = useBuildingStore();
  store.placedBuildings = [
    east,
    west,
    site('eastPV', 0, 'solar_array_01'),
    site('westPV', PLANET_WIDTH / 2, 'solar_array_01'),
  ];
  const clock = ref(SOL_SECONDS / 12);
  const stop = bindClimate({
    clock: () => clock.value,
    landing: () => east.globalPosition,
    observer: () => east.globalPosition,
    dustFactor: () => 0,
    channel: () => 0,
  });
  try {
    const first = await spawn(east.blueprintId),
      second = await spawn(west.blueprintId, 'twin');
    useProductionStore().data.soy = { home: newSoyTray(14) };
    await nextTick();
    const crop = first.getChildMeshes().find((m) => m.name.endsWith('_soy'))!
      .material as PBRMaterial;
    const a = bulb(first),
      b = bulb(second);
    expect(a).not.toBe(b);
    expect(a.emissiveIntensity).toBe(0);
    expect(crop.emissiveIntensity).toBe(0);
    expect(b.emissiveIntensity).toBeGreaterThan(1);
    clock.value += SOL_SECONDS / 2;
    await nextTick();
    expect(a.emissiveIntensity).toBeGreaterThan(1);
    expect(crop.emissiveIntensity).toBe(1);
    expect(b.emissiveIntensity).toBe(0);
    store.placedBuildings = [east, west];
    await nextTick();
    expect(a.emissiveIntensity).toBe(0);
    expect(crop.emissiveIntensity).toBe(0);
  } finally {
    stop();
  }
});

it('keeps tray lighting local across an interior unload and reload', async () => {
  const home = await spawn('habitat_dome_01');
  setGrowLights(home, 0.5);
  step();
  const lamp = bulb(home);
  expect(lamp.emissiveIntensity).toBeCloseTo(0.5);
  camera.position.z = 70;
  step();
  expect(scene.materials).not.toContain(lamp);
  setGrowLights(home, 0);
  camera.position.z = 0;
  step();
  expect(bulb(home).emissiveIntensity).toBe(0);
});

it('keeps custom brightness and reading lamps independent of site dimming and previews', () => {
  const home = new TransformNode('home', scene);
  const model = (kind: 'grow' | 'lamp', light: string) => {
    const m = createFurnishing(scene, kind, kind, { light });
    for (const mesh of m.getChildMeshes()) localGrowLight(home, mesh);
    return m;
  };
  const cool = bulb(model('grow', 'ice')),
    off = bulb(model('grow', 'off'));
  const reading = model('lamp', 'warm')
    .getChildMeshes()
    .find((m) => (m.material as PBRMaterial).emissiveColor.r > 1)!.material as PBRMaterial;
  const preview = bulb(createFurnishing(scene, 'grow'));
  setGrowLights(home, 0);
  expect(reading.emissiveIntensity).toBe(1);
  expect(preview.emissiveIntensity).toBe(1);
  expect(cool.emissiveIntensity).toBe(0);
  setGrowLights(home, 1);
  expect(cool.emissiveColor.b).toBeGreaterThan(1);
  expect(off.emissiveColor.asArray()).toEqual([0, 0, 0]);
});

it('keeps lobby lighting separate between towers and scales forest lanterns without scene lights', async () => {
  const tower = await spawn('residential_tower_01'),
    other = await spawn('residential_tower_01', 'twin');
  setGrowLights(tower, 1);
  expect(bulb(tower).emissiveIntensity).toBe(1);
  expect(bulb(other).emissiveIntensity).toBe(0);
  const count = scene.lights.length;
  const forest = await spawn('mycelium_dome_01', 'forest');
  const gold = forest.getChildMeshes().find((m) => m.name.endsWith('_gold'))!
    .material as PBRMaterial;
  expect(gold.emissiveIntensity).toBe(0);
  setGrowLights(forest, 0.7);
  expect(gold.emissiveIntensity).toBeCloseTo(0.7);
  expect(scene.lights.length).toBe(count);
});

it('picks a real soy cup only on harvest and drops the pods before parking', async () => {
  const root = await spawn('hydroponics_01');
  const data = useProductionStore().data;
  // Cup zero belongs to a specialty plant. At harvest 12, skip it to reach cup three.
  plant({ [homePlanters({ blueprintId: 'hydroponics_01' })[0].id]: herb });
  data.soy = { home: { ...newSoyTray(13), harvests: 11, progress: SOY_SECONDS } };
  await nextTick();
  step();
  const arm = root.getChildMeshes().filter((m) => m.name.includes('_harvester_'));
  const claw = arm.find((m) => m.name.endsWith('_claw'))!;
  const pods = arm.find((m) => m.name.endsWith('_pods'))!;
  const crop = root.getChildMeshes().find((m) => m.name.endsWith('_soy'))!;
  const ripe = crop.getTotalIndices();
  const rest = claw.computeWorldMatrix(true).getTranslation();
  const visible = () => arm.filter((m) => m.isEnabled() && m.isVisible);
  expect(visible()).toHaveLength(1);
  expect(pods.isVisible).toBe(false);
  expect(arm.every((m) => !m.isPickable && !m.checkCollisions)).toBe(true);
  const tray = data.soy.home;
  tray.harvests++;
  tray.progress = 0;
  await nextTick();
  const clearance = 1.837 * Math.cos(Math.PI / 32) - 0.036;
  for (let i = 1; i <= 18; i++) {
    step();
    for (const mesh of visible()) {
      const matrix = mesh.computeWorldMatrix(true);
      const positions = mesh.getVerticesData('position')!;
      let radius = 0;
      for (let j = 0; j < positions.length; j += 3) {
        const v = Vector3.TransformCoordinates(Vector3.FromArray(positions, j), matrix);
        radius = Math.max(radius, Math.hypot(v.x, v.y - 0.42, v.z));
      }
      expect(radius, mesh.name).toBeLessThan(clearance);
    }
    if (i === 8) {
      expect(crop.getTotalIndices()).toBe(ripe);
      const tip = claw.getAbsolutePosition();
      expect(tip.x).toBeCloseTo(1.19 * Math.sin(2 * Math.PI / 3));
      expect(tip.z).toBeCloseTo(-1.19 / 2);
    }
    if (i === 9) {
      expect(pods.isVisible).toBe(true);
      expect(crop.getTotalIndices()).toBeLessThan(ripe);
    }
    if (i === 17) expect(pods.getAbsolutePosition().y).toBeLessThan(1.5);
  }
  expect(visible()).toHaveLength(1);
  expect(claw.computeWorldMatrix(true).getTranslation().equalsWithEpsilon(rest)).toBe(true);
  expect(pods.isVisible).toBe(false);
  expect(tray.harvests).toBe(12);
  camera.position.z = 80;
  step();
  tray.harvests++;
  await nextTick();
  step();
  expect(visible()).toHaveLength(1);
  camera.position.z = 0;
  step();
  tray.harvests++;
  await nextTick();
  step();
  BuildingSpawnService.despawnSingleBuilding(scene, 'home');
  step();
  expect(arm.every((mesh) => mesh.isDisposed())).toBe(true);
});
