import { expect, it } from 'vitest';
import { BELT_TRAVEL, type SiteLine } from '@/models/building/SitePlan';
import { stopGoal } from '@/models/machines/ProductionGoals';
import { freightDispatch } from '@/models/machines/FreightDispatch';
import { manualGoalLimit, manualGoalRoute } from '@/models/machines/GoalFreight';
import {
  advanceProduction,
  bufferCapacity,
  newProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import { advanceTransfers } from '@/models/machines/TransferFlow';

function belt(from: string, to: string, auto = false): SiteLine {
  return {
    kind: 'belt',
    id: from + to + auto,
    from,
    to,
    auto,
    item: 'wire',
    paused: false,
    reserve: 0,
    fast: false,
    sections: 1,
    bends: [],
    progress: BELT_TRAVEL - 1,
  };
}

function colony(amount: number) {
  const state = newProduction();
  const site = (id: string, blueprintId: string, x: number): ProductionSite => ({
    id,
    blueprintId,
    position: { x, y: 0, z: 0 },
  });
  const truck = site('truck', 'hauler_01', 0);
  const sites = [
    truck,
    site('second', 'hauler_01', 12),
    site('bench', 'replicator_01', -12),
    site('store', 'storage_depot_01', 20),
    site('other', 'storage_depot_01', -20),
    site('consumer', 'replicator_01', 32),
  ];
  const live = new Map(sites.map((s) => [s.id, s]));
  const unit = (id: string) => unitFor(state, id);
  const route = { from: 'bench', to: 'store', item: 'wire', amount };
  const bench = unit('bench');
  bench.goal = {
    recipeId: 'craft_wire',
    batches: 1,
    remaining: 0,
    routes: [route],
    storage: { id: 'store', target: 10 },
  };
  bench.stock.wire = 7;
  bench.produced = { wire: 7 };
  const store = unit('store');
  store.stock.wire = 10 - amount;
  unit('truck').autopilot = true;
  return {
    state,
    sites,
    route,
    bench,
    goal: bench.goal,
    store,
    unit,
    plan: () => freightDispatch(state, sites, truck).job,
    tick: () => advanceTransfers(state, live, () => 1, 1),
  };
}

it('holds batch surplus after simultaneous mixed and fixed deliveries, including paused cargo', () => {
  const { state, bench, store, route, unit, tick } = colony(3);
  state.lines = [
    belt('bench', 'other'),
    belt('bench', 'store', true),
    belt('bench', 'store'),
    belt('bench', 'consumer', true),
  ];
  Object.assign(unit('second'), {
    destinationId: 'store',
    cargo: { itemId: 'wire', quantity: 2, remaining: 0 },
    energyWh: 0,
  });
  for (let i = 0; i < 20; i++) tick();
  expect(route.amount).toBe(2);
  expect(store.stock.wire).toBe(8);
  expect(bench.stock.wire).toBe(6);
  expect(unit('other').stock).toEqual({});
  expect(unit('consumer').stock).toEqual({});
});

it('does not drain the depot back into an idle bench and still feeds its next requested input', () => {
  const { state, bench, goal, store, tick } = colony(0);
  state.lines = [belt('store', 'bench', true), belt('bench', 'store', true)];
  store.stock.iron = 6;
  for (let i = 0; i < 15; i++) tick();
  expect(store.stock).toEqual({ wire: 10, iron: 6 });
  goal.remaining = 1;
  goal.routes.push({ from: 'store', to: 'bench', item: 'iron', amount: 2 });
  bench.queueSlot = -1;
  for (let i = 0; i < 8; i++) tick();
  expect(store.stock.iron).toBe(6);
  delete bench.queueSlot;
  for (let i = 0; i < 20; i++) tick();
  expect(store.stock).toEqual({ wire: 10, iron: 4 });
  expect(bench.stock).toEqual({ wire: 7, iron: 2 });
});

it('leaves filled stock available for a downstream order while retaining surplus at the producer', () => {
  const { bench, store, unit, plan } = colony(0);
  Object.assign(unit('consumer'), { recipeId: 'craft_solar_cell', batches: 1 });
  expect(plan()).toMatchObject({
    sourceId: 'store',
    destinationId: 'consumer',
    itemId: 'wire',
    quantity: 2,
  });
  store.stock.wire = 0;
  expect(plan()).toBeUndefined();
  delete bench.goal;
  expect(plan()?.sourceId).toBe('bench');
});

it('respects paused, closed or reserved belts and returns only a partial load when space is scarce', () => {
  const { state, store, unit, plan, tick } = colony(6);
  const line = belt('bench', 'store');
  state.lines = [line];
  for (const settings of [
    { paused: true },
    { paused: false, split: { weight: 0, priority: 0 } },
    { split: undefined, reserve: 7 },
  ]) {
    Object.assign(line, settings);
    tick();
    expect(plan()).toBeUndefined();
    expect(store.stock.wire).toBe(4);
  }
  state.lines = [];
  store.stock.water = bufferCapacity('storage_depot_01') - 6;
  expect(plan()).toMatchObject({ sourceId: 'bench', destinationId: 'store', quantity: 2 });
  Object.assign(unit('second'), {
    destinationId: 'store',
    cargo: { itemId: 'wire', quantity: 2, remaining: 0 },
  });
  expect(plan()).toBeUndefined();
});

it('deducts cargo and other pickups once and caps only the matching manual delivery', () => {
  const { state, plan, unit } = colony(3);
  const manual = unit('truck');
  Object.assign(manual, {
    autopilot: false,
    sourceId: 'bench',
    destinationId: 'store',
    itemId: 'wire',
  });
  const second = unit('second');
  Object.assign(second, {
    autopilot: true,
    sourceId: 'bench',
    destinationId: 'store',
    itemId: 'wire',
    dispatchQuantity: 2,
  });
  expect(plan()?.quantity).toBe(1);
  second.cargo = { itemId: 'wire', quantity: 2, remaining: 0 };
  expect(plan()?.quantity).toBe(1);
  expect(manualGoalRoute(state, 'bench', 'store', 'wire')).toBe(true);
  expect(manualGoalLimit(state, manual)).toBe(1);
  second.cargo.quantity++;
  expect(plan()).toBeUndefined();
  expect(manualGoalLimit(state, manual)).toBe(0);
  manual.destinationId = 'other';
  expect(manualGoalRoute(state, 'bench', 'store', 'wire')).toBe(false);
  expect(manualGoalLimit(state, manual)).toBeUndefined();
});

it('can collect iron by rover from the same depot receiving wire on a mixed belt', () => {
  const { state, goal, store, plan } = colony(3);
  state.lines = [belt('bench', 'store', true)];
  goal.remaining = 1;
  goal.routes.push({ from: 'store', to: 'bench', item: 'iron', amount: 2 });
  store.stock.iron = 6;
  expect(plan()).toMatchObject({
    sourceId: 'store',
    destinationId: 'bench',
    itemId: 'iron',
    quantity: 2,
  });
});

it('does not overfill when a truck with cargo leaves the local area or a consumer is awaiting pickup', () => {
  const { plan, unit } = colony(3);
  Object.assign(unit('away'), {
    destinationId: 'store',
    cargo: { itemId: 'wire', quantity: 2, remaining: 0 },
  });
  Object.assign(unit('second'), { sourceId: 'store', destinationId: 'consumer', itemId: 'wire' });
  expect(plan()?.quantity).toBe(1);
});

it('preserves the replenishment job when construction also requests stock in the same depot', () => {
  const { plan, state } = colony(2);
  state.buildFreight = [
    {
      area: ['truck', 'bench', 'store'],
      stores: ['store'],
      cost: { wire: 30 },
      jobs: [],
      pack: {},
    },
  ];
  expect(plan()).toMatchObject({
    sourceId: 'bench',
    destinationId: 'store',
    itemId: 'wire',
    quantity: 2,
  });
});

it('resumes a shared two-Replicator belt line after spending the downstream output', () => {
  const { state, sites, bench, goal, store, unit } = colony(10);
  const line = sites.filter((s) => s.blueprintId !== 'hauler_01');
  const consumer = unit('consumer');
  bench.stock = {};
  goal.storage = { id: 'store', target: 3 };
  store.stock = { iron: 90, silicon_wafer: 6 };
  const run = () => {
    for (let t = 0; t < 500; t++) advanceProduction(state, line, () => 1, {});
  };
  state.lines = [{ ...belt('store', 'bench'), item: 'iron' }, belt('bench', 'store', true)];
  // Give the assembly bench a supplied input so it does not craft its own wire.
  run();
  expect(store.stock).toMatchObject({ wire: 3, iron: 88 });
  consumer.goal = {
    recipeId: 'craft_solar_cell',
    batches: 1,
    remaining: 1,
    routes: [],
    storage: { id: 'store', target: 1 },
  };
  state.lines.push(belt('store', 'consumer', true), belt('consumer', 'store', true));
  run();
  expect(store.stock).toMatchObject({ solar_cell: 1, wire: 3, iron: 86, silicon_wafer: 4 });
  expect(bench.stock.wire).toBe(1);
  store.stock.solar_cell--;
  run();
  expect(store.stock).toMatchObject({ solar_cell: 1, wire: 3, iron: 84, silicon_wafer: 2 });
  expect(bench.stock.wire).toBe(2);
  expect(state.completed).toEqual({ craft_solar_cell: 2, craft_wire: 3 });
});

it('accepts inputs from a separate processor for the current batch without filling the idle buffer', () => {
  const { state, bench, goal, unit, tick } = colony(0);
  unit('consumer').stock.iron = 10;
  state.lines = [{ ...belt('consumer', 'bench'), item: 'iron' }];
  tick();
  expect(bench.stock.iron).toBeUndefined();
  goal.remaining = 1;
  Object.assign(bench, { recipeId: 'craft_wire', supplyFor: 'bench', automatic: true, batches: 1 });
  for (let i = 0; i < 30; i++) tick();
  expect(bench.stock.iron).toBe(2);
  expect(unit('consumer').stock.iron).toBe(8);
});

it('crafts for a manual Terr-D route, then reloads only the spent amount without changing the route', () => {
  const { state, sites, unit, bench, store } = colony(2);
  const truck = unit('truck');
  const manual = { sourceId: 'bench', destinationId: 'store', itemId: 'wire', autopilot: false };
  Object.assign(truck, manual);
  const live = sites.filter((s) => ['truck', 'bench', 'store'].includes(s.id));
  bench.stock = { iron: 4 };
  const run = () => {
    for (let i = 0; i < 180; i++)
      advanceProduction(
        state,
        live,
        () => 1,
        {},
        {
          engineOrigin: { x: 0, z: 0 },
          ground: { sample: () => 0, obstacles: [] },
        }
      );
  };
  run();
  expect(store.stock.wire).toBe(10);
  expect(state.hauled).toBe(2);
  expect(bench.stock).toEqual({ iron: 2, wire: 1 });
  store.stock.wire--;
  run();
  expect(store.stock.wire).toBe(10);
  expect(state.hauled).toBe(3);
  expect(truck).toMatchObject(manual);
  expect(truck.cargo).toBeUndefined();
  expect(state.completed).toEqual({ craft_wire: 1 });
});

it('releases a competing output when stopped and preserves freight already loaded', () => {
  const { state, unit, tick } = colony(0);
  state.lines = [belt('bench', 'other')];
  const truck = unit('truck');
  truck.destinationId = 'store';
  truck.cargo = { itemId: 'wire', quantity: 2, remaining: 0 };
  tick();
  expect(unit('other').stock.wire).toBeUndefined();
  stopGoal(state, 'bench');
  tick();
  expect(unit('other').stock.wire).toBe(1);
  expect(truck.cargo?.quantity).toBe(2);
});
