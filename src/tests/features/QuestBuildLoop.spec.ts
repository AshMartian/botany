import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { computed } from 'vue';
import { useQuestStore } from '@/stores/questStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { productionItem, unitFor } from '@/models/machines/Production';
import { activeIds } from '@/models/QuestProgress';
import { useQuestPlan } from '@/views/gui/questPlan';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

function build(blueprintId: string, id = blueprintId) {
  useBuildingStore().placedBuildings.push({
    id,
    blueprintId,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'beginner',
  });
}

it('guides a funded starter through wire, silicon-free wind parts and a scanner without duplicate batches', async () => {
  const b = useBuildingStore(),
    q = useQuestStore(),
    inventory = useInventoryStore();
  usePlayerStore().setPlayerId('beginner');
  await inventory.initializeInventory('beginner');
  await useProductionStore().load();
  const add = (id: string, n: number) => inventory.addItem('beginner', productionItem(id, n));
  const { plan } = useQuestPlan(computed(() => q.next));
  async function craft(id: string, n: number) {
    expect(plan.value?.ready?.recipe.id).toBe(id);
    expect(plan.value?.ready?.batches).toBe(n);
    expect((await b.craftRecipe(id, n)).success).toBe(true);
    await q.remember();
  }
  build('replicator_01');
  expect(activeIds(q.objectives, q.next)).toEqual(['first-wire']);
  expect(plan.value?.gather).toEqual({ Iron: 2 });
  await add('iron', 2);
  await craft('craft_wire', 1);
  expect(q.next?.id).toBe('refinery');
  expect(plan.value?.gather).toEqual({ Regolith: 5 });
  build('refinery_01');
  expect(q.next?.id).toBe('power');
  await add('iron', 6);
  await add('aluminium', 4);
  await add('regolith', 4);
  expect(plan.value?.gather).toEqual({});
  await craft('craft_rotor_blade', 2);
  await craft('craft_alternator', 1);
  await craft('craft_wire', 1);
  expect(plan.value?.steps).toEqual([]);
  expect(b.getResourceCount('Alternator')).toBe(1);
  expect(b.getResourceCount('Rotor Blade')).toBe(4);
  expect(b.getResourceCount('Wire')).toBe(4);
  expect(b.getResourceCount('Silicon')).toBe(0);
  // The separate paid wind test covers construction; keep following the guide here.
  q.completed.push('power');
  expect(q.next?.blueprintId).toBe('power_pylon_01');
  q.completed.push('night-power');
  await add('iron', 2);
  await add('regolith', 2);
  await craft('craft_scanner', 1);
  expect(q.next?.cue).toBe('scanner');
  expect(b.getResourceCount('Wire')).toBe(3);
});

it('waits for stored water, storage, a finished order and generation before recommending Terr-C', async () => {
  const q = useQuestStore(),
    c = useColonyStore(),
    p = useProductionStore();
  q.completed = ['gather', 'replicator', 'field-tools', 'ore-survey', 'ore-extraction'];
  build('replicator_01');
  build('solar_array_01');
  build('refinery_01');
  expect(q.next?.id).toBe('processing');
  p.data.completed.refine_iron_ore = 1;
  expect(q.next?.id).toBe('ice-access');
  build('water_extractor_01');
  expect(q.next?.blueprintId).toBe('water_tank_01');
  build('water_tank_01', 'tank');
  c.data.stored.tank = 1.9;
  expect(q.next?.id).toBe('water');
  c.data.stored.tank = 2;
  await q.remember();
  expect(q.next?.id).toBe('storage');
  build('storage_depot_01', 'depot');
  unitFor(p.data, 'depot').stock.iron_ore = 4;
  expect(q.next?.id).toBe('grid-reserve');
  build('solar_array_01', 'second');
  expect(q.next?.id).toBe('excavation');
  build('excavator_01', 'digger');
  unitFor(p.data, 'digger').stock.iron_ore = 1;
  expect(q.next?.id).toBe('excavation');
  unitFor(p.data, 'digger').produced = { iron_ore: 1 };
  expect(q.next?.id).toBe('logistics');
});

it('offers tank bottling for a garden without spending drinking reserves', () => {
  const c = useColonyStore(),
    q = useQuestStore();
  build('water_tank_01', 'tank');
  c.data.settlers = 1;
  c.data.stored.tank = 2.9;
  const { plan } = useQuestPlan(computed(() => q.objectives.find((s) => s.id === 'food')));
  expect(plan.value?.tank).toBeUndefined();
  c.data.stored.tank = 3;
  expect(plan.value?.task).toBe('Bottle 1 L of water');
  expect(plan.value?.gather['Water Ice']).toBeUndefined();
  expect(c.data.stored.tank).toBe(3);
});

it('skips gathered stock at 300 m, then reopens just the unpaid portion without another reward', async () => {
  const m = useMaterialStore(),
    q = useQuestStore(),
    p = useProductionStore(),
    b = useBuildingStore();
  vi.spyOn(m, 'center').mockReturnValue({ x: 0, y: 0, z: 0 });
  vi.spyOn(m, 'spatialOrigin').mockReturnValue({ x: 0, z: 0 });
  usePlayerStore().setPlayerId('supply');
  const inventory = useInventoryStore();
  await inventory.initializeInventory('supply');
  await inventory.addItem('supply', productionItem('iron', 5));
  await inventory.addItem('supply', productionItem('shovel'));
  build('storage_depot_01', 'near');
  build('storage_depot_01', 'far');
  b.placedBuildings[0].position.x = 300;
  b.placedBuildings[1].position.x = 301;
  unitFor(p.data, 'far').stock = { iron: 100, regolith: 20 };
  unitFor(p.data, 'near').stock = { iron: 7, regolith: 20, wire: 6, power_core: 2 };
  expect(q.next?.id).toBe('replicator');
  await q.remember();
  const history = [...q.completed];
  const { plan } = useQuestPlan(
    computed(() => ({
      id: 'tower',
      title: 'Build a tower',
      detail: '',
      complete: false,
      blueprintId: 'residential_tower_01',
    }))
  );
  expect(plan.value?.collections).toEqual([]);
  expect(plan.value?.steps).toEqual([]);
  const depot = p.data.units.near;
  depot.stock.regolith = 17;
  expect(plan.value?.collections).toMatchObject([
    { name: 'Regolith', pack: 0, storage: 17, have: 17, total: 20, missing: 3 },
  ]);
  depot.stock.iron = 6;
  expect(plan.value?.gather).toEqual({ 'Iron Ore': 2, Regolith: 3 });
  depot.stock.iron = 7;
  depot.stock.regolith = 20;
  expect(plan.value?.collections).toEqual([]);
  m.useStorage = false;
  expect(plan.value?.gather.Regolith).toBe(20);
  m.useStorage = true;
  useColonyStore().data.disabled.near = true;
  expect(plan.value?.gather.Regolith).toBe(20);
  useColonyStore().data.disabled.near = false;
  expect(plan.value?.collections).toEqual([]);
  await q.remember();
  expect(q.completed).toEqual(history);
});

it('can derive every main and optional lesson from an empty pack without negative errands', () => {
  for (const row of useQuestStore().objectives) {
    const { plan } = useQuestPlan(computed(() => row));
    if (!row.blueprintId && !row.recipeId) continue;
    expect(plan.value, row.id).toBeDefined();
    for (const raw of plan.value?.collections ?? []) {
      expect(raw.missing, row.id).toBeGreaterThan(0);
      expect(raw.hint, row.id + ' / ' + raw.name).toBeTruthy();
    }
  }
});

it('uses stored starter samples for planting without asking for a second trip to the lab', () => {
  const q = useQuestStore();
  build('storage_depot_01', 'depot');
  const stock = unitFor(useProductionStore().data, 'depot');
  stock.stock = { mycelium_culture: 1, dome_spore: 1 };
  const samples = () =>
    q.objectives.filter((row) => row.id.startsWith('take-')).map((row) => row.complete);
  expect(samples()).toEqual([true, true]);
  useMaterialStore().useStorage = false;
  expect(samples()).toEqual([false, false]);
});

it('distinguishes stored ore, manual loading, a saved cycle and a different order', () => {
  const p = useProductionStore().data,
    q = useQuestStore();
  const goal = () => q.objectives.find((row) => row.id === 'processing');
  build('replicator_01', 'fabrication');
  expect(goal()?.inspectId).toBeUndefined();
  build('refinery_01', 'first');
  build('refinery_01', 'second');
  build('storage_depot_01', 'storage');
  unitFor(p, 'storage').stock.silica_ore = 2;
  expect(goal()?.detail).toContain('Take 2 Silica Ore from Storage');
  unitFor(p, 'first');
  unitFor(p, 'second');
  const { first, second } = p.units;
  first.recipeId = 'recover_aluminium';
  first.batches = 8;
  second.stock.silica_ore = 2;
  expect(goal()).toMatchObject({
    inspectId: 'second',
    orderRecipe: 'refine_silica_ore',
    complete: false,
  });
  expect(goal()?.detail).toContain('Inputs ready');
  Object.assign(second, { recipeId: 'refine_silica_ore', batches: 1, progress: 7.4 });
  expect(goal()?.progress).toEqual([7, 20, 'powered seconds']);
  second.queueSlot = -1;
  expect(goal()?.section).toBe('queue');
  useColonyStore().data.disabled.second = true;
  expect(goal()).toMatchObject({ inspectId: 'first', section: 'queue' });
  useColonyStore().data.disabled.first = true;
  expect(goal()?.cue).toBe('enable');
  expect(first.batches).toBe(8);
  expect(second.batches).toBe(1);
});

it('respects ore-only auto settings and suggests collecting buffered output before mining again', () => {
  build('refinery_01', 'smelter');
  const unit = unitFor(useProductionStore().data, 'smelter');
  const q = useQuestStore();
  const order = () => q.objectives.find((row) => row.id === 'processing');
  unit.stock = { regolith: 15, water: 1 };
  unit.refinery = { auto: true, allowRegolith: false, goal: 'iron' };
  expect(order()?.orderRecipe).toBe('refine_iron_ore');
  unit.refinery.allowRegolith = true;
  expect(order()?.orderRecipe).toBe('refine_iron');
  unit.stock = { iron: 3 };
  const { plan } = useQuestPlan(
    computed(() => q.objectives.find((row) => row.id === 'ice-access'))
  );
  expect(plan.value?.task).toBe('Take 3 Iron from Refinery');
  expect(plan.value?.gather['Iron Ore']).toBeUndefined();
  expect(useMaterialStore().count('Iron')).toBe(0);
});
