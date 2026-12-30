import { buildUndoIssue } from '@/models/machines/ConstructionHistory';
import { it, expect } from 'vitest';
import { advanceProduction, newProduction, unitFor } from '@/models/machines/Production';
import {
  checkTarget,
  STOCK_CAPACITY,
  STOCK_RANGE,
  storageTargets,
} from '@/models/machines/StorageGoals';
import { goalRemovalBlock, stopGoal, validateGoal } from '@/models/machines/ProductionGoals';

function setup() {
  const s = newProduction();
  const a = { id: 'a', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } };
  const b = { ...a, id: 'b', blueprintId: 'storage_depot_01', position: { x: 5, y: 0, z: 0 } };
  const bench = unitFor(s, a.id),
    depot = unitFor(s, b.id);
  bench.stock.iron = 4;
  bench.goal = {
    recipeId: 'craft_wire',
    batches: 1,
    remaining: 1,
    routes: [],
    storage: { id: b.id, target: 5 },
  };
  const tick = () => advanceProduction(s, [a, b], () => 1, {});
  return { s, a, b, bench, depot, tick };
}
it('only allows unique, attainable stock targets and rejects malformed saves', () => {
  const { s, a, b, bench } = setup();
  const second = { ...a, id: 'second' };
  expect(() => checkTarget(s, a, b, 'wire', 240)).not.toThrow();
  expect(() => checkTarget(s, second, b, 'wire', 5)).toThrow(/already/);
  expect(() => checkTarget(s, second, b, 'silicon_wafer', STOCK_CAPACITY - 4)).toThrow(/target/);
  expect(() =>
    checkTarget(s, a, { ...b, position: { x: STOCK_RANGE + 1, y: 0, z: 0 } }, 'wire', 4)
  ).toThrow(/within/);
  expect(() => checkTarget(s, a, a, 'wire', 4)).toThrow(/within/);
  for (const n of [0, -1, 1.1, NaN, STOCK_CAPACITY + 1]) {
    expect(() => checkTarget(s, a, b, 'wire', n)).toThrow();
    if (!bench.goal?.storage) throw Error('Missing goal');
    bench.goal.storage.target = n;
    expect(validateGoal(bench)).toBe(false);
  }
});
it('no outlet, paused belt and full shelf block work without burning materials', () => {
  const { s, a, b, bench, depot, tick } = setup();
  tick();
  expect(bench.goal?.status).toMatch(/belt or add Terr-D/);
  s.lines = [
    {
      id: 'out',
      kind: 'belt',
      from: a.id,
      to: b.id,
      item: 'wire',
      auto: false,
      progress: 0,
      sections: 2,
      fast: false,
      paused: true,
      reserve: 0,
      bends: [],
    },
  ];
  tick();
  expect(bench.goal?.status).toMatch(/Resume/);
  s.lines[0].paused = false;
  depot.stock.iron = STOCK_CAPACITY;
  tick();
  expect(bench.goal?.status).toMatch(/Make room/);
  expect(bench.stock.iron).toBe(4);
  expect(bench.progress).toBeFalsy();
  depot.stock.iron = 0;
  tick();
  expect(bench.progress).toBeGreaterThan(0);
});
it('protects the sleeping destination and releases both ends when stopped', () => {
  const { s, a, b, bench, depot, tick } = setup();
  depot.stock.wire = 5;
  tick();
  expect(bench.goal?.remaining).toBe(0);
  expect(storageTargets(s, b.id)).toMatchObject([{ owner: a.id, item: 'wire', target: 5 }]);
  expect(goalRemovalBlock(s, a.id)).toBeTruthy();
  expect(goalRemovalBlock(s, b.id)).toBeTruthy();
  expect(buildUndoIssue(s, b.id)).toMatch(/storage target/);
  stopGoal(s, a.id);
  expect(bench.status).not.toBe('Monitoring storage');
  depot.stock.wire = 0;
  tick();
  expect(goalRemovalBlock(s, a.id)).toBeUndefined();
  expect(goalRemovalBlock(s, b.id)).toBeUndefined();
  expect(buildUndoIssue(s, b.id)).toBe('');
  expect(bench.batches).toBeFalsy();
});

it('a fulfilled target suspends repeat and stop restores it without discarding a running batch', () => {
  const { s, a, bench, depot, tick } = setup();
  bench.repeatRecipe = 'craft_wire';
  bench.stock.iron = 6;
  depot.stock.wire = 5;
  tick();
  expect(bench.batches).toBe(0);
  stopGoal(s, a.id);
  tick();
  expect(bench.progress).toBeGreaterThan(0);
  bench.goal = {
    recipeId: 'craft_wire',
    batches: 1,
    remaining: 1,
    storage: { id: 'b', target: 5 },
    routes: [],
  };
  tick();
  stopGoal(s, a.id);
  for (let i = 0; i < 19; i++) tick();
  expect(bench.stock.wire).toBe(3);
  expect(bench.stock.iron).toBe(4);
});
