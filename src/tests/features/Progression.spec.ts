import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useQuestStore } from '@/stores/questStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { planConstruction, planCrafting } from '@/models/machines/Progression';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
it('expands a solar array into real recipe batches without a circular power dependency', () => {
  const plan = planConstruction('solar_array_01', {});
  expect(plan.gather).toEqual({ 'Silica Ore': 8, 'Iron Ore': 10 });
  expect(plan.steps.some((s) => ['refine_iron', 'refine_silicon', 'extract_water'].includes(s.recipeId))).toBe(false);
  expect(plan.steps.find((step) => step.recipeId === 'craft_wire')?.batches).toBe(2);
  expect(plan.steps.find((step) => step.recipeId === 'craft_solar_cell')?.batches).toBe(2);
  expect(planConstruction('replicator_01', { Regolith: 2 }).gather).toEqual({ Regolith: 1 });
});
it('recognizes reordered construction, remembers completed lessons, and does not require optional polar travel', async () => {
  const buildings = useBuildingStore(),
    quests = useQuestStore();
  expect(quests.next?.id).toBe('starter-shovel');
  buildings.placedBuildings.push({
    id: 'b',
    blueprintId: 'replicator_01',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'quest-test',
  });
  await quests.remember();
  expect(quests.objectives.find((q) => q.id === 'gather')?.complete).toBe(true);
  expect(quests.next?.id).toBe('first-wire');
  buildings.placedBuildings = [];
  expect(quests.objectives.find((q) => q.id === 'replicator')?.complete).toBe(true);
  setActivePinia(createPinia());
  expect(useQuestStore().objectives.find((q) => q.id === 'replicator')?.complete).toBe(true);
  expect(
    useQuestStore()
      .objectives.filter((q) => !q.optional)
      .some((q) => q.id === 'polar')
  ).toBe(false);
});
it('completes fabrication and logistics from production evidence rather than placed models', () => {
  const production = useProductionStore(),
    quests = useQuestStore();
  expect(quests.objectives.find((q) => q.id === 'processing')?.complete).toBe(false);
  production.data.completed.refine_iron = 1;
  production.data.hauled = 4;
  expect(quests.objectives.find((q) => q.id === 'processing')?.complete).toBe(true);
  expect(quests.objectives.find((q) => q.id === 'logistics')?.complete).toBe(true);
});

it('plans buffer collection before new gathering without treating it as carried stock', () => {
  const bank = { Regolith: 5, Iron: 1 };
  const plan = planConstruction('solar_array_01', {}, bank);
  expect(plan.collect).toEqual({ Iron: 1 });
  expect(plan.gather).toEqual({ 'Silica Ore': 8, 'Iron Ore': 8 });
  expect(bank).toEqual({ Regolith: 5, Iron: 1 });
  expect(useBuildingStore().canAffordCost({ Iron: 1 })).toBe(false);
  expect(planConstruction('replicator_01', { Regolith: 1 }, { Regolith: 2 })).toMatchObject({
    collect: { Regolith: 2 },
    gather: {},
    steps: [],
  });
});

it('uses quarry aggregate alongside finite ore and ice for the first-colony expansion budget', async () => {
  const { REGOLITH_CELL_CAPACITY } = await import('@/models/machines/ResourceBudgets');
  const expansion = [
    'storage_depot_01',
    'hauler_01',
    'rover_pad_01',
    ...Array(3).fill('solar_array_01'),
    'water_extractor_01',
    'water_tank_01',
    'hydroponics_01',
    'habitat_dome_01',
    'commons_01',
    'landing_pad_01',
  ];
  const raw = expansion.reduce(
    (sum, id) => sum + (planConstruction(id, {}).gather.Regolith || 0),
    0
  );
  expect(raw).toBe(13);
  for (const id of expansion) expect(planConstruction(id, {}).steps.some((s) => s.recipeId === 'extract_water')).toBe(false);
  expect(raw + 40).toBeLessThanOrEqual(REGOLITH_CELL_CAPACITY);
});

it('powers the first colony and depot with four arrays without billing rover traction to the grid', async () => {
  const { computePowerGridStats } = await import('@/stores/machineStore');
  const blueprints = [
    ...Array(4).fill('solar_array_01'),
    'replicator_01',
    'excavator_01',
    'hauler_01',
    'rover_pad_01',
    'storage_depot_01',
    'water_extractor_01',
    'water_tank_01',
    'hydroponics_01',
    'habitat_dome_01',
    'commons_01',
    'landing_pad_01',
  ];
  const grid = computePowerGridStats(
    blueprints.map((blueprintId, index) => ({
      id: String(index),
      blueprintId,
      position: { x: index * 10, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'budget',
    }))
  );
  expect(grid.totalGenerationKw).toBe(48);
  expect(grid.totalDemandKw).toBe(47);
  expect(grid.efficiency).toBe(1);
});

it('requires completed transfers and work for the new optional lessons, preserving main goals', async () => {
  const quests = useQuestStore(),
    p = useProductionStore(),
    c = (await import('@/stores/colonyStore')).useColonyStore();
  const ids = ['utility-refill', 'paid-trade', 'service-parts', 'recycling'];
  p.data.waterCredits = { credit: { id: 'credit', tankId: 'tank', litres: 1, status: 'pending' } };
  const { newTrade } = await import('@/models/machines/Trade');
  p.data.trades = { pad: newTrade('silicon', 'source', 'dest', false) };
  p.data.recovery = {
    cache: {
      id: 'cache',
      buildingId: 'spare',
      blueprintId: 'storage_depot_01',
      position: { x: 0, y: 0, z: 0 },
      stock: { iron: 1 },
      phase: 'reserved',
    },
  };
  expect(quests.objectives.filter((q) => !q.optional)).toHaveLength(38);
  expect(quests.objectives.filter((q) => ids.includes(q.id)).every((q) => !q.complete)).toBe(true);
  p.data.waterCredits.credit.status = 'refunded';
  expect(quests.objectives.find((q) => q.id === 'utility-refill')?.complete).toBe(false);
  p.data.waterCredits.credit.status = 'pending';
  c.data.waterReceipts.credit = true;
  p.data.trades.pad.completed = 1;
  p.data.completed.craft_maintenance_kit = 1;
  p.data.recovery.cache.phase = 'claimed';
  p.data.recovery.cache.stock = {};
  expect(quests.objectives.filter((q) => ids.includes(q.id)).every((q) => q.complete)).toBe(true);
});

it('promotes a depleted-source replacement after the core goals and leaves healthy depot operation alone', async () => {
  const b = useBuildingStore(),
    p = useProductionStore(),
    quests = useQuestStore();
  const site = (id: string, blueprintId: string, x: number, z: number) => ({
    id,
    blueprintId,
    position: { x, y: 0, z },
    globalPosition: { x, y: 0, z },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'quest-test',
  });
  b.placedBuildings = [
    site('quarry', 'excavator_01', 100, 100),
    site('rover', 'hauler_01', 90, 90),
    site('pad', 'rover_pad_01', 94, 90),
    site('solar', 'solar_array_01', 80, 80),
  ];
  p.data.groundSpent['regolith-v1:8:8'] = 110;
  p.data.units.rover = { stock: {}, batches: 0, progress: 0, energyWh: 80 };
  quests.completed = quests.objectives.filter((q) => !q.optional).map((q) => q.id);
  expect(quests.next?.id).toBe('replace:regolith-v1:8:8');
  expect(quests.next?.waypoint).toBeDefined();
  const { useMachineStore } = await import('@/stores/machineStore');
  await useMachineStore().toggleMachineEnabled('quarry');
  expect(quests.next?.id).toBe('replace:regolith-v1:8:8');
  b.placedBuildings.push(site('new-quarry', 'excavator_01', 124, 100));
  p.data.groundSpent['regolith-v1:10:8'] = 1;
  (p.data.groundCapacity ??= {})['regolith-v1:10:8'] = 360;
  p.data.units['new-quarry'] = { stock: {}, batches: 0, progress: 0, produced: { regolith: 1 } };
  expect(quests.objectives.find((q) => q.id === 'replace:regolith-v1:8:8')?.complete).toBe(true);
  expect(quests.warnings.some((w) => w.includes('Regolith (paused source):'))).toBe(false);
  await useMachineStore().toggleMachineEnabled('pad');
  expect(quests.next?.id).toBe('service');
  expect(quests.warnings.some((w) => w.includes('Rover battery low'))).toBe(true);
});

it('switches guide targets between Terr-A, drone placement and an existing machine without stacking dialogs', async () => {
  const b = useBuildingStore(),
    q = useQuestStore(),
    m = (await import('@/stores/machineStore')).useMachineStore();
  b.placedBuildings.push({
    id: 'bench',
    blueprintId: 'replicator_01',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'quest-test',
  });
  m.openMachine('terr_a', 'terr_a');
  q.openTarget({
    id: 'new-source',
    title: 'New collector',
    detail: '',
    complete: false,
    blueprintId: 'excavator_01',
  });
  expect(m.isOpen).toBe(false);
  expect(b.isBuildModeActive).toBe(false);
  expect(b.worldBuild?.blueprintId).toBe('excavator_01');
  q.openTarget({
    id: 'process',
    title: 'Inspect processor',
    detail: '',
    complete: false,
    inspectId: 'bench',
  });
  expect(b.isBuildModeActive).toBe(false);
  expect(b.worldBuild).toBeNull();
  expect(m.isOpen).toBe(true);
  expect(m.activeBuildingId).toBe('bench');
});

it('orders shovel and silicon-free wind before deep surveying and advanced auger work', () => {
  const q = useQuestStore();
  expect(q.objectives.filter((row) => !row.optional).map((row) => row.id)).toEqual([
    'starter-shovel', 'gather', 'replicator', 'first-wire', 'refinery', 'power', 'night-power', 'ore-survey', 'field-tools', 'ore-extraction', 'processing', 'ice-access',
    'water', 'storage', 'grid-reserve', 'excavation', 'logistics', 'food', 'housing', 'recreation', 'landing', 'services', 'arrival',
    'biology','lab','mycelium-study','take-mycelium_culture','plant-bed','soil-quality','spore-study',
    'take-dome_spore','plant-dome','canopy','forest-study','forest','pollinators','seeds','splice',
  ]);
  const tool = planCrafting('assemble_field_auger', {}, {}, 'field-bootstrap');
  expect(tool.gather).toEqual({ Iron: 10, Regolith: 8 });
  expect(tool.steps).toEqual([{ recipeId: 'craft_wire', batches: 1 }, { recipeId: 'assemble_field_auger', batches: 1 }]);
  expect(planConstruction('replicator_01', {}, {}, 'field-bootstrap').gather).toEqual({ Regolith: 3 });
  expect(tool.steps.some((s) => ['extract_water', 'refine_iron', 'refine_silicon'].includes(s.recipeId))).toBe(false);
});
