import { extendConstructionNetwork } from '@/models/machines/ConstructionNetwork';
import { it, expect } from 'vitest';
import {
  newProduction,
  restoreProduction,
  advanceProduction,
  unitFor,
} from '@/models/machines/Production';
import { refineryIntake, starterRefinery } from '@/models/machines/Refinery';
import { enqueueSupply } from '@/models/machines/ConstructionSupply';
import { planProcessorOrders } from '@/models/machines/ProcessorPlanning';
import { productionPower } from '@/models/machines/TransferFlow';

const mill = { id: 'mill', blueprintId: 'refinery_01', position: { x: 0, y: 0, z: 0 } };
const bench = { id: 'bench', blueprintId: 'replicator_01', position: { x: 6, y: 0, z: 0 } };
function setup() {
  let state = newProduction();
  function tick(seconds: number, disabled: Record<string, boolean> = {}) {
    for (let t = 0; t < seconds; t++)
      advanceProduction(state, [mill, bench], productionPower(disabled, 0), {});
  }
  return {
    tick,
    mill: () => unitFor(state, 'mill'),
    bench: () => unitFor(state, 'bench'),
    data: () => state,
    reload: () => {
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
    },
  };
}

it('spends ore first, retains partial work through standby and reload, then uses one litre per wet batch', () => {
  const f = setup();
  f.mill().stock = { silica_ore: 2, regolith: 30, water: 2 };
  f.mill().refinery = { ...starterRefinery, goal: 'silicon' };
  f.tick(9);
  f.tick(30, { mill: true });
  f.reload();
  expect(f.mill().progress).toBe(9);
  f.tick(11);
  expect(f.mill().stock).toEqual({ silica_ore: 0, silicon: 1, regolith: 30, water: 2 });
  f.tick(2);
  f.mill().stock.silica_ore = 2;
  f.tick(18);
  expect(f.mill().stock).toEqual({
    silica_ore: 2,
    silicon: 2,
    iron: 1,
    aluminium: 1,
    regolith: 15,
    water: 1,
  });
  f.mill().refinery!.allowRegolith = false;
  f.tick(60);
  f.reload();
  expect(f.mill().stock).toEqual({
    silica_ore: 0,
    silicon: 3,
    iron: 1,
    aluminium: 1,
    regolith: 15,
    water: 1,
  });
  expect(f.data().completed).toEqual({ refine_silica_ore: 2, refine_silicon: 1 });
});

it('puts finite work ahead of an idle goal, finishes a running cycle once and returns to the configured metal', () => {
  const f = setup();
  f.tick(1);
  expect(f.mill().automatic).toBe(true);
  enqueueSupply(f.data(), [
    { id: 'mill', recipeId: 'refine_silica_ore', batches: 1, index: -1, stage: 'planned' },
  ]);
  f.mill().stock = { silica_ore: 2, iron_ore: 4, regolith: 8 };
  f.tick(20);
  f.tick(6);
  f.reload();
  expect(f.mill().stock.silicon).toBe(1);
  expect(f.mill().progress).toBe(6);
  f.mill().refinery = { ...starterRefinery, goal: 'aluminium' };
  f.tick(34);
  expect(f.mill().stock).toEqual({
    silica_ore: 0,
    iron_ore: 2,
    regolith: 0,
    silicon: 1,
    iron: 1,
    aluminium: 1,
  });
});

it('delivers a paid belt batch between the two real buffers with no free ingredients', () => {
  const f = setup();
  f.mill().stock = { iron_ore: 4 };
  f.bench().repeatRecipe = 'craft_wire';
  f.data().lines = [
    {
      id: 'l',
      kind: 'belt',
      from: 'mill',
      to: 'bench',
      item: 'iron',
      reserve: 0,
      sections: 1,
      bends: [],
      paused: false,
      fast: false,
      progress: 0,
    },
  ];
  f.tick(35);
  f.reload();
  f.tick(55);
  expect(f.data().completed).toEqual({ refine_iron_ore: 2, craft_wire: 1 });
  expect(f.bench().stock.wire).toBe(3);
  expect(f.mill().stock.iron).toBe(0);
  expect(f.bench().stock.iron).toBe(0);
});

it('routes a construction dependency to the right processor and blocks an absent Refinery', () => {
  const f = setup();
  f.tick(1);
  const plan = planProcessorOrders({ Wire: 3 }, { iron_ore: 4 }, f.data(), [mill, bench], 1);
  expect(plan.issues).toEqual([]);
  expect(plan.planned.map((s) => [s.id, s.recipeId, s.batches])).toEqual([
    ['mill', 'refine_iron_ore', 2],
    ['bench', 'craft_wire', 1],
  ]);
  expect(
    planProcessorOrders({ Wire: 3 }, { iron_ore: 4 }, f.data(), [bench], 1).issues.join(' ')
  ).toContain('Refinery');
});
it('meters continuous Regolith independently of wet feed, leaving room for the preferred ore', () => {
  const f = setup();
  f.bench().stock = { regolith: 50 };
  f.data().lines = [
    {
      id: 'l',
      kind: 'belt',
      from: 'bench',
      to: 'mill',
      item: 'regolith',
      reserve: 0,
      sections: 1,
      bends: [],
      paused: false,
      fast: true,
      progress: 0,
    },
  ];
  f.tick(110);
  expect(f.mill().stock.regolith).toBe(30);
  expect(f.bench().stock.regolith).toBe(20);
  f.mill().stock.iron_ore = 2;
  f.tick(20);
  expect(f.mill().stock.iron).toBe(1);
  expect(f.mill().stock.regolith).toBe(30);
});

it.each([true, false])(
  'adds the missing stage of a planned belt once (Refinery first: %s)',
  (millFirst) => {
    const state = newProduction();
    const line = {
      id: 'belt',
      kind: 'belt' as const,
      from: 'source',
      to: 'store',
      sections: 2,
      bends: [],
      item: 'iron',
      paused: false,
      fast: false,
      progress: 0,
      reserve: 0,
    };
    const required = { iron: 2, wire: 2 };
    state.lineSites = { belt: { line, required, delivered: {} } };
    state.buildFreight = [
      { siteId: 'belt', cost: required, area: ['belt'], jobs: [], pack: {}, stores: [] },
    ];
    const store = { ...bench, id: 'store', blueprintId: 'storage_depot_01' };
    const [first, second] = millFirst ? [mill, bench] : [bench, mill];
    const live = [store, first];
    const discover = () => extendConstructionNetwork(state, live, { x: 0, z: 0 }, 10, {}, true);
    discover();
    const jobs = state.buildFreight[0].jobs;
    expect(jobs.map((j) => j.id)).toEqual([first.id]);
    const before = JSON.stringify(state.units[first.id]);
    live.push(second);
    discover();
    expect(state.units.mill.recipeId).toMatch(/^refine_iron/);
    expect(state.units.bench.recipeId).toBe('craft_wire');
    expect(JSON.stringify(state.units[first.id])).toBe(before);
    expect(jobs.map((j) => j.id)).toEqual([first.id, second.id]);
    live.push({ ...second, id: 'extra' });
    discover();
    expect(jobs).toHaveLength(2);
    expect(state.units.extra?.batches ?? 0).toBe(0);
  }
);

it('carries trace and bulk remainders through long lithium orders and reload', () => {
  const f = setup();
  f.mill().refinery = { goal: 'lithium', auto: true, allowRegolith: false };
  f.mill().stock = { regolith: 44, water: 3, iron_ore: 2 };
  f.tick(25);
  expect(f.mill().progress).toBe(0);
  expect(refineryIntake(f.mill(), 'regolith')).toBe(1);
  expect(refineryIntake(f.mill(), 'water')).toBe(0);
  expect(refineryIntake(f.mill(), 'iron_ore')).toBe(0);
  f.mill().stock.regolith++;
  f.tick(59);
  f.reload();
  expect(f.mill().stock).toEqual({ regolith: 45, water: 3, iron_ore: 2 });
  f.tick(1);
  f.reload();
  expect(f.mill().stock).toEqual({
    regolith: 0,
    water: 0,
    lithium: 1,
    iron: 3,
    silicon: 4,
    aluminium: 5,
    iron_ore: 2,
  });
  expect(refineryIntake(f.mill(), 'regolith')).toBe(45);
  expect(refineryIntake(f.mill(), 'water')).toBe(3);
  f.mill().stock.regolith = 45;
  f.mill().stock.water = 3;
  f.tick(60);
  expect(f.data().completed).toEqual({ recover_lithium: 2 });
  expect(f.mill().stock).toEqual({
    regolith: 0,
    water: 0,
    lithium: 2,
    iron: 6,
    silicon: 9,
    aluminium: 11,
    iron_ore: 2,
  });
});

it('keeps a committed mixed load on the wet feed when ore arrives before water', () => {
  const f = setup();
  enqueueSupply(f.data(), [
    { id: 'mill', recipeId: 'refine_silicon', batches: 1, index: -1, stage: 'planned' },
  ]);
  f.mill().stock = { silica_ore: 2, regolith: 15 };
  f.tick(20);
  expect(f.mill().recipeId).toBe('refine_silicon');
  expect(f.mill().status).toBe('Waiting for ingredients');
  expect(f.mill().progress).toBe(0);
  f.reload();
  f.mill().stock.water = 1;
  f.tick(20);
  expect(f.mill().stock).toMatchObject({ silica_ore: 2, iron: 1, silicon: 1, aluminium: 1 });
  f.mill().refinery = { ...starterRefinery, goal: 'silicon' };
  f.tick(20);
  expect(f.mill().stock.silicon).toBe(2);
  expect(f.mill().stock.silica_ore).toBe(0);
});
