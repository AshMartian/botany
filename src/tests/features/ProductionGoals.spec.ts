import { expect, it } from 'vitest';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { buildUndoIssue } from '@/models/machines/ConstructionHistory';
import { stopGoal, validGoalRecipe } from '@/models/machines/ProductionGoals';

function colony(recipeId = 'craft_wire', batches = 1) {
  const state = newProduction();
  const sites = ['replicator_01', 'refinery_01', 'excavator_01', 'storage_depot_01'].map(
    (blueprintId, i) => ({
      blueprintId,
      id: ['bench', 'mill', 'rig', 'store'][i],
      position: { x: i * 8, y: 0, z: 0 },
    })
  );
  const unit = (id: string) => unitFor(state, id);
  const bench = unit('bench'),
    mill = unit('mill'),
    rig = unit('rig');
  bench.goal = { recipeId, batches, remaining: batches, routes: [] };
  state.lines = [
    ['mill', 'bench', 'iron'],
    ['rig', 'mill', 'regolith'],
    ['store', 'bench', 'wire'],
  ].map(([from, to, item]) => ({
    id: from + to,
    from,
    to,
    item,
    kind: 'belt' as const,
    auto: true,
    progress: 0,
    sections: 2,
    fast: false,
    paused: false,
    reserve: 0,
    bends: [],
  }));
  const tick = (steps = 1, offline = '') => {
    for (let i = 0; i < steps; i++)
      advanceProduction(
        state,
        sites,
        (s) => (s.id === offline ? 0 : 1),
        {},
        {
          engineOrigin: { x: 0, z: 0 },
          ground: { sample: () => 0, obstacles: [] },
          excavate: () => false,
        }
      );
  };
  return { bench, mill, rig, state, tick, unit };
}

it('uses one set of automatic belts for both resources and assembles the exact number of solar cells', () => {
  const { state, bench, mill, rig, tick } = colony('craft_solar_cell', 2);
  rig.stock = { iron_ore: 8, silica_ore: 8 };
  mill.refinery = { auto: true, goal: 'aluminium', allowRegolith: false };
  tick(400);
  expect(bench.goal?.remaining, JSON.stringify(state.units)).toBe(0);
  expect(bench.stock).toMatchObject({ solar_cell: 2, wire: 2 });
  expect(state.completed).toMatchObject({
    refine_iron_ore: 4,
    refine_silica_ore: 4,
    craft_wire: 2,
    craft_silicon_wafer: 2,
    craft_solar_cell: 2,
  });
  expect(mill.recipeId).toBe('recover_aluminium');
});
it('uses existing parts first, prioritizes explicit orders, and resumes idle repeats', () => {
  const { tick, state, unit, bench } = colony('craft_solar_cell');
  unit('store').stock.silicon_wafer = 2;
  Object.assign(bench, {
    recipeId: 'craft_wire',
    batches: 1,
    stock: { iron: 2 },
    repeatRecipe: 'craft_wire',
  });
  tick();
  expect(bench.goal?.status).toBe('After current orders');
  tick(70);
  expect(state.completed).toEqual({ craft_wire: 1, craft_solar_cell: 1 });
  expect(bench.stock.solar_cell).toBe(1);
  expect(bench.recipeId).toBe('craft_wire');
  expect(bench.automatic).toBe(true);
});
it('waits for ore in dry mode, uses wet fallback when enabled and keeps the active cycle on stop', () => {
  const { bench, mill, tick, state } = colony('craft_silicon_wafer');
  mill.stock = { regolith: 15, water: 1 };
  mill.refinery = { auto: true, goal: 'iron', allowRegolith: false };
  tick(4);
  expect(bench.goal?.status).toContain('Survey');
  expect(mill.progress).toBe(0);
  mill.refinery.allowRegolith = true;
  tick(4);
  expect(mill.recipeId).toBe('refine_silicon');
  expect(mill.progress).toBe(4);
  stopGoal(state, 'bench');
  expect(bench.status).toBe('Select recipe and batches');
  expect(mill.progress).toBe(4);
  tick(20);
  expect(state.completed.refine_silicon).toBe(1);
  expect(bench.goal).toBeUndefined();
  expect(mill.stock.water).toBe(0);
  expect(mill.supplyFor).toBeUndefined();
});
it('preserves paused routes, powered-off and job-only machines and saved campaign state', () => {
  const { bench, mill, tick, state } = colony();
  tick(2, 'bench');
  expect(bench.goal?.status).toContain('Power');
  mill.refinery = { goal: 'iron', auto: false, allowRegolith: true };
  tick();
  expect(bench.goal?.status).toContain('Refinery');
  expect(bench.goal?.blocked).toBe(true);
  expect(mill.batches).toBe(0);
  mill.refinery.auto = true;
  state.lines![0].paused = true;
  tick();
  expect(bench.goal?.status).toMatch(/belt/i);
  expect(state.lines![0].paused).toBe(true);
  const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(restored.units.bench.goal).toEqual(bench.goal);
  expect(restored.units.bench.goal?.blocked).toBe(true);
  bench.goal!.remaining = 3;
  expect(() => restoreProduction(state)).toThrow();
  expect(validGoalRecipe('refine_iron')).toBe(false);
});
it('explains closed branches and honors the reserve before resuming an existing belt', () => {
  const { bench, mill, tick, state } = colony();
  const line = state.lines![0];
  mill.stock.iron = 2;
  line.split = { weight: 0, priority: 1 };
  tick();
  expect(bench.goal?.status).toMatch(/share/);
  line.split.weight = 100;
  line.reserve = 2;
  tick(8);
  expect(bench.goal?.status).toMatch(/reserve/);
  expect(mill.stock.iron).toBe(2);
  line.reserve = 0;
  tick(50);
  expect(bench.stock.wire).toBe(3);
});

it('keeps a newly assigned goal safe from Undo even before the first batch or belt', () => {
  const { state } = colony();
  state.lines = [];
  expect(buildUndoIssue(state, 'bench')).toBe('Stop the Replicator goal first.');
  stopGoal(state, 'bench');
  expect(buildUndoIssue(state, 'bench')).toBe('');
});
