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
  unit().stock = { iron_ore: 4, silica_ore: 2 };
  add('refine_iron_ore');
  tick(9);
  return { unit, jobs, add, edit, tick, reload };
}

it('suspends partial batches by priority, bypasses paused jobs and charges exactly once after reload', () => {
  const { unit, jobs, add, edit, tick, reload } = setup();
  add('refine_silica_ore');
  add('refine_iron_ore');
  edit(0, { type: 'pause' });
  tick(7);
  edit(2, { type: 'move', to: 1 });
  reload();
  expect(jobs()).toEqual([
    { recipeId: 'refine_iron_ore', batches: 1, paused: true, progress: 9 },
    { recipeId: 'refine_iron_ore', batches: 1 },
    { recipeId: 'refine_silica_ore', batches: 1, progress: 7 },
  ]);
  tick(20);
  expect(unit().progress).toBe(7);
  tick(13);
  expect(unit().stock).toEqual({ iron_ore: 2, silica_ore: 0, iron: 1, silicon: 1 });
  reload();
  tick(50);
  expect(unit().progress).toBe(9);
  expect(unit().status).toBe('Orders paused');
  edit(0, { type: 'resume' });
  tick(11);
  expect(unit().stock).toEqual({ iron_ore: 0, silica_ore: 0, iron: 2, silicon: 1 });
  expect(jobs()).toHaveLength(0);
});

it('starts new work behind a paused queue, cancels only the chosen job and guards stale edits', () => {
  const { unit, jobs, add, edit, tick, reload } = setup();
  edit(0, { type: 'pause' });
  add('refine_silica_ore', 2);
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
  expect(unit().stock).toEqual({ iron_ore: 4, silica_ore: 0, silicon: 1 });
});

it('forecasts cumulative powered time, buffer use and dependencies without spending stock', () => {
  const { unit, add, edit } = setup();
  edit(0, { type: 'batches', count: 2 });
  add('craft_wire');
  const view = (power = 1) => describeQueue(unit(), true, power, 1);
  expect(view().rows.map((r) => r.eta)).toEqual(['31s', '51s']);
  expect(view(0.5).time).toBe('ETA 1m 42s');
  expect(view(0).blocked).toBe('No power');
  expect(unit().stock).toEqual({ iron_ore: 4, silica_ore: 2 });
  edit(0, { type: 'pause' });
  expect(view().rows[1].issue).toBe('Need 2 Iron');
  expect(view().time).toBe('Work 20s');
  unit().stock = { iron: 64 };
  expect(view().blocked).toMatch(/Clear 1/);
  edit(1, { type: 'pause' });
  expect(view().time).toBe('Paused');
});

it('rejects corrupt saved progress, pause flags and running positions', () => {
  const { unit, add, reload } = setup();
  add('refine_silica_ore');
  for (const extra of [{ progress: 20 }, { progress: -1 }, { paused: 'true' }]) {
    unit().upcoming = [{ recipeId: 'refine_silica_ore', batches: 1, ...extra } as any];
    expect(reload).toThrow();
  }
  unit().upcoming = [{ recipeId: 'refine_silica_ore', batches: 1 }];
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
