import { expect, it } from 'vitest';
import { recordEmission, validEmissions, emissionReadout } from '@/models/machines/EmissionLedger';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';
import { newExcavation } from '@/models/terrain/ExcavationState';
import {
  newOreState,
  candidatesNear,
  discoverOre,
  bankOre,
  claimOre,
} from '@/models/terrain/UndergroundOre';

const site = (id = 'plant', blueprintId = 'moxie_01'): ProductionSite => ({
  id,
  blueprintId,
  position: { x: 0, y: 3, z: 0 },
});
function tick(state: ProductionState, sites: ProductionSite[], n: number, fraction = 1) {
  for (let i = 0; i < n; i++) advanceProduction(state, sites, () => fraction, {});
}
const reload = (state: unknown) => restoreProduction(JSON.parse(JSON.stringify(state)));
const valid = () => ({
  version: 1,
  totals: { co2Captured: 3, coVented: 2 },
  sites: {
    moxie: { co2Captured: 2, coVented: 2, position: { x: 12, y: 3, z: 24 } },
    sabatier: { co2Captured: 1, coVented: 0 },
  },
});

it('adds named carbon-species counters by site without inventing a warming or CO2e scalar', () => {
  const state = newProduction();
  recordEmission(state, site('moxie'), { co2Captured: 2, coVented: 2 });
  recordEmission(state, site('sabatier', 'sabatier_01'), { co2Captured: 1, coVented: 0 });
  expect(state.emissions?.totals).toEqual({ co2Captured: 3, coVented: 2 });
  expect(state.emissions?.sites.moxie).toMatchObject({ co2Captured: 2, coVented: 2 });
  expect(state.emissions?.sites.sabatier).toMatchObject({ co2Captured: 1, coVented: 0 });
  expect(validEmissions(state.emissions)).toBe(true);
  expect(Object.keys(state.emissions?.totals ?? {}).sort()).toEqual(['co2Captured', 'coVented']);
});

it.each(['moxie_01', 'sabatier_01'])(
  'records %s only when its complete powered cycle settles',
  (blueprintId) => {
    const state = newProduction();
    const plant = site('plant', blueprintId);
    unitFor(state, 'plant').stock.water = 2;
    tick(state, [plant], 59);
    expect(state.emissions).toBeUndefined();
    tick(state, [plant], 1);
    const co2Captured = blueprintId === 'moxie_01' ? 2 : 1;
    const coVented = blueprintId === 'moxie_01' ? 2 : 0;
    expect(state.emissions?.totals).toEqual({ co2Captured, coVented });
    expect(state.emissions?.sites.plant).toMatchObject({ co2Captured, coVented });
    expect(state.units.plant.stock.oxygen).toBe(blueprintId === 'moxie_01' ? 1 : 2);
    if (blueprintId === 'sabatier_01') expect(state.units.plant.stock.methane).toBe(1);
    expect(Object.keys(state.emissions?.totals ?? {})).not.toContain('oxygen');
    expect(Object.keys(state.emissions?.totals ?? {})).not.toContain('methane');
    expect(JSON.stringify(reload(state))).toBe(JSON.stringify(state));
  }
);

const blockedCases: Array<{
  blueprintId: string;
  stock: Record<string, number>;
  fraction: number;
}> = [
  { blueprintId: 'moxie_01', stock: {}, fraction: 0 },
  { blueprintId: 'moxie_01', stock: { iron: 32 }, fraction: 1 },
  { blueprintId: 'sabatier_01', stock: { water: 1 }, fraction: 1 },
  { blueprintId: 'sabatier_01', stock: { water: 2, iron: 30 }, fraction: 1 },
];
it.each(blockedCases)(
  'records no event for blocked/idle $blueprintId with $stock',
  ({ blueprintId, stock, fraction }) => {
    const state = newProduction();
    const plant = site('plant', blueprintId);
    unitFor(state, 'plant').stock = { ...stock };
    tick(state, [plant], 120, fraction);
    expect(state.emissions).toBeUndefined();
    expect(state.units.plant.stock).toEqual(stock);
  }
);

it('does not add emissions for partial work, a paused interval, or reloading mid-cycle', () => {
  let state = newProduction();
  const plant = site();
  tick(state, [plant], 60, 0.5);
  expect(state.units.plant.progress).toBeCloseTo(30);
  expect(state.emissions).toBeUndefined();
  state = reload(state);
  tick(state, [plant], 100, 0);
  expect(state.emissions).toBeUndefined();
  tick(state, [plant], 29);
  expect(state.emissions).toBeUndefined();
  tick(state, [plant], 1);
  expect(state.emissions?.totals).toEqual({ co2Captured: 2, coVented: 2 });
  const saved = JSON.stringify(state);
  expect(JSON.stringify(reload(state))).toBe(saved);
});

it('retains site history after dismantling, travel, reload and rebuilding rather than refilling it', () => {
  let state = newProduction();
  const plant = site();
  tick(state, [plant], 60);
  const history = JSON.stringify(state.emissions);
  delete state.units.plant;
  state = reload(state);
  tick(state, [], 100);
  expect(JSON.stringify(state.emissions)).toBe(history);
  const remote = { ...plant, position: { x: -1000, y: 3, z: 2000 } };
  tick(state, [remote], 60);
  expect(state.emissions?.totals).toEqual({ co2Captured: 4, coVented: 4 });
  expect(state.emissions?.sites.plant).toMatchObject({ co2Captured: 4, coVented: 4 });
  expect(Object.keys(state.emissions?.sites ?? {})).toEqual(['plant']);
});

it('does not synthesize global emissions from historical local process ledgers or gas stock', () => {
  const state = newProduction();
  Object.assign(unitFor(state, 'plant'), {
    stock: { oxygen: 7 },
    atmosphere: {
      version: 1,
      cycles: 70,
      co2Captured: 140,
      coVented: 140,
      waterConsumed: 0,
      waterRecycled: 0,
      workKwh: (70 * 8) / 60,
    },
  });
  const restored = reload(state);
  expect(JSON.stringify(restored)).toBe(JSON.stringify(state));
  expect(restored.emissions).toBeUndefined();
  tick(restored, [site()], 60);
  expect(restored.units.plant.atmosphere?.cycles).toBe(71);
  expect(restored.emissions?.totals).toEqual({ co2Captured: 2, coVented: 2 });
});

it('keeps unrelated finite reserves, excavation and legacy production histories exact', () => {
  const state = newProduction();
  const deposit = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0)[0];
  state.ore = discoverOre(newOreState(), [deposit]);
  bankOre(state.ore, deposit.id, 4);
  expect(claimOre(state.ore, deposit.id, 2)).toBe(2);
  state.excavation = { ...newExcavation(), removedVolume: 8 };
  state.groundSpent = { '12,7': 37 };
  state.groundCapacity = { '12,7': 360 };
  state.completed = { extract_water: 5 };
  restoreProduction(state); // Establish the one-time geology metadata before the unrelated tick.
  const before = JSON.stringify([
    state.ore,
    state.excavation,
    state.groundSpent,
    state.groundCapacity,
    state.completed,
  ]);
  tick(state, [site()], 60);
  const restored = reload(state);
  expect(
    JSON.stringify([
      restored.ore,
      restored.excavation,
      restored.groundSpent,
      restored.groundCapacity,
      restored.completed,
    ])
  ).toBe(before);
  expect(restored.emissions?.totals).toEqual({ co2Captured: 2, coVented: 2 });
});

it('validates the aggregate against retained site histories even when no units remain', () => {
  const state = { ...newProduction(), emissions: valid() };
  expect(validEmissions(state.emissions)).toBe(true);
  expect(JSON.stringify(reload(state))).toBe(JSON.stringify(state));
});

it.each([
  {
    name: 'negative total',
    change: (v: ReturnType<typeof valid>) => {
      v.totals.coVented = -1;
    },
  },
  {
    name: 'NaN site count',
    change: (v: ReturnType<typeof valid>) => {
      v.sites.moxie.co2Captured = NaN;
    },
  },
  {
    name: 'infinite total',
    change: (v: ReturnType<typeof valid>) => {
      v.totals.co2Captured = Infinity;
    },
  },
  {
    name: 'negative site count',
    change: (v: ReturnType<typeof valid>) => {
      v.sites.moxie.coVented = -1;
    },
  },
  {
    name: 'capture aggregate mismatch',
    change: (v: ReturnType<typeof valid>) => {
      v.totals.co2Captured++;
    },
  },
  {
    name: 'vent aggregate mismatch',
    change: (v: ReturnType<typeof valid>) => {
      v.totals.coVented++;
    },
  },
  {
    name: 'invalid anchor',
    change: (v: ReturnType<typeof valid>) => {
      v.sites.moxie.position.x = NaN;
    },
  },
  {
    name: 'future version',
    change: (v: ReturnType<typeof valid>) => {
      v.version = 2;
    },
  },
])('rejects malformed emissions: $name without changing input histories', ({ change }) => {
  const emissions = valid();
  change(emissions);
  expect(validEmissions(emissions)).toBe(false);
  const saved = { ...newProduction(), emissions };
  const before = structuredClone(saved);
  expect(() => restoreProduction(saved)).toThrow();
  expect(saved).toEqual(before);
});

it.each([null, [], {}, { ...valid(), totals: undefined }, { ...valid(), sites: undefined }])(
  'rejects incomplete/non-record emissions without silently dropping them',
  (emissions) => {
    expect(validEmissions(emissions)).toBe(false);
    expect(() => restoreProduction({ ...newProduction(), emissions })).toThrow();
  }
);

it('anchors durable site totals geographically and exposes defensive species-only readouts', () => {
  const state = newProduction();
  const plant = { ...site(), globalPosition: { x: 1000, y: 3, z: 2000 } };
  recordEmission(state, plant, { co2Captured: 2, coVented: 2 });
  recordEmission(
    state,
    { ...site(), position: { x: -1000, y: 3, z: -2000 } },
    {
      co2Captured: 2,
      coVented: 2,
    }
  );
  expect(state.emissions?.sites.plant.position).toEqual(plant.globalPosition);
  const view = emissionReadout(state, 'plant');
  expect(view.local).toEqual({ co2Captured: 4, coVented: 4 });
  expect(view.global).toEqual({ co2Captured: 4, coVented: 4 });
  expect(view.temperatureEffect).toBe('Not modelled');
  view.local.co2Captured = 999;
  view.global.coVented = 999;
  expect(state.emissions?.totals).toEqual({ co2Captured: 4, coVented: 4 });
  expect(state.emissions?.sites.plant.co2Captured).toBe(4);
});

it('does not initialize legacy emissions while reading counters or recording an empty event', () => {
  const state = newProduction();
  expect(emissionReadout(state, 'missing')).toEqual({
    local: { co2Captured: 0, coVented: 0 },
    global: { co2Captured: 0, coVented: 0 },
    temperatureEffect: 'Not modelled',
  });
  recordEmission(state, site(), { co2Captured: 0, coVented: 0 });
  expect(state).toEqual(newProduction());
});

it.each([
  { co2Captured: -1, coVented: 0 },
  { co2Captured: NaN, coVented: 0 },
  { co2Captured: 0, coVented: Infinity },
])('rejects invalid process events before changing durable history: %s', (event) => {
  const state = newProduction();
  recordEmission(state, site(), { co2Captured: 2, coVented: 2 });
  const before = structuredClone(state);
  expect(() => recordEmission(state, site(), event)).toThrow();
  expect(state).toEqual(before);
});

it('accepts independent gross vent totals from carbon supplied outside atmospheric capture', () => {
  const state = newProduction();
  recordEmission(state, site('factory', 'industrial_factory_01'), { co2Captured: 0, coVented: 2 });
  expect(state.emissions?.totals).toEqual({ co2Captured: 0, coVented: 2 });
  expect(validEmissions(state.emissions)).toBe(true);
  expect(JSON.stringify(reload(state))).toBe(JSON.stringify(state));
});
