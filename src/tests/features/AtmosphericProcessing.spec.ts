import { registerSavedGeology } from '@/models/terrain/GeologyRegistration';
import { expect, it } from 'vitest';
import { ATMOSPHERIC_PROCESSES, atmosphericProcess } from '@/models/machines/AtmosphericProcessing';
import {
  advanceProduction,
  bufferCapacity,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';
import type { SiteLine } from '@/models/building/SitePlan';
import { newExcavation } from '@/models/terrain/ExcavationState';
import {
  bankOre,
  candidatesNear,
  claimOre,
  discoverOre,
  newOreState,
} from '@/models/terrain/UndergroundOre';

type PlantId = 'moxie_01' | 'sabatier_01';
function setup(blueprintId: PlantId, stock: Record<string, number> = {}) {
  const state = newProduction();
  const site: ProductionSite = { id: 'plant', blueprintId, position: { x: 0, y: 0, z: 0 } };
  const unit = unitFor(state, site.id);
  unit.stock = { ...stock };
  return { state, site, unit };
}
function run(state: ProductionState, site: ProductionSite, ticks: number, fraction = 1) {
  for (let i = 0; i < ticks; i++) advanceProduction(state, [site], () => fraction, {});
}
const stock = (state: ProductionState, id: string) => state.units.plant.stock[id] ?? 0;
const reload = (state: ProductionState) => restoreProduction(JSON.parse(JSON.stringify(state)));

it('resolves only the two atmospheric plants and gives each a real 32-unit buffer', () => {
  for (const id of ['moxie_01', 'sabatier_01'] as const) {
    expect(atmosphericProcess(id)).toBe(ATMOSPHERIC_PROCESSES[id]);
    expect(bufferCapacity(id)).toBe(32);
  }
  expect(atmosphericProcess('replicator_01')).toBeFalsy();
});

it('runs MOXIE from atmospheric CO2 without consuming or producing water', () => {
  const { state, site, unit } = setup('moxie_01', { water: 7 });
  run(state, site, 59);
  expect(unit.progress).toBeCloseTo(59);
  expect(unit.stock).toEqual({ water: 7 });
  expect(unit.atmosphere?.cycles ?? 0).toBe(0);
  run(state, site, 1);
  expect(unit.stock).toEqual({ water: 7, oxygen: 1 });
  expect(unit.batches).toBe(0);
  expect(unit.progress).toBeCloseTo(0);
  expect(unit.atmosphere).toMatchObject({
    version: 1,
    cycles: 1,
    co2Captured: 2,
    coVented: 2,
    waterConsumed: 0,
    waterRecycled: 0,
  });
  expect(unit.atmosphere?.workKwh).toBeCloseTo(8 / 60);
});

it('commits both Sabatier products and the two-unit net water draw together', () => {
  const { state, site, unit } = setup('sabatier_01', { water: 4 });
  run(state, site, 59);
  expect(unit.stock).toEqual({ water: 4 });
  expect(unit.atmosphere?.waterConsumed ?? 0).toBe(0);
  run(state, site, 1);
  expect(stock(state, 'water')).toBe(2);
  expect(stock(state, 'methane')).toBe(1);
  expect(stock(state, 'oxygen')).toBe(2);
  expect(unit.batches).toBe(0);
  expect(unit.atmosphere).toMatchObject({
    version: 1,
    cycles: 1,
    co2Captured: 1,
    coVented: 0,
    waterConsumed: 2,
    waterRecycled: 2,
  });
  expect(unit.atmosphere?.workKwh).toBeCloseTo(18 / 60);
  run(state, site, 60);
  expect(stock(state, 'water')).toBe(0);
  expect(stock(state, 'methane')).toBe(2);
  expect(stock(state, 'oxygen')).toBe(4);
  expect(unit.atmosphere?.waterConsumed).toBe(4);
  expect(unit.atmosphere?.waterRecycled).toBe(4); // internal recovery never grants inventory water
  run(state, site, 120);
  expect(unit.atmosphere?.cycles).toBe(2);
  expect(stock(state, 'water')).toBe(0);
});

it.each(['moxie_01', 'sabatier_01'] as const)(
  'keeps %s work paused without power and completes only after 60 powered seconds',
  (id) => {
    const { state, site, unit } = setup(id, { water: 2 });
    run(state, site, 80, 0);
    expect(unit.progress).toBe(0);
    expect(unit.atmosphere?.cycles ?? 0).toBe(0);
    expect(unit.stock).toEqual({ water: 2 });
    run(state, site, 60, 0.5);
    expect(unit.progress).toBeCloseTo(30);
    const beforePause = JSON.stringify(unit.atmosphere);
    run(state, site, 50, 0);
    expect(unit.progress).toBeCloseTo(30);
    expect(JSON.stringify(unit.atmosphere)).toBe(beforePause);
    run(state, site, 59, 0.5);
    expect(unit.atmosphere?.cycles ?? 0).toBe(0);
    run(state, site, 1, 0.5);
    expect(unit.atmosphere?.cycles).toBe(1);
    expect(unit.atmosphere?.workKwh).toBeCloseTo((id === 'moxie_01' ? 8 : 18) / 60);
  }
);

it('applies the normal machine-condition fraction to atmospheric work', () => {
  const { state, site, unit } = setup('moxie_01');
  unit.condition = 0;
  run(state, site, 79);
  expect(unit.atmosphere?.cycles ?? 0).toBe(0);
  expect(unit.progress).toBeCloseTo(79 * 0.75);
  run(state, site, 1);
  expect(unit.atmosphere?.cycles).toBe(1);
  expect(stock(state, 'oxygen')).toBe(1);
});

it('requires Sabatier net water throughout the work without discarding paid partial progress', () => {
  const { state, site, unit } = setup('sabatier_01', { water: 1 });
  run(state, site, 100);
  expect(unit.progress).toBe(0);
  expect(unit.stock).toEqual({ water: 1 });
  expect(unit.atmosphere?.workKwh ?? 0).toBe(0);
  unit.stock.water = 2;
  run(state, site, 30);
  expect(unit.progress).toBeCloseTo(30);
  const paidWork = unit.atmosphere?.workKwh;
  unit.stock.water = 1; // ordinary stock removal before the cycle commits
  run(state, site, 100);
  expect(unit.progress).toBeCloseTo(30);
  expect(unit.atmosphere?.workKwh).toBe(paidWork);
  expect(stock(state, 'methane')).toBe(0);
  expect(stock(state, 'oxygen')).toBe(0);
  unit.stock.water = 2;
  run(state, site, 30);
  expect(stock(state, 'water')).toBe(0);
  expect(stock(state, 'methane')).toBe(1);
  expect(stock(state, 'oxygen')).toBe(2);
  expect(unit.atmosphere?.waterConsumed).toBe(2);
});

it('holds MOXIE before work while its output buffer is full', () => {
  const { state, site, unit } = setup('moxie_01', { iron: 32 });
  run(state, site, 120);
  expect(unit.stock).toEqual({ iron: 32 });
  expect(unit.progress).toBe(0);
  expect(unit.atmosphere?.workKwh ?? 0).toBe(0);
  unit.stock.iron = 31;
  run(state, site, 60);
  expect(unit.stock).toEqual({ iron: 31, oxygen: 1 });
  run(state, site, 60);
  expect(unit.atmosphere?.cycles).toBe(1);
});

it('reserves room for both Sabatier coproducts using post-consumption capacity', () => {
  const { state, site, unit } = setup('sabatier_01', { iron: 30, water: 2 });
  run(state, site, 120);
  expect(unit.stock).toEqual({ iron: 30, water: 2 });
  expect(unit.progress).toBe(0);
  expect(unit.atmosphere?.waterConsumed ?? 0).toBe(0);
  unit.stock.iron = 29; // 31 before consumption, exactly 32 after both outputs
  run(state, site, 59);
  expect(unit.stock).toEqual({ iron: 29, water: 2 });
  run(state, site, 1);
  expect(stock(state, 'water')).toBe(0);
  expect(stock(state, 'methane')).toBe(1);
  expect(stock(state, 'oxygen')).toBe(2);
  expect(Object.values(unit.stock).reduce((sum, n) => sum + n, 0)).toBe(32);
});

it('retains partial atmospheric work when output space disappears before commitment', () => {
  const { state, site, unit } = setup('sabatier_01', { water: 2 });
  run(state, site, 30);
  unit.stock.iron = 30;
  run(state, site, 60);
  expect(unit.progress).toBeCloseTo(30);
  expect(unit.stock).toEqual({ water: 2, iron: 30 });
  unit.stock.iron = 29;
  run(state, site, 30);
  expect(unit.atmosphere?.cycles).toBe(1);
  expect(stock(state, 'water')).toBe(0);
});

it.each(['moxie_01', 'sabatier_01'] as const)(
  'restores %s mid-cycle without catch-up, an extra water debit or an extra cycle',
  (id) => {
    const { state, site } = setup(id, { water: 2 });
    run(state, site, 35);
    const saved = JSON.stringify(state);
    const restored = reload(state);
    expect(JSON.stringify(restored)).toBe(saved);
    run(restored, site, 24);
    expect(restored.units.plant.atmosphere?.cycles ?? 0).toBe(0);
    expect(stock(restored, 'water')).toBe(2);
    run(restored, site, 1);
    expect(restored.units.plant.atmosphere?.cycles).toBe(1);
    expect(stock(restored, 'water')).toBe(id === 'sabatier_01' ? 0 : 2);
    const completed = JSON.stringify(restored);
    expect(JSON.stringify(reload(restored))).toBe(completed);
  }
);

it('leaves legacy unknown atmospheric histories absent and records only newly performed cycles', () => {
  const { state, site } = setup('moxie_01', { oxygen: 7 });
  const saved = JSON.stringify(state);
  const restored = reload(state);
  expect(JSON.stringify(restored)).toBe(saved);
  expect(restored.units.plant.atmosphere).toBeUndefined();
  run(restored, site, 60);
  expect(stock(restored, 'oxygen')).toBe(8);
  expect(restored.units.plant.atmosphere?.cycles).toBe(1);
});

it('preserves old ore, excavation, quarry and polar depletion histories through work and reload', () => {
  const { state, site } = setup('sabatier_01', { water: 2 });
  const deposit = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0)[0];
  expect(deposit).toBeDefined();
  state.ore = discoverOre(newOreState(), [deposit]);
  bankOre(state.ore, deposit.id, 4);
  expect(claimOre(state.ore, deposit.id, 2)).toBe(2);
  state.excavation = { ...newExcavation(), removedVolume: 8 };
  state.groundSpent = { '12,7': 37 };
  state.groundCapacity = { '12,7': 360 };
  state.completed = { extract_water: 3, refine_iron_ore: 7 };
  const polar = { 'historic-ice-cell': 19 };
  // Migration adds registration metadata, never changes the finite ledgers.
  registerSavedGeology(state);
  const history = JSON.stringify({
    ore: state.ore,
    excavation: state.excavation,
    spent: state.groundSpent,
    capacity: state.groundCapacity,
    completed: state.completed,
    polar,
  });
  for (let i = 0; i < 60; i++) advanceProduction(state, [site], () => 1, polar);
  const restored = reload(state);
  expect(
    JSON.stringify({
      ore: restored.ore,
      excavation: restored.excavation,
      spent: restored.groundSpent,
      capacity: restored.groundCapacity,
      completed: restored.completed,
      polar,
    })
  ).toBe(history);
});

const validLedger = () => ({
  version: 1,
  cycles: 1,
  co2Captured: 1,
  coVented: 0,
  waterConsumed: 2,
  waterRecycled: 2,
  workKwh: 0.3,
});
it.each([
  ['version', 2],
  ['cycles', -1],
  ['cycles', 0.5],
  ['cycles', Infinity],
  ['co2Captured', -1],
  ['co2Captured', 0.5],
  ['coVented', NaN],
  ['waterConsumed', -2],
  ['waterConsumed', 0.5],
  ['waterRecycled', -1],
  ['workKwh', -1],
  ['workKwh', Infinity],
  ['workKwh', '0.3'],
])('refuses malformed atmospheric ledger %s=%s without replacing stock', (field, value) => {
  const { state } = setup('sabatier_01', { methane: 1, oxygen: 2 });
  const saved = {
    ...state,
    units: {
      plant: {
        ...state.units.plant,
        atmosphere: {
          ...validLedger(),
          [field]: value,
        },
      },
    },
  };
  const before = structuredClone(saved);
  expect(() => restoreProduction(saved)).toThrow();
  expect(saved).toEqual(before);
});

it.each([null, [], {}, { ...validLedger(), waterRecycled: undefined }])(
  'refuses incomplete or non-record atmospheric ledgers',
  (atmosphere) => {
    const { state } = setup('sabatier_01', { water: 2 });
    const saved = { ...state, units: { plant: { ...state.units.plant, atmosphere } } };
    expect(() => restoreProduction(saved)).toThrow();
    expect(saved.units.plant.stock).toEqual({ water: 2 });
  }
);

it.each(['moxie_01', 'sabatier_01'] as const)(
  'exports actual %s gas products to factory buffers through the normal pipe simulation',
  (id) => {
    const { state, site } = setup(id, { water: 2 });
    const oxygen: ProductionSite = {
      id: 'oxygen',
      blueprintId: 'industrial_factory_01',
      position: { x: 20, y: 0, z: 0 },
    };
    const methane: ProductionSite = {
      id: 'methane',
      blueprintId: 'industrial_factory_01',
      position: { x: 0, y: 0, z: 20 },
    };
    const line = (item: string): SiteLine => ({
      id: item,
      kind: 'pipe',
      from: 'plant',
      to: item,
      item,
      reserve: 0,
      bends: [],
      sections: 2,
      fast: false,
      progress: 0,
      paused: false,
    });
    state.lines = [line('oxygen'), ...(id === 'sabatier_01' ? [line('methane')] : [])];
    for (let i = 0; i < 80; i++) {
      advanceProduction(state, [site, oxygen, methane], () => 1, {});
      const cycles = state.units.plant.atmosphere?.cycles ?? 0;
      for (const [item, perCycle] of Object.entries(ATMOSPHERIC_PROCESSES[id].outputs)) {
        const total = stock(state, item) + (state.units[item]?.stock[item] ?? 0);
        expect(total).toBe(cycles * perCycle);
      }
    }
    expect(state.units.plant.atmosphere?.cycles).toBe(1);
    expect(state.units.oxygen.stock.oxygen).toBe(id === 'moxie_01' ? 1 : 2);
    expect(stock(state, 'oxygen')).toBe(0);
    if (id === 'sabatier_01') expect(state.units.methane.stock.methane).toBe(1);
    expect(JSON.stringify(reload(state))).toBe(JSON.stringify(state));
  }
);

it('physically hauls only two net water units to Sabatier and retains their custody across reload', () => {
  const fixture = setup('sabatier_01');
  let state = fixture.state;
  const bank: ProductionSite = {
    id: 'bank',
    blueprintId: 'replicator_01',
    position: { x: -25, y: 0, z: 0 },
  };
  const truck: ProductionSite = {
    id: 'truck',
    blueprintId: 'hauler_01',
    position: { x: -10, y: 0, z: 8 },
  };
  Object.assign(unitFor(state, 'bank'), { recipeId: 'melt_water_ice', stock: { water: 2 } });
  unitFor(state, 'truck').autopilot = true;
  let reloadedAboard = false;
  for (let i = 0; i < 240; i++) {
    advanceProduction(
      state,
      [fixture.site, bank, truck],
      () => 1,
      {},
      {
        engineOrigin: { x: 0, z: 0 },
        ground: { sample: () => 0, obstacles: [] },
      }
    );
    const cargo = state.units.truck.cargo;
    if (cargo) {
      expect(cargo).toMatchObject({ itemId: 'water', quantity: 2 });
      if (!reloadedAboard) {
        state = reload(state);
        reloadedAboard = true;
      }
    }
    expect(
      stock(state, 'water') +
        (state.units.bank.stock.water ?? 0) +
        (state.units.truck.cargo?.quantity ?? 0) +
        (state.units.plant.atmosphere?.waterConsumed ?? 0)
    ).toBe(2);
  }
  expect(reloadedAboard).toBe(true);
  expect(state.hauled).toBe(2);
  expect(state.units.plant.atmosphere?.cycles).toBe(1);
  expect(stock(state, 'water')).toBe(0);
  expect(stock(state, 'methane')).toBe(1);
  expect(stock(state, 'oxygen')).toBe(2);
  expect(state.units.truck.cargo).toBeUndefined();
  expect(JSON.stringify(reload(state))).toBe(JSON.stringify(state));
});
