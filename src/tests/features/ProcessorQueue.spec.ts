import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { enqueueSupply } from '@/models/machines/ConstructionSupply';
import {
  processorOrders,
  editProcessorOrder,
  queueStamp,
  type QueueEdit,
} from '@/models/machines/ProcessorQueue';
import { describeQueue } from '@/views/gui/replicatorQueue';

function setup() {
  let state = newProduction();
  const site = { id: 'a', blueprintId: 'replicator_01', position: { x: 0, y: 0, z: 0 } };
  const unit = () => unitFor(state, 'a');
  const jobs = () => processorOrders(unit());
  const add = (recipeId: string, batches = 1) =>
    enqueueSupply(state, [{ recipeId, batches, id: 'a', index: -1, stage: 'planned' }]);
  const edit = (i: number, action: QueueEdit, stamp = queueStamp(jobs())) =>
    editProcessorOrder(unit(), stamp, i, action);
  const tick = (n: number) => {
    for (let i = 0; i < n; i++) advanceProduction(state, [site], () => 1, {});
  };
  const reload = () => {
    state = restoreProduction(JSON.parse(JSON.stringify(state)));
  };
  unit().stock = { iron: 4, silicon: 2 };
  add('craft_wire');
  tick(9);
  return { unit, jobs, add, edit, tick, reload };
}

it('suspends partial batches by priority, bypasses paused jobs and charges exactly once after reload', () => {
  const { unit, jobs, add, edit, tick, reload } = setup();
  add('craft_silicon_wafer');
  add('craft_wire');
  edit(0, { type: 'pause' });
  tick(7);
  edit(2, { type: 'move', to: 1 });
  reload();
  expect(jobs()).toEqual([
    { recipeId: 'craft_wire', batches: 1, paused: true, progress: 9 },
    { recipeId: 'craft_wire', batches: 1 },
    { recipeId: 'craft_silicon_wafer', batches: 1, progress: 7 },
  ]);
  tick(20);
  expect(unit().progress).toBe(7);
  tick(13);
  expect(unit().stock).toEqual({ iron: 2, silicon: 0, wire: 3, silicon_wafer: 2 });
  reload();
  tick(50);
  expect(unit().progress).toBe(9);
  expect(unit().status).toBe('Orders paused');
  edit(0, { type: 'resume' });
  tick(11);
  expect(unit().stock).toEqual({ iron: 0, silicon: 0, wire: 6, silicon_wafer: 2 });
  expect(jobs()).toHaveLength(0);
});

it('starts new work behind a paused queue, cancels only the chosen job and guards stale edits', () => {
  const { unit, jobs, add, edit, tick, reload } = setup();
  edit(0, { type: 'pause' });
  add('craft_silicon_wafer', 2);
  reload();
  tick(5);
  edit(1, { type: 'batches', count: 1 });
  expect(unit().progress).toBe(5);
  const stamp = queueStamp(jobs());
  tick(15);
  expect(() => edit(0, { type: 'cancel' }, stamp)).toThrow(/changed/);
  for (const count of [0, 1.5, 101]) expect(() => edit(0, { type: 'batches', count })).toThrow();
  edit(0, { type: 'cancel' });
  reload();
  expect(jobs()).toHaveLength(0);
  expect(unit().stock).toEqual({ iron: 4, silicon: 0, silicon_wafer: 2 });
});

it('forecasts cumulative powered time, buffer use and dependencies without spending stock', () => {
  const { unit, add, edit } = setup();
  edit(0, { type: 'batches', count: 2 });
  add('craft_alternator');
  unit().stock.aluminium = 4;
  const view = (power = 1) => describeQueue(unit(), true, power, 1);
  expect(view().rows.map((r) => r.eta)).toEqual(['31s', '51s']);
  expect(view(0.5).time).toBe('ETA 1m 42s');
  expect(view(0).blocked).toBe('No power');
  expect(unit().stock).toEqual({ iron: 4, silicon: 2, aluminium: 4 });
  edit(0, { type: 'pause' });
  expect(view().rows[1].issue).toBe('Need 2 Wire');
  expect(view().time).toBe('Work 20s');
  edit(0, { type: 'resume' });
  unit().stock = { iron: 64 };
  expect(view().blocked).toMatch(/Clear 2/);
  edit(0, { type: 'pause' });
  edit(1, { type: 'pause' });
  expect(view().time).toBe('Paused');
});

it('rejects corrupt saved progress, pause flags and running positions', () => {
  const { unit, add, reload } = setup();
  add('craft_silicon_wafer');
  for (const extra of [{ progress: 20 }, { progress: -1 }, { paused: 'true' }]) {
    unit().upcoming = [{ recipeId: 'craft_silicon_wafer', batches: 1, ...extra } as any];
    expect(reload).toThrow();
  }
  unit().upcoming = [{ recipeId: 'craft_silicon_wafer', batches: 1 }];
  unit().queueSlot = 1;
  expect(reload).toThrow();
});

it('shows every missing input for a multi-material job and credits earlier batches', () => {
  const { unit, add } = setup();
  add('mix_concrete', 2);
  unit().stock.regolith = 3;
  const view = describeQueue(unit(), true, 1, 1);
  expect(view.rows[1].issue).toBe('Need 3 Regolith + 2 Water');
  expect(view.rows[0].eta).toBe('11s');
  expect(view.time).toBe('Work 51s');
});

it('runs only ready batches, revisits priority at the next boundary and keeps the chosen policy on reload', () => {
  const { unit, jobs, add, edit, tick, reload } = setup();
  edit(0, { type: 'cancel' });
  unit().stock = { silicon: 4 };
  add('craft_wire');
  add('craft_silicon_wafer', 2);
  tick(3);
  expect(unit().progress).toBe(0);
  expect(unit().status).toBe('Waiting for ingredients');
  edit(-1, { type: 'skipBlocked', enabled: true });
  tick(7);
  reload();
  expect(unit().skipBlocked).toBe(true);
  expect(jobs()).toEqual([
    { recipeId: 'craft_wire', batches: 1 },
    { recipeId: 'craft_silicon_wafer', batches: 2, progress: 7 },
  ]);
  const view = () => describeQueue(unit(), true, 1, 1);
  expect(view().rows[0]).toMatchObject({ state: 'Blocked', issue: 'Need 2 Iron' });
  expect(view().rows[1]).toMatchObject({ state: 'Processing', eta: '33s' });
  unit().stock.iron = 2;
  edit(0, { type: 'batches', count: 2 });
  edit(0, { type: 'batches', count: 1 });
  expect(view().current?.progress).toBe(7);
  expect(view().rows.map((r) => r.eta)).toEqual(['33s', '53s']);
  tick(13);
  expect(unit().stock).toEqual({ iron: 2, silicon: 2, silicon_wafer: 2 });
  tick(20);
  expect(unit().stock).toEqual({ iron: 0, silicon: 2, silicon_wafer: 2, wire: 3 });
  expect(jobs()).toEqual([{ recipeId: 'craft_silicon_wafer', batches: 1 }]);
  tick(20);
  expect(jobs()).toEqual([]);
  expect(unit().stock.silicon_wafer).toBe(4);
});

it('allows queued dependencies to unlock the first job and respects pause and output capacity', () => {
  const { unit, add, edit, tick, jobs } = setup();
  edit(0, { type: 'cancel' });
  edit(-1, { type: 'skipBlocked', enabled: true });
  unit().stock = { iron: 4, regolith: 56, aluminium: 4 };
  add('craft_alternator');
  add('craft_wire');
  add('craft_rotor_blade');
  edit(2, { type: 'pause' });
  tick(1);
  expect(unit().progress).toBe(0);
  edit(2, { type: 'resume' });
  const view = describeQueue(unit(), true, 1, 1);
  expect(view.rows.map((r) => r.eta)).toEqual(['1m', '40s', '20s']);
  tick(60);
  expect(jobs()).toEqual([]);
  expect(unit().stock).toEqual({
    iron: 0,
    regolith: 54,
    aluminium: 0,
    wire: 1,
    rotor_blade: 2,
    alternator: 1,
  });
});

it('turns off skipping without interrupting an active cycle or consuming blocked inputs', () => {
  const { unit, add, edit, tick, reload } = setup();
  edit(0, { type: 'cancel' });
  unit().stock = { silicon: 4 };
  add('craft_wire');
  add('craft_silicon_wafer', 2);
  edit(-1, { type: 'skipBlocked', enabled: true });
  tick(5);
  edit(-1, { type: 'skipBlocked', enabled: false });
  reload();
  tick(15);
  reload();
  tick(25);
  expect(unit()).toMatchObject({
    recipeId: 'craft_wire',
    progress: 0,
    stock: { silicon: 2, silicon_wafer: 2 },
  });
  Object.assign(unit(), { skipBlocked: 'yes' });
  expect(reload).toThrow();
});

it('protects a running automatic cycle from edits while preserving the finite queue behind it', () => {
  const { unit, edit, add, jobs, tick } = setup();
  unit().automatic = true;
  add('craft_silicon_wafer');
  expect(() => edit(0, { type: 'cancel' })).toThrow(/automatic/);
  expect(() => edit(1, { type: 'move', to: 0 })).toThrow(/automatic/);
  edit(1, { type: 'batches', count: 2 });
  expect(jobs()[0].progress).toBe(9);
  tick(11);
  expect(unit().automatic).toBeUndefined();
  expect(jobs()).toEqual([{ recipeId: 'craft_silicon_wafer', batches: 2 }]);
});

it('forecasts mixed ore and wet batches only when fallback is enabled at this Refinery', () => {
  const { unit, edit, add } = setup();
  edit(0, { type: 'cancel' });
  unit().stock = { silica_ore: 2, water: 1, regolith: 15 };
  add('refine_silica_ore', 2);
  const view = () => describeQueue(unit(), true, 1, 1, true);
  expect(view().time).toBe('ETA 40s');
  unit().refinery = { goal: 'silicon', auto: false, allowRegolith: false };
  expect(view().current?.issue).toBe('Need 2 Silica Ore');
  expect(unit().stock).toEqual({ silica_ore: 2, water: 1, regolith: 15 });
});
