import { gameSaves } from '@/services/GameSaves';
import { seedColony, freshStorage } from '../persistence/gameStorage';
import { Tool } from '@/models/inventory/Tool';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, it, expect } from 'vitest';
import { Quaternion, Vector3 } from '@babylonjs/core';
import { useColonyStore } from '@/stores/colonyStore';
import { useQuestStore } from '@/stores/questStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { startColonyExperience } from '@/services/ColonyExperience';
import { onExperienceGain, type ExperienceGain } from '@/services/Experience';
import { productionItem, unitFor } from '@/models/machines/Production';
import { allocateBeds } from '@/services/Residents';
import { LAB, MAT, DOME, advanceBiology } from '@/models/biology/Biosphere';
import { waypointBearing } from '@/models/navigation/AtlasCoordinates';
import WorldManager from '@/models/terrain/WorldManager';

freshStorage();

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
const site = (id: string, blueprintId: string, x = 0) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'guide',
});
it('sends the player to the scanner recipe before an uncharted survey', () => {
  const q = useQuestStore();
  q.completed = ['starter-shovel', 'gather', 'replicator', 'refinery', 'power', 'field-tools'];
  expect(q.next?.recipeId).toBe('craft_scanner');
  useInventoryStore().items.push({
    ...new Tool('scanner').serialize(),
    stackId: 'owned-scanner',
    position: { type: 'inventory', index: 0 },
  });
  expect(q.next?.cue).toBe('scanner');
  expect(q.next?.recipeId).toBeUndefined();
});
it('follows real staff, samples, plant growth and research gates and recovers a lost facility', () => {
  const q = useQuestStore(),
    c = useColonyStore(),
    p = useProductionStore(),
    b = useBuildingStore();
  c.data.settlers = 1;
  c.data.clock = 0;
  allocateBeds(c.data, ['home']);
  b.placedBuildings = [site('home', 'habitat_dome_01', 5), site('turbine', 'wind_turbine_01', 25)];
  const main = q.objectives.filter((r) => !r.optional);
  q.completed = main
    .slice(
      0,
      main.findIndex((r) => r.id === 'lab')
    )
    .map((r) => r.id);
  expect(q.next?.blueprintId).toBe(LAB);
  const run = async (ticks: number) => {
    for (let i = 0; i < ticks; i++)
      advanceBiology(p.data, b.placedBuildings, () => 1, { x: 0, z: 0 }, c.data);
    await q.remember();
  };
  b.placedBuildings.push(site('lab', LAB, 35));
  expect(q.next?.progress).toEqual([0, 18, 'research']);
  run(18);
  expect(q.next?.cue).toBe('mycelium_culture');
  b.placedBuildings.push(site('bed', MAT, 50));
  expect(q.next?.id).toBe('soil-quality');
  unitFor(p.data, 'bed').stock.soil = 1;
  run(90);
  expect(q.next?.cue).toBe('dome_spore');
  b.placedBuildings.push(site('dome', DOME, 65));
  expect(q.next?.id).toBe('canopy');
  run(135);
  expect(q.next?.id).toBe('forest');
  unitFor(p.data, 'dome').stock.soil = 4;
  run(245);
  expect(p.data.biology?.research).toBe(96);
  expect(q.next?.id).toBe('seeds');
  c.data.disabled.lab = true;
  expect(q.next?.inspectId).toBe('lab');
  delete c.data.disabled.lab;
  b.placedBuildings.pop();
  expect(q.next?.id).toBe('take-dome_spore');
});
it('credits commits only, including a real blueprint delivery and no repeated refund or reload XP', async () => {
  usePlayerStore().setPlayerId('guide');
  const inv = useInventoryStore(),
    p = useProductionStore(),
    c = useColonyStore(),
    b = useBuildingStore();
  await inv.initializeInventory('guide');
  await p.load();
  const old = startColonyExperience(),
    stop = startColonyExperience();
  old();
  const add = (id: string, n: number) => inv.addItem('guide', productionItem(id, n));
  await add('regolith', 3);
  b.selectBlueprintToBuild('replicator_01');
  b.setPlacementStatus(true);
  expect(await b.confirmPlacement(new Vector3(10, 0, 0), Quaternion.Identity())).toBe(true);
  await gameSaves().flush();
  expect(c.data.xp).toBe(2);
  await add('iron', 2);
  expect((await b.craftRecipe('craft_wire')).success).toBe(true);
  expect((await b.craftRecipe('craft_wire')).success).toBe(false);
  await gameSaves().flush();
  expect(c.data.xp).toBe(3);
  const replicator = b.placedBuildings.find((building) => building.blueprintId === 'replicator_01')!;
  Object.assign(unitFor(p.data, replicator.id), {
    recipeId: 'refine_iron_ore',
    batches: 1,
    progress: 0,
    status: 'Processing',
  });
  await add('iron_ore', 2);
  const supplyGoal = { Iron: 2 };
  const step = p.supplyPlan(supplyGoal).steps.find(
    (entry) => entry.id === replicator.id && entry.load.iron_ore
  );
  expect(step).toBeDefined();
  expect(await p.loadSupply(supplyGoal, step!), p.message).toBe(true);
  await gameSaves().flush();
  expect(c.data.xp).toBe(3);
  b.placedBuildings.push(site('storage', 'storage_depot_01', 20));
  for (const direction of ['deposit', 'withdraw', 'deposit'] as const) {
    expect(await p.transfer('storage', 'wire', 1, direction), p.message).toBe(true);
    await gameSaves().flush();
    expect(c.data.xp).toBe(3);
  }
  const order = (id: string) => ({
    building: {
      ...site(id, 'replicator_01', 30),
      globalPosition: { x: 30, y: 0, z: 0 },
      paidMaterials: { Regolith: 3 },
    },
    required: { regolith: 3 },
    delivered: {},
    fill: 0,
  });
  expect(await p.supplyWorksite('site_one', order('site_one')), p.message).toBe(true);
  expect(await p.deliverWorksite('site_one', true)).toBe(false);
  await gameSaves().flush();
  expect(c.data.xp).toBe(3);
  await add('regolith', 3);
  expect(await p.deliverWorksite('site_one', true), p.message).toBe(true);
  await gameSaves().flush();
  expect(c.data.xp).toBe(4);
  expect(await p.cancelWorksite('site_one')).toBe(true);
  const second = order('site_two');
  expect(await p.supplyWorksite('site_two', second)).toBe(true);
  expect(await p.deliverWorksite('site_two', true)).toBe(true);
  await gameSaves().flush();
  expect(c.data.xp).toBe(4);
  await b.saveFinishedSite(second.building, undefined, 0);
  await gameSaves().flush();
  expect(c.data.xp).toBe(6);
  stop();
  await c.earn(4);
  await c.upgrade('mining');
  setActivePinia(createPinia());
  const saved = useColonyStore();
  expect(saved.data.xp).toBe(5);
  expect(saved.level).toBe(2);
  expect(saved.data.deliveryRecords).toEqual({});
});
it('gives the short heading across the planet seam relative to the camera', () => {
  const from = { x: WorldManager.WORLD_WIDTH - 3, z: 4 },
    to = { x: 2, z: 4 };
  expect(waypointBearing(from, to, { x: 1, z: 0 })).toEqual({ distance: 5, radians: 0 });
  expect(waypointBearing(from, to, { x: 0, z: 1 }).radians).toBeCloseTo(Math.PI / 2);
});

it('recovers a spent reserve before landing and advances from the actual first arrival', async () => {
  const q = useQuestStore(),
    c = useColonyStore(),
    b = useBuildingStore();
  const main = q.objectives.filter((r) => !r.optional);
  q.completed = main
    .slice(
      0,
      main.findIndex((r) => r.id === 'housing')
    )
    .map((r) => r.id);
  c.data.stored.tank = 10;
  c.data.food = 3;
  b.placedBuildings = [
    site('power', 'wind_turbine_01'),
    site('tank', 'water_tank_01'),
    site('farm', 'hydroponics_01'),
  ];
  for (const [step, id] of [
    ['housing', 'habitat_dome_01'],
    ['recreation', 'commons_01'],
    ['landing', 'landing_pad_01'],
  ]) {
    expect(q.next?.id).toBe(step);
    b.placedBuildings.push(site(step, id));
  }
  expect(q.next?.blueprintId).toBe('solar_array_01');
  for (let n = 0; n < 3; n++) b.placedBuildings.push(site('solar' + n, 'solar_array_01', 10 * n));
  await q.remember();
  await seedColony();
  const tick = async () => await c.tick(b.placedBuildings, new Map(), 1, 4);
  await tick();
  expect(q.next?.progress).toEqual([1, 30, 'seconds']);
  c.data.stored.tank = 0;
  await seedColony();
  await tick();
  expect(q.next?.id).toBe('services');
  expect(q.next?.inspectId).toBe('tank');
  c.data.stored.tank = 10;
  await seedColony();
  for (let t = 0; t < 29; t++) await tick();
  expect(q.next?.progress).toEqual([29, 30, 'seconds']);
  await tick();
  expect(c.data.settlers).toBe(1);
  expect(q.next?.id).toBe('biology');
});

it('credits each committed crafting batch equally and never rewards a rejected order', async () => {
  const player = 'xp-paid-batches';
  usePlayerStore().setPlayerId(player);
  const inv = useInventoryStore(),
    b = useBuildingStore(),
    c = useColonyStore();
  await inv.initializeInventory(player);
  await useProductionStore().load();
  const stop = startColonyExperience();
  const events: Readonly<ExperienceGain>[] = [];
  const stopEvents = onExperienceGain((gain) => events.push(gain));
  try {
    await inv.addItem(player, productionItem('iron', 4));
    const crafting = b.craftRecipe('craft_wire', 2);
    // A checkpoint immediately after dispatch must include the XP action
    // hook, even though it cannot run until crafting has committed.
    await gameSaves().flush();
    expect((await crafting).success).toBe(true);
    expect(c.data.xp).toBe(2);
    expect((await b.craftRecipe('craft_wire', 1)).success).toBe(false);
    await gameSaves().flush();
    expect(c.data.xp).toBe(2);
    expect(events).toEqual([{ source: 'craft.batch', amount: 2 }]);
    await inv.addItem(player, productionItem('iron', 2));
    expect((await b.craftRecipe('craft_wire')).success).toBe(true);
    await gameSaves().flush();
    expect(c.data.xp).toBe(3);
    await Promise.resolve();
    expect(events).toEqual([
      { source: 'craft.batch', amount: 2 },
      { source: 'craft.batch', amount: 1 },
    ]);
  } finally {
    stopEvents();
    stop();
  }
});
