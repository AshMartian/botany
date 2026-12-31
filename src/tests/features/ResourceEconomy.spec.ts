import { freshStorage } from '../persistence/gameStorage';
import 'fake-indexeddb/auto';
import { refineMaterials } from './refineMaterials';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { initialRecipe, manualFeed } from '@/views/gui/replicatorChoice';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  CraftingRegistry,
  createCraftedItem,
  isRefineryRecipe,
} from '@/models/building/CraftingRecipe';
import { planConstruction, planCrafting } from '@/models/machines/Progression';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  recipeInputs,
} from '@/models/machines/Production';
import { emptyBays } from '@/models/machines/FactoryBays';
import { switchAutopilot } from '@/models/machines/FreightOrders';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useQuestStore } from '@/stores/questStore';
import { useProductionStore } from '@/stores/productionStore';

freshStorage();

let serial = 0;
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('economy-' + ++serial);
});
const bench = [{ id: 'b', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } }];
const refinery = [{ ...bench[0], blueprintId: 'refinery_01' }];
const run = (state: ReturnType<typeof newProduction>, seconds = 20, sites = bench) => {
  for (let i = 0; i < seconds; i++) advanceProduction(state, sites, () => 1, {});
};

it('makes wet regolith a 15-unit, one-litre fallback while keeping vein refining water-free', () => {
  for (const id of ['refine_iron', 'refine_silicon'])
    expect(CraftingRegistry.getById(id)?.inputs).toEqual({ Regolith: 15, Water: 1 });
  expect(recipeInputs('refine_iron_ore')).toEqual({ iron_ore: 2 });
  expect(recipeInputs('refine_silica_ore')).toEqual({ silica_ore: 2 });
  expect(CraftingRegistry.getAllRecipes().filter((r) => r.outputItemId === 'water')).toEqual([
    expect.objectContaining({ id: 'melt_water_ice', inputs: { 'Water Ice': 1 } }),
  ]);
  expect(CraftingRegistry.getById('extract_water')?.retired).toMatch(/Water Ice/);
});

it('does not consume dry regolith or make metal while water is missing', () => {
  const state = newProduction();
  state.units.b = { stock: { regolith: 15 }, recipeId: 'refine_iron', batches: 1, progress: 0 };
  run(state, 200, refinery);
  expect(state.units.b.stock).toEqual({ regolith: 15 });
  expect(state.units.b.batches).toBe(1);
  expect(state.units.b.status).toMatch(/ingredients/i);
  state.units.b.stock.water = 1;
  run(state, 19, refinery);
  expect(state.units.b.stock).toEqual({ regolith: 15, water: 1 });
  run(state, 1, refinery);
  expect(state.units.b.stock).toEqual({ regolith: 0, water: 0, iron: 1, silicon:1, aluminium:1 });
});

it('keeps the more efficient ore route usable without any water', () => {
  const state = newProduction();
  state.units.b = { stock: { iron_ore: 2 }, recipeId: 'refine_iron_ore', batches: 1, progress: 0 };
  run(state, 20, refinery);
  expect(state.units.b.stock).toEqual({ iron_ore: 0, iron: 1 });
});

it('blocks retired water and manual refining without spending either ingredient', async () => {
  const inv = useInventoryStore(),
    player = usePlayerStore().selfPlayerId!;
  await inv.initializeInventory(player);
  await inv.addItem(player, createCraftedItem('regolith', 15));
  const b = useBuildingStore();
  expect((await b.craftRecipe('extract_water')).success).toBe(false);
  expect((await b.craftRecipe('refine_iron')).success).toBe(false);
  expect(b.getResourceCount('Regolith')).toBe(15);
  await inv.addItem(player, createCraftedItem('water', 1));
  expect((await b.craftRecipe('refine_iron')).success).toBe(false);
  expect(b.getResourceCount('Regolith')).toBe(15);
  expect(b.getResourceCount('Water')).toBe(1);
  expect(b.getResourceCount('Iron')).toBe(0);
});

it('restores old water orders, inlets, belt cargo and historical counters without making new water', () => {
  const state = newProduction();
  state.completed.extract_water = 7;
  state.units.b = {
    stock: { regolith: 4 },
    recipeId: 'extract_water',
    batches: 2,
    progress: 9,
    upcoming: [{ recipeId: 'extract_water', batches: 1 }],
  };
  const bays = emptyBays();
  bays[0] = {
    kind: 'mill',
    recipeId: 'extract_water',
    batches: 2,
    progress: 9,
    received: { regolith: 4 },
  };
  state.units.factory = {
    stock: { regolith: 4, water: 1 },
    batches: 0,
    progress: 0,
    bays,
    belts: [
      { from: -1, to: 0, item: 'regolith', cargo: { quantity: 1, progress: 1 } },
      { from: 0, to: -1, item: 'water' },
    ],
  };
  const saved = JSON.stringify(state);
  const restored = restoreProduction(JSON.parse(saved));
  expect(JSON.stringify(restored)).toBe(saved);
  run(restored, 100);
  expect(restored.units.b.stock).toEqual({ regolith: 4 });
  expect(restored.units.b.batches).toBe(2);
  expect(restored.units.b.progress).toBe(9);
  expect(restored.units.b.status).toMatch(/retired/);
  expect(restored.completed.extract_water).toBe(7);
  expect(recipeInputs('extract_water')).toEqual({});
  const factory = {
    id: 'factory',
    blueprintId: 'industrial_factory_01',
    factoryLayout: 1 as const,
    position: { x: 20, y: 0, z: 0 },
  };
  for (let i = 0; i < 100; i++) advanceProduction(restored, [factory], () => 1, {});
  const u = restored.units.factory;
  expect(u.stock.water).toBe(1);
  expect(u.bays?.[0]?.progress).toBe(9);
  expect(u.bays?.[0]?.status).toMatch(/retired/i);
  const regolith =
    u.stock.regolith + (u.bays?.[0]?.received?.regolith ?? 0) + (u.belts?.[0].cargo?.quantity ?? 0);
  expect(regolith).toBe(9);
  expect(u.stock.regolith).toBe(4); // no new inlet loading for retired work
  expect(restored.completed.extract_water).toBe(7);
});

it('defaults construction to deposits instead of demanding bulk wet regolith', () => {
  const plan = planConstruction('solar_array_01', {});
  expect(plan.gather).toEqual({ 'Iron Ore': 10, 'Silica Ore': 8 });
  expect(
    plan.steps.some((step) =>
      ['refine_iron', 'refine_silicon', 'extract_water'].includes(step.recipeId)
    )
  ).toBe(false);
});

it('gives the later auger a water-free assembly path and funds the later extractor from ore', () => {
  expect(planConstruction('water_extractor_01', {}).gather).toEqual({
    'Iron Ore': 6,
    Regolith: 2,
  });
  const tool = planCrafting('assemble_field_auger', {}, {}, 'field-bootstrap');
  expect(tool.gather).toEqual({ Iron: 10, Regolith: 8 });
  expect(tool.steps.map((step) => step.recipeId)).toEqual(['craft_wire', 'assemble_field_auger']);
});

it('guides fresh players from field tools to ore, power and finite ice', () => {
  const quests = useQuestStore();
  const core = quests.objectives.filter((q) => !q.optional).map((q) => q.id);
  expect(core.slice(0, 13)).toEqual([
    'starter-shovel',
    'gather',
    'replicator',
    'first-wire',
    'refinery',
    'power',
    'night-power',
    'ore-survey',
    'field-tools',
    'ore-extraction',
    'processing',
    'ice-access',
    'water',
  ]);
  const c = useColonyStore();
  c.data.spent['ice-cell'] = 1;
  expect(quests.objectives.find((q) => q.id === 'ice-access')?.complete).toBe(true);
  useProductionStore().data.completed.refine_iron_ore = 1;
  expect(quests.objectives.find((q) => q.id === 'processing')?.complete).toBe(true);
});

it('physically hauls both wet-process ingredients and never creates an unpaid output', () => {
  let state = newProduction();
  const sites = [
    refinery[0],
    { id: 'bank', blueprintId: 'replicator_01', position: { x: 20, y: 0, z: 0 } },
    { id: 'c', blueprintId: 'excavator_01', position: { x: -20, y: 0, z: 0 } },
    { id: 'truck', blueprintId: 'hauler_01', position: { x: 12, y: 0, z: 8 } },
  ];
  state.units.b = { stock: {}, recipeId: 'refine_iron', batches: 1, progress: 0 };
  state.units.bank = {
    stock: { water_ice: 1 },
    recipeId: 'melt_water_ice',
    batches: 1,
    progress: 0,
  };
  state.units.c = { stock: { regolith: 15 }, batches: 0, progress: 0 };
  state.units.truck = { stock: {}, batches: 0, progress: 0 };
  switchAutopilot(state.units.truck, true);
  const total = (id: string) =>
    Object.values(state.units).reduce(
      (n, u) => n + (u.stock[id] ?? 0) + (u.cargo?.itemId === id ? u.cargo.quantity : 0),
      0
    );
  for (let t = 0; t < 350; t++) {
    if (t === 40) {
      expect(state.units.b.recipeId).toBe('refine_iron');
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
    }
    advanceProduction(
      state,
      sites,
      (site) => (site.id === 'c' ? 0 : 1),
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { obstacles: [], sample: () => 0 } }
    );
    const completed = state.completed.refine_iron ?? 0;
    expect(total('regolith') + 15 * completed).toBe(15);
    expect(total('water') + total('water_ice') + completed).toBe(1);
    expect(total('iron')).toBe(completed);
  }
  expect(state.completed.refine_iron).toBe(1);
  expect(state.units.truck.cargo).toBeUndefined();
  expect(state.hauled).toBeGreaterThanOrEqual(16);
  expect(state.units.truck.motion?.odometer).toBeGreaterThan(0);
});

it('pays for a later auger and ore-funded solar materials without starter water or silicon', async () => {
  const inv = useInventoryStore(),
    player = usePlayerStore().selfPlayerId!,
    b = useBuildingStore();
  await inv.initializeInventory(player);
  b.placedBuildings.push({
    ...bench[0],
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: player,
  });
  // These are the finite loose materials collected before the first mining tool.
  await inv.addItem(player, createCraftedItem('iron', 10));
  await inv.addItem(player, createCraftedItem('regolith', 8));
  expect(b.getResourceCount('Water')).toBe(0);
  expect(b.getResourceCount('Silicon')).toBe(0);
  expect((await b.craftRecipe('craft_wire')).success).toBe(true);
  expect((await b.craftRecipe('assemble_field_auger')).success).toBe(false);
  await useColonyStore().earn(22);
  expect((await b.craftRecipe('assemble_field_auger')).success).toBe(true);
  expect(b.getResourceCount('Iron')).toBe(0);
  expect(b.getResourceCount('Regolith')).toBe(0);
  expect(b.getResourceCount('Wire')).toBe(0);
  expect(inv.items.find((i) => i.id === 'auger')?.quantity).toBe(1);
  // Recoveries from surveyed veins are then inputs to the real payment path.
  await inv.addItem(player, createCraftedItem('iron_ore', 10));
  await inv.addItem(player, createCraftedItem('silica_ore', 8));
  const plan = planConstruction('solar_array_01', { 'Iron Ore': 10, 'Silica Ore': 8 });
  expect(plan.gather).toEqual({});
  b.placedBuildings.push({
    ...b.placedBuildings[0],
    id: 'refinery',
    blueprintId: 'refinery_01',
    position: { x: 6, y: 0, z: 0 },
  });
  for (const step of plan.steps) {
    if (isRefineryRecipe(step.recipeId))
      await refineMaterials('refinery', step.recipeId, step.batches);
    else expect((await b.craftRecipe(step.recipeId, step.batches)).success).toBe(true);
  }
  expect(b.canAffordCost(BuildRegistry.getById('solar_array_01')!.resourceCost)).toBe(true);
  expect(b.getResourceCount('Water')).toBe(0);
  expect(b.getResourceCount('Regolith')).toBe(0);
});

it('keeps legacy and retired jobs out of new Replicator drafts', () => {
  expect(isRefineryRecipe(initialRecipe(bench[0]))).toBe(false);
  expect(
    initialRecipe(bench[0], {
      stock: { regolith: 15, water: 1 },
      recipeId: 'refine_iron',
      batches: 1,
      progress: 9,
    })
  ).not.toBe('refine_iron');
  const retired = { stock: { regolith: 4 }, recipeId: 'extract_water', batches: 1, progress: 9 };
  expect(initialRecipe(bench[0], retired)).not.toBe('extract_water');
  expect(manualFeed('extract_water', retired)).toEqual({ id: 'regolith', quantity: 0 });
});

it('rejects new retired orders but lets players stop a retained order without spending stock', async () => {
  const p = useProductionStore(),
    b = useBuildingStore();
  const placed = (id: string, blueprintId: string) => ({
    id,
    blueprintId,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: usePlayerStore().selfPlayerId!,
  });
  b.placedBuildings = [
    placed('b', 'replicator_01'),
    { ...placed('f', 'industrial_factory_01'), factoryLayout: 1 },
  ];
  p.data = newProduction();
  p.ready = true;
  p.data.units.b = { stock: { regolith: 4 }, recipeId: 'extract_water', batches: 1, progress: 9 };
  const bays = emptyBays();
  bays[0] = { kind: 'mill', batches: 0, progress: 0 };
  p.data.units.f = { stock: { regolith: 4 }, batches: 0, progress: 0, bays };
  const initial = JSON.parse(JSON.stringify(p.data));
  expect(
    await p.transact((draft) => {
      Object.assign(draft.production, initial);
      return 'Retained save loaded.';
    })
  ).toBe(true);
  expect(await p.configureProcessor('b', 'extract_water', 1)).toBe(false);
  expect(p.message).toMatch(/retired/i);
  expect(await p.orderBay('f', 0, 'extract_water', 1)).toBe(false);
  expect(p.message).toMatch(/retired/i);
  expect(await p.configureProcessor('b', 'extract_water', 0)).toBe(true);
  expect(p.data.units.b.stock).toEqual({ regolith: 4 });
  expect(p.data.units.b.batches).toBe(0);
});

it('keeps the mechanical tool route visible when an early Terr-C has no power', () => {
  const b = useBuildingStore();
  b.placedBuildings.push({
    id: 'c',
    blueprintId: 'excavator_01',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'bootstrap',
  });
  expect(useQuestStore().objectives.find((q) => q.id === 'field-tools')?.complete).toBe(false);
});
