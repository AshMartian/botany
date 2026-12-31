import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import {
  CraftingRegistry,
  recipeOutputs,
  createCraftedItem,
} from '@/models/building/CraftingRecipe';
import { emptyBays, beltError, recipeFitsBelts } from '@/models/machines/FactoryBays';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  usedCapacity,
  type ProductionSite,
} from '@/models/machines/Production';
import type { SiteLine } from '@/models/building/SitePlan';
import { freightDispatch } from '@/models/machines/FreightDispatch';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';

function required<T>(value: T | undefined | null): T {
  if (value == null) throw Error('Missing recipe or machine data');
  return value;
}
beforeEach(() => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('coproduct-audit');
});
const recipeId = 'electrolyze_iron_oxide';
const factory: ProductionSite = {
  id: 'f',
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1,
  position: { x: 0, y: 0, z: 0 },
};
const sites = [
  factory,
  ...['s1', 's2', 's3'].map((id) => ({
    id,
    blueprintId: 'solar_array_01',
    position: { x: 0, y: 0, z: 0 },
  })),
];
function line(
  id: string,
  from: string,
  to: string,
  kind: SiteLine['kind'] = 'wire',
  item = 'iron'
): SiteLine {
  return {
    id,
    from,
    to,
    kind,
    item,
    bends: [],
    sections: 1,
    reserve: 0,
    fast: false,
    paused: false,
    progress: 0,
  };
}
function setup(id = recipeId) {
  const state = newProduction();
  const bays = emptyBays();
  bays[0] = { kind: 'mill', recipeId: id, batches: 1, progress: 0 };
  state.units.f = {
    stock: { [id === recipeId ? 'iron_ore' : 'silica_ore']: 2 },
    bays,
    batches: 0,
    progress: 0,
  };
  state.lines = sites.slice(1).map((s) => line(s.id, s.id, 'f'));
  return state;
}
function tick(
  state: ReturnType<typeof newProduction>,
  seconds: number,
  active: ProductionSite[] = sites
) {
  for (let t = 0; t < seconds; t++) {
    const energy = dispatchFactoryEnergy(state, active, {});
    advanceProduction(
      state,
      active,
      () => 1,
      {},
      undefined,
      undefined,
      1,
      energy.gridEfficiency,
      energy
    );
  }
}

it.each([recipeId, 'electrolyze_silica_oxide'])(
  'settles all products of %s once after real 24 kW factory work',
  (id) => {
    const state = setup(id),
      u = state.units.f;
    tick(state, 19);
    expect(state.completed[id]).toBeUndefined();
    expect(usedCapacity(u)).toBe(2);
    expect(u.meter?.drawKw).toBe(24);
    expect(u.meter?.usedKwh).toBeCloseTo((19 * 24) / 3600);
    tick(state, 1);
    for (const [item, quantity] of Object.entries(
      recipeOutputs(required(CraftingRegistry.getById(id)))
    ))
      expect(u.stock[item]).toBe(quantity);
    expect(usedCapacity(u)).toBe(3);
    expect(state.completed[id]).toBe(1);
    expect(createCraftedItem('slag').name).toBe('Slag');
  }
);

it('routes primary and configured oxygen output separately, preserving slag in shared stock', () => {
  const state = setup(),
    u = state.units.f;
  u.belts = [
    { from: 0, to: -1, item: 'iron' },
    { from: 0, to: -1, item: 'oxygen' },
  ];
  expect(recipeFitsBelts(required(CraftingRegistry.getById(recipeId)), 0, u.belts)).toBe(true);
  expect(beltError(required(u.bays), u.belts.slice(0, 1), 0, -1, 'oxygen')).toBe('');
  tick(state, 20);
  expect(u.belts.map((b) => b.cargo)).toEqual([
    { quantity: 1, progress: 0 },
    { quantity: 1, progress: 0 },
  ]);
  expect(u.stock).toEqual({ iron_ore: 0, slag: 1 });
  expect(usedCapacity(u)).toBe(3);
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  tick(restored, 80);
  expect(restored.units.f.stock).toEqual({ iron_ore: 0, slag: 1, iron: 1, oxygen: 1 });
  expect(restored.completed[recipeId]).toBe(1);
});

it('exports shared oxygen through real gas pipes while metal travels on its configured internal belt', () => {
  const state = setup(),
    u = state.units.f;
  u.belts = [{ from: 0, to: -1, item: 'iron' }];
  const store = { id: 'storage', blueprintId: 'storage_depot_01', position: { x: 4, y: 0, z: 0 } };
  required(state.lines).push(line('gas', 'f', 'storage', 'pipe', 'oxygen'));
  tick(state, 20, [...sites, store]);
  expect(u.stock.oxygen).toBe(1);
  tick(state, 80, [...sites, store]);
  expect(state.units.storage.stock.oxygen).toBe(1);
  expect(u.stock.oxygen).toBe(0);
  expect(u.stock.slag).toBe(1);
  expect(state.completed[recipeId]).toBe(1);
});

it('blocks every product when the complete batch cannot fit, then resumes without duplicate settlement after reload', () => {
  let state = setup();
  state.units.f.stock.regolith = 190;
  tick(state, 30);
  expect(state.units.f.stock).toEqual({ iron_ore: 2, regolith: 190 });
  expect(state.units.f.bays?.[0]?.progress).toBe(0);
  expect(state.units.f.bays?.[0]?.status).toMatch(/full/);
  expect(state.completed[recipeId]).toBeUndefined();
  state.units.f.stock.regolith--;
  tick(state, 19);
  state = restoreProduction(JSON.parse(JSON.stringify(state)));
  tick(state, 1);
  expect(usedCapacity(state.units.f)).toBe(192);
  tick(state, 100);
  expect(state.units.f.stock).toEqual({ iron_ore: 0, regolith: 189, iron: 1, oxygen: 1, slag: 1 });
  expect(state.completed[recipeId]).toBe(1);
});

it('blocks the whole batch if a coproduct belt cannot accept its output', () => {
  const state = setup(),
    u = state.units.f;
  u.belts = [{ from: 0, to: -1, item: 'oxygen', off: true, cargo: { quantity: 1, progress: 0 } }];
  tick(state, 40);
  expect(u.stock).toEqual({ iron_ore: 2 });
  expect(state.completed[recipeId]).toBeUndefined();
  expect(u.bays?.[0]?.status).toBe('Waiting for output belt');
});

it('cannot run powered-only orders without allocated factory power or through a Replicator/manual crafting', async () => {
  const state = setup();
  for (let t = 0; t < 40; t++) advanceProduction(state, [factory], () => 1, {});
  expect(state.units.f.stock).toEqual({ iron_ore: 2 });
  expect(state.completed[recipeId]).toBeUndefined();
  const build = useBuildingStore();
  expect(build.canCraftRecipe(recipeId).ok).toBe(false);
  expect(build.availableRecipes.some((r) => r.id === recipeId)).toBe(false);
  build.placedBuildings = [
    {
      id: 'b',
      blueprintId: 'replicator_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'coproduct-audit',
    },
  ];
  const p = useProductionStore();
  p.data = newProduction();
  p.ready = true;
  expect(await p.configureProcessor('b', recipeId, 1)).toBe(false);
  const saved = newProduction();
  saved.units.b = { stock: { iron_ore: 2 }, recipeId, batches: 1, progress: 19 };
  for (let t = 0; t < 40; t++) advanceProduction(saved, build.placedBuildings, () => 1, {});
  expect(saved.units.b.stock).toEqual({ iron_ore: 2 });
  expect(saved.units.b.progress).toBe(19);
});

it('separates mixed wet recovery from single-metal ore smelting', () => {
  for (const id of ['refine_iron', 'refine_iron_ore', 'refine_silicon', 'refine_silica_ore']) {
    const recipe = required(CraftingRegistry.getById(id));
    expect(recipeOutputs(recipe)).toEqual(recipe.inputs.Regolith
      ? {iron:1, silicon:1, aluminium:1}
      : { [recipe.outputItemId]: 1 });
    expect(recipe.poweredOnly).toBeUndefined();
  }
});

it('hauls stored coproducts as real producer output and keeps joint output headroom for incoming ore', () => {
  const state = setup();
  const truck = { id: 'truck', blueprintId: 'hauler_01', position: { x: -3, y: 0, z: 0 } };
  const bench = { id: 'bench', blueprintId: 'replicator_01', position: { x: 8, y: 0, z: 0 } };
  state.units.f.stock = { slag: 3 };
  required(required(state.units.f.bays)[0]).batches = 0;
  state.units.bench = {
    stock: { water: 1 },
    recipeId: 'mix_slag_concrete',
    batches: 1,
    progress: 0,
  };
  expect(freightDispatch(state, [...sites, truck, bench], truck).job).toMatchObject({
    sourceId: 'f',
    destinationId: 'bench',
    itemId: 'slag',
    quantity: 3,
  });
  const drill = { id: 'drill', blueprintId: 'excavator_01', position: { x: 8, y: 0, z: 0 } };
  delete state.units.bench;
  state.units.drill = { stock: { iron_ore: 4 }, batches: 0, progress: 0 };
  state.units.f.stock = { regolith: 190, iron_ore: 1 };
  required(required(state.units.f.bays)[0]).batches = 1;
  const result = freightDispatch(state, [...sites, truck, drill], truck);
  expect(result.job).toBeUndefined();
  expect(result.status).toMatch(/space/);
});

it('reuses slag with real water to make concrete without changing the existing concrete recipe', () => {
  const state = newProduction();
  state.units.b = {
    stock: { slag: 3, water: 1 },
    recipeId: 'mix_slag_concrete',
    batches: 1,
    progress: 0,
  };
  const b = { id: 'b', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } };
  for (let i = 0; i < 20; i++) advanceProduction(state, [b], () => 1, {});
  expect(state.units.b.stock).toEqual({ slag: 0, water: 0, concrete: 4 });
  expect(CraftingRegistry.getById('mix_concrete')?.inputs).toEqual({ Regolith: 3, Water: 1 });
});
