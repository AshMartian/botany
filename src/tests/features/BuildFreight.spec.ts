import { it, expect } from 'vitest';
import {
  newProduction,
  advanceProduction,
  unitFor,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';
import {
  refreshBuildStock,
  planBuildStaging,
  startBuildFreight,
  deliveryView,
} from '@/models/machines/BuildFreight';
import { freightDispatch } from '@/models/machines/FreightDispatch';
import type { SiteLine } from '@/models/building/SitePlan';

function setup() {
  const sites: ProductionSite[] = [
    ['depot', 'storage_depot_01', -14],
    ['processor', 'replicator_01', 15],
    ['truck', 'hauler_01', 0],
  ].map(([id, blueprintId, x]) => ({
    id: String(id),
    blueprintId: String(blueprintId),
    position: { x: Number(x), z: 0, y: 0 },
  }));
  const state = newProduction();
  const request = {
    cost: { iron: 2 },
    pack: {},
    stores: ['depot'],
    area: sites.map((s) => s.id),
    jobs: [{ id: 'processor', recipeId: 'refine_iron_ore' }],
  };
  unitFor(state, 'depot').stock.iron_ore = 6;
  Object.assign(unitFor(state, 'processor'), { recipeId: 'refine_iron_ore', batches: 2 });
  const tick = () =>
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { sample: () => 0, obstacles: [] } }
    );
  return {
    sites,
    state,
    request,
    tick,
    queue: () => startBuildFreight(state, sites, request),
    truck: sites[2],
  };
}
const belt = (from: string, to: string, item: string, reserve = 0): SiteLine => ({
  kind: 'belt',
  id: from + to,
  item,
  reserve,
  from,
  to,
  sections: 2,
  bends: [],
  paused: false,
  fast: false,
  progress: 0,
});

it('loads the exact deficit, carries the finished order back, parks the borrowed truck and preserves custody on reload', () => {
  const { state, queue, tick } = setup();
  queue();
  const loads = new Set<string>();
  for (let i = 0; i < 210; i++) {
    tick();
    const { depot, processor, truck } = state.units;
    const amount = (id: string) =>
      (depot.stock[id] ?? 0) +
      (processor.stock[id] ?? 0) +
      (truck.cargo?.itemId === id ? truck.cargo.quantity : 0);
    if (truck.cargo) loads.add(truck.cargo.itemId);
    expect(amount('iron_ore') + 2 * amount('iron')).toBe(6);
    if (i % 7 === 0) Object.assign(state, restoreProduction(JSON.parse(JSON.stringify(state))));
  }
  expect(loads).toEqual(new Set(['iron_ore', 'iron']));
  expect(state.units.depot.stock).toEqual({ iron_ore: 2, iron: 2 });
  expect(state.units.truck.autopilot).toBeUndefined();
  expect(state.buildFreight).toBeUndefined();
  expect(state.hauled).toBe(6);
});

it('uses existing belts, respects paused and reserved stock, and keeps the truck out of the loop', () => {
  const { state, sites, queue, tick, request } = setup();
  const feed = belt('depot', 'processor', 'iron_ore', 3);
  state.lines = [feed, belt('processor', 'depot', 'iron')];
  feed.paused = true;
  queue();
  for (let i = 0; i < 8; i++) tick();
  expect(deliveryView(state, sites, request.cost).routes[0]).toMatchObject({
    blocked: true,
    active: false,
  });
  expect(state.units.depot.stock.iron_ore).toBe(6);
  feed.paused = false;
  for (let i = 0; i < 80; i++) tick();
  expect(state.units.depot.stock.iron_ore).toBe(3);
  expect(state.units.depot.stock.iron).toBe(1);
  feed.reserve = 2;
  for (let i = 0; i < 35; i++) tick();
  expect(state.units.depot.stock.iron).toBe(2);
  expect(state.hauled).toBe(0);
});

it('respects manual routes, other commitments and materials needed for later batches', () => {
  const { state, sites, truck, queue } = setup();
  Object.assign(unitFor(state, 'truck'), {
    sourceId: 'depot',
    destinationId: 'processor',
    itemId: 'iron_ore',
  });
  queue();
  expect(state.units.truck.autopilot).toBeUndefined();
  state.units.truck = { stock: {}, batches: 0, progress: 0 };
  Object.assign(state.units.processor, {
    stock: { iron: 2, iron_ore: 4 },
    upcoming: [{ recipeId: 'craft_wire', batches: 1 }],
  });
  expect(freightDispatch(state, sites, truck).job).toBeUndefined();
  state.units.processor.stock.iron = 5;
  sites.push({ ...truck, id: 'other' });
  Object.assign(unitFor(state, 'other'), {
    cargo: { itemId: 'iron', quantity: 1, remaining: 0 },
    destinationId: 'depot',
  });
  expect(freightDispatch(state, sites, truck).job).toMatchObject({ itemId: 'iron', quantity: 1 });
});

it('finishes an onboard load after cancellation without borrowing a fresh load', () => {
  const { state, queue, tick } = setup();
  queue();
  for (let i = 0; i < 75 && !state.units.truck.cargo; i++) tick();
  expect(state.units.truck.cargo).toMatchObject({ quantity: 4, itemId: 'iron_ore' });
  state.buildFreight = [];
  for (let i = 0; i < 130; i++) tick();
  expect(state.hauled).toBe(4);
  expect(state.units.depot.stock.iron_ore).toBe(2);
  expect(state.units.processor.stock).toMatchObject({ iron: 2 });
  expect(state.units.truck.autopilot).toBeUndefined();
  expect(state.buildFreight).toBeUndefined();
});
it('flags a held belt reserve and leaves a separate line running as configured', () => {
  const { state, sites, queue, tick, request } = setup();
  const feed = belt('depot', 'processor', 'iron_ore', 6);
  const unrelated = belt('processor', 'depot', 'wire');
  state.units.processor.stock.wire = 1;
  state.lines = [feed, unrelated];
  queue();
  for (let i = 0; i < 8; i++) tick();
  expect(deliveryView(state, sites, request.cost).routes).toMatchObject([
    { id: feed.id, status: 'Reserved · keep 6', active: false, blocked: true },
  ]);
  expect(state.units.depot.stock.wire).toBe(1);
  expect(state.hauled).toBe(0);
});
it('rejects a bad saved depot reference or tampered target without disturbing legacy saves', () => {
  const { state, queue, request } = setup();
  expect(restoreProduction(newProduction())).toEqual(newProduction());
  queue();
  request.stores.push('remote');
  expect(() => restoreProduction(state)).toThrow(/construction deliveries/);
  request.stores.pop();
  request.cost.iron = -1;
  expect(() => restoreProduction(state)).toThrow(/construction deliveries/);
});
it('stages across multiple jobs without double-counting storage or occupying a full depot', () => {
  const { state, request } = setup();
  request.jobs.push({ id: 'second', recipeId: 'refine_iron_ore' });
  request.stores.push('spare');
  request.area.push('spare', 'second');
  Object.assign(unitFor(state, 'second'), { recipeId: 'refine_iron_ore', batches: 2 });
  state.units.depot.stock.wire = 234;
  const pack = { iron_ore: 5, wire: 3 };
  expect(planBuildStaging(state, request, pack, true)).toEqual([
    { depot: 'spare', item: 'iron_ore', quantity: 2 },
  ]);
  expect(pack.iron_ore).toBe(5);
  expect(state.units.depot.stock.iron_ore).toBe(6);
  expect(planBuildStaging(state, request, pack, false)).toEqual([]);
});
it('does not stage at a depot with an unrelated output route', () => {
  const { state, request } = setup();
  state.units.depot.stock.iron_ore = 0;
  state.lines = [belt('depot', 'other', 'iron_ore')];
  expect(planBuildStaging(state, request, { iron_ore: 9 }, true)).toEqual([]);
  state.lines[0].to = 'processor';
  expect(planBuildStaging(state, request, { iron_ore: 9 }, false)).toEqual([
    { depot: 'depot', item: 'iron_ore', quantity: 4 },
  ]);
});

it('credits a distant payment depot exactly once without sending a truck there', () => {
  const { state, queue, sites, tick } = setup();
  queue();
  sites.push({ ...sites[0], id: 'far', position: { x: 158, y: 0, z: 0 } });
  unitFor(state, 'far').stock.iron = 1;
  state.units.depot.stock.iron = 1;
  refreshBuildStock(state, {}, [sites[0], sites[3]]);
  expect(state.buildFreight?.[0].pack.iron).toBe(1);
  tick();
  expect(state.buildFreight).toBeUndefined();
  expect(state.units.truck.autopilot).toBeUndefined();
});

it('hauls from a mill to a second processor and returns only the requested wire', () => {
  const { state, sites, tick, request } = setup();
  const press = { ...sites[1], id: 'press', position: { x: 0, y: 0, z: 15 } };
  sites.push(press);
  Object.assign(unitFor(state, 'press'), { recipeId: 'craft_wire', batches: 1 });
  startBuildFreight(state, sites, {
    ...request,
    area: [...request.area, press.id],
    jobs: [...request.jobs, { id: press.id, recipeId: 'craft_wire' }],
    cost: { wire: 2 },
  });
  const links = new Set<string>();
  for (let i = 0; i < 240; i++) {
    tick();
    const truck = state.units.truck;
    if (truck.cargo) links.add([truck.sourceId, truck.destinationId, truck.cargo.itemId].join('/'));
  }
  expect([...links]).toEqual([
    'depot/processor/iron_ore',
    'processor/press/iron',
    'press/depot/wire',
  ]);
  expect(state.units.depot.stock).toMatchObject({ wire: 2, iron_ore: 2 });
  expect(state.units.press.stock.wire).toBe(1);
  expect(state.buildFreight).toBeUndefined();
});

it('stages non-default ingredients through an automatic belt', () => {
  const { state, request } = setup();
  state.units.depot.stock.iron_ore = 0;
  state.lines = [{ ...belt('depot', 'processor', 'regolith'), auto: true }];
  expect(planBuildStaging(state, request, { iron_ore: 9 }, false)).toEqual([
    { depot: 'depot', item: 'iron_ore', quantity: 4 },
  ]);
});
