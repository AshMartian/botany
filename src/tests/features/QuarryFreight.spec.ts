import { expect, it } from 'vitest';
import {
  activeFreight,
  onFreightRoad,
  setManualFreight,
  switchAutopilot,
} from '@/models/machines/FreightOrders';
import {
  advanceProduction,
  groundDeposit,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionNavigation,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';
import {
  quarryAwaitingPickup,
  quarryFreightPlan,
  quarryTruckOptions,
  queueQuarryFreight,
} from '@/models/machines/QuarryFreight';

const site = (id: string, blueprintId: string, x: number, z = 0): ProductionSite => ({
  id,
  blueprintId,
  position: { x, y: 0, z },
});
const first = site('first', 'excavator_01', -22);
const second = site('second', 'excavator_01', -15, -18);
const third = site('third', 'excavator_01', -12, 16);
const truck = site('truck', 'hauler_01', 0, 6);
const depot = site('depot', 'storage_depot_01', 15);
const surface: ProductionNavigation = {
  engineOrigin: { x: 0, z: 0 },
  ground: { sample: () => 0, obstacles: [] },
};
const reload = (state: ProductionState) => restoreProduction(JSON.parse(JSON.stringify(state)));
const route = (source = first, destination = depot) => ({
  sourceId: source.id,
  destinationId: destination.id,
  itemId: 'regolith',
});
const cell = (s: ProductionSite) => groundDeposit(s, {}).key;

it('drains each buffer, finishes loaded trips and physically supplies the same depot across two replacements and a restart', () => {
  let state = newProduction();
  const sites = [first, truck, depot];
  const seams = [first, second, third];
  const capacity = 10;
  state.groundCapacity = Object.fromEntries(seams.map((s) => [cell(s), capacity]));
  setManualFreight(unitFor(state, truck.id), route());
  let strokes = 0;
  const navigation = {
    ...surface,
    excavate: () => {
      strokes++;
      return true;
    },
  };
  const pickups = new Set<string>();
  const step = (power = 1) => {
    advanceProduction(state, sites, () => power, {}, navigation);
    const u = state.units.truck;
    if (u.cargo && u.sourceId) pickups.add(u.sourceId);
    const inventory = Object.values(state.units).reduce((n, b) => n + (b.stock.regolith ?? 0), 0);
    expect(inventory + (u.cargo?.quantity ?? 0)).toBe(strokes);
    expect(state.hauled).toBe(state.units.depot.stock.regolith ?? 0);
  };
  for (const [index, next] of [second, third].entries()) {
    const source = seams[index];
    for (
      let t = 0;
      t < 420 &&
      (state.groundSpent[cell(source)] !== capacity ||
        (index > 0 && state.quarryFreight?.[0].phase !== 'delivered') ||
        !state.units.truck.cargo ||
        state.units.truck.sourceId !== source.id);
      t++
    )
      step();
    expect(state.groundSpent[cell(source)]).toBe(capacity);
    expect(state.units.truck.cargo?.quantity).toBeGreaterThan(0);
    expect(state.units[source.id].stock.regolith).toBeGreaterThan(0);
    const plan = quarryFreightPlan(
      state,
      sites,
      source.id,
      'regolith',
      [truck.id],
      next,
      navigation
    );
    expect(plan.issue).toBeUndefined();
    sites.push(next);
    const before = structuredClone(state.units.truck);
    queueQuarryFreight(state, source.id, next.id, 'regolith', plan.routes);
    state = reload(state);
    expect(state.units.truck).toEqual(before);
    for (let t = 0; t < 10; t++) step(0);
    expect(state.units.truck.cargo).toEqual(before.cargo);
    expect(state.groundSpent[cell(next)]).toBeUndefined();
    state = reload(state);
  }
  for (let t = 0; t < 450 && state.hauled !== 3 * capacity; t++) step();
  expect(reload(state).quarryFreight?.[0].phase).toBe('delivered');
  expect(strokes).toBe(3 * capacity);
  expect(state.hauled).toBe(3 * capacity);
  expect(activeFreight(state.units.truck)).toEqual(route(third));
  expect(pickups).toEqual(new Set(['first', 'second', 'third']));
  expect(state.units.truck.motion?.odometer).toBeGreaterThan(200);
  expect(state.units.truck.energyWh).toBeLessThan(200);
});

function depleted() {
  const state = newProduction();
  state.groundCapacity = { [cell(first)]: 4, [cell(second)]: 4 };
  state.groundSpent[cell(first)] = 4;
  return state;
}

it('serves an existing belt receiver by opt-in truck, retaining paid infrastructure, reserves and unrelated jobs', () => {
  let state = depleted();
  const other = site('other', 'hauler_01', 15, 21);
  const sites = [first, truck, depot, other];
  setManualFreight(unitFor(state, other.id), { ...route(depot, first), itemId: 'iron' });
  unitFor(state, first.id).stock.regolith = 4;
  state.lines = [
    {
      id: 'pit-to-depot',
      kind: 'belt',
      from: first.id,
      to: depot.id,
      item: 'regolith',
      sections: 4,
      reserve: 1,
      fast: false,
      paused: false,
      bends: [],
      progress: 0,
    },
  ];
  const options = quarryTruckOptions(state, sites, first.id, 'regolith');
  expect(options).toEqual([
    { truckId: truck.id, destinationId: depot.id, kind: 'belt', lineId: 'pit-to-depot' },
  ]);
  expect(quarryAwaitingPickup(state, first.id, 'regolith', options)).toBe(true);
  state.lines[0].paused = true;
  expect(quarryFreightPlan(state, sites, first.id, 'regolith', options).issue).toMatch(/changed/);
  state.lines[0].paused = false;
  const plan = quarryFreightPlan(state, sites, first.id, 'regolith', options, second, surface);
  expect(plan.issue).toBeUndefined();
  sites.push(second);
  queueQuarryFreight(state, first.id, second.id, 'regolith', plan.routes);
  state = reload(state);
  for (let t = 0; t < 160; t++)
    advanceProduction(state, sites, (s) => (s.id === 'other' ? 0 : 1), {}, surface);
  expect(state.hauled).toBe(4);
  expect(state.units.depot.stock.regolith).toBe(7);
  expect(state.units.first.stock.regolith).toBe(1);
  expect(quarryAwaitingPickup(state, first.id, 'regolith', options)).toBe(false);
  expect(state.lines).toMatchObject([{ from: first.id, to: depot.id, reserve: 1, sections: 4 }]);
  expect(activeFreight(state.units.other)).toEqual({ ...route(depot, first), itemId: 'iron' });
  expect(activeFreight(state.units.truck)).toEqual(route(second));
  expect(state.quarryFreight?.[0].phase).toBe('delivered');
});

it('preserves autopilot cargo, prefers the approved supplier next, and never unloads beyond actual demand', () => {
  let state = depleted();
  const mill = site('mill', 'refinery_01', 16);
  const nearer = site('nearer', 'excavator_01', 6, -10);
  const sites = [first, truck, mill];
  Object.assign(unitFor(state, mill.id), { recipeId: 'refine_iron_ore', batches: 3, refinery: { goal: 'iron', auto: false, allowRegolith: false } });
  unitFor(state, first.id).stock.iron_ore = 3;
  setManualFreight(unitFor(state, truck.id), { ...route(first, mill), itemId: 'iron_ore' });
  switchAutopilot(state.units.truck, true);
  const step = () => advanceProduction(state, sites, () => 1, {}, surface);
  for (let t = 0; t < 80 && !state.units.truck.cargo; t++) step();
  expect(state.units.truck.cargo?.quantity).toBe(3);
  const plan = quarryFreightPlan(state, sites, first.id, 'iron_ore', [truck.id], second, surface);
  expect(plan.routes[0].kind).toBe('autopilot');
  sites.push(second, nearer);
  unitFor(state, nearer.id).stock.iron_ore = 3;
  unitFor(state, second.id).stock.iron_ore = 4;
  unitFor(state, second.id).produced = { iron_ore: 4 };
  queueQuarryFreight(state, first.id, second.id, 'iron_ore', plan.routes);
  step();
  expect(activeFreight(state.units.truck)).toEqual({ ...route(first, mill), itemId: 'iron_ore' });
  expect(state.units.truck.manualRoute).toEqual({ ...route(second, mill), itemId: 'iron_ore' });
  state = reload(state);
  for (let t = 0; t < 90 && state.units.truck.cargo; t++) step();
  expect(state.hauled).toBe(3);
  expect(state.quarryFreight?.[0].phase).toBe('assigned');
  for (let t = 0; t < 200; t++) step();
  expect(state.units.truck.autopilot).toBe(true);
  expect(state.quarryFreight?.[0].phase).toBe('delivered');
  expect(state.hauled).toBe(6);
  expect(state.units.second.stock.iron_ore).toBe(1);
  expect(state.completed.refine_iron_ore).toBe(3);
  switchAutopilot(state.units.truck, false);
  expect(activeFreight(state.units.truck)).toEqual({ ...route(second, mill), itemId: 'iron_ore' });
});

it('keeps a paid handoff and its cargo through a full buffer, empty battery and recovery at a powered service depot', () => {
  let state = depleted();
  const sites = [first, truck, depot];
  setManualFreight(unitFor(state, truck.id), route());
  const { routes } = quarryFreightPlan(
    state,
    sites,
    first.id,
    'regolith',
    [truck.id],
    second,
    surface
  );
  sites.push(second);
  queueQuarryFreight(state, first.id, second.id, 'regolith', routes);
  const step = () => advanceProduction(state, sites, () => 1, {}, surface);
  for (let t = 0; t < 100 && !state.units.truck.cargo; t++) step();
  expect(state.units.truck.cargo?.quantity).toBeGreaterThan(0);
  state.units.depot.stock.iron = 240;
  for (let t = 0; t < 75; t++) step();
  expect(state.units.truck.status).toMatch(/full/);
  expect(state.hauled).toBe(0);
  state.units.truck.energyWh = 0;
  state.units.depot.stock.iron = 0;
  state = reload(state);
  for (let t = 0; t < 30; t++) step();
  expect(state.units.truck.status).toMatch(/Battery empty/);
  expect(state.quarryFreight?.[0].phase).toBe('assigned');
  sites.push(site('pad', 'rover_pad_01', 8, 12));
  for (let t = 0; t < 420 && state.hauled < 4; t++) step();
  expect(state.units.truck.chargedWh).toBeGreaterThan(0);
  expect(state.hauled).toBe(4);
  expect(state.quarryFreight?.[0].phase).toBe('delivered');
});

it('checks all selected routes before spending and leaves changed instructions alone while old stock drains', () => {
  const state = depleted();
  unitFor(state, first.id).stock.regolith = 1;
  const other = site('other', 'hauler_01', 30, 14);
  const receiver = site('receiver', 'storage_depot_01', 42);
  const sites = [first, truck, depot, other, receiver];
  setManualFreight(unitFor(state, truck.id), route());
  setManualFreight(unitFor(state, other.id), route(first, receiver));
  const snapshot = structuredClone(state);
  const options = quarryTruckOptions(state, sites, first.id, 'regolith');
  expect(options).toHaveLength(2);
  const plan = (s: ProductionSite, nav = surface) =>
    quarryFreightPlan(state, sites, first.id, 'regolith', options, s, nav);
  expect(plan(site('remote', 'excavator_01', -44, 10)).issue).toMatch(/80 m/);
  expect(plan(second, { ...surface, ground: { sample: () => null, obstacles: [] } }).issue).toMatch(
    /dock|terrain|approach/i
  );
  const good = plan(second);
  expect(good.issue).toBeUndefined();
  expect(state).toEqual(snapshot);
  sites.push(second);
  queueQuarryFreight(state, first.id, second.id, 'regolith', good.routes);
  const step = () => advanceProduction(state, sites, () => 1, {}, surface);
  step();
  expect(state.quarryFreight?.map((j) => j.phase)).toEqual(['waiting', 'waiting']);
  setManualFreight(state.units.other, route(depot, receiver));
  for (let t = 0; t < 200; t++) step();
  expect(activeFreight(state.units.other)).toEqual(route(depot, receiver));
  expect(activeFreight(state.units.truck)).toEqual(route(second));
  expect(state.quarryFreight).toMatchObject([{ truckId: truck.id, phase: 'delivered' }]);
  expect(plan(second).issue).toMatch(/changed/);
  expect(state.units.receiver.stock.regolith).toBeGreaterThan(0);
});

it('rejects duplicate or malformed pending transfers and accepts older freight saves', () => {
  const state = depleted();
  setManualFreight(unitFor(state, truck.id), route());
  expect(reload(state).quarryFreight).toBeUndefined();
  const selected = quarryTruckOptions(state, [first, truck, depot], first.id, 'regolith');
  queueQuarryFreight(state, first.id, second.id, 'regolith', selected);
  queueQuarryFreight(state, first.id, second.id, 'regolith', selected);
  const [job] = state.quarryFreight ?? [];
  expect(reload(state).quarryFreight).toHaveLength(1);
  for (const quarryFreight of [
    [job, job],
    [{ ...job, phase: 'skip' }],
    [{ ...job, kind: 'belt' as const }],
    [{ ...job, sourceId: job.replacementId }],
  ]) {
    expect(() => restoreProduction({ ...state, quarryFreight })).toThrow(/freight/);
  }
});

it('lets an empty truck finish a bridge crossing before it turns toward the next quarry', () => {
  const source = site('old', 'excavator_01', 35);
  const next = site('new', 'excavator_01', 35, 14);
  const dest = site('west', 'storage_depot_01', -35);
  const rover = site('west-truck', 'hauler_01', -30, -2.1);
  const sites = [source, dest, rover];
  let state = newProduction();
  state.groundCapacity = { [cell(source)]: 1, [cell(next)]: 4 };
  state.groundSpent[cell(source)] = 1;
  state.roads = {
    nodes: [
      { id: 'w', x: -24, z: 0, y: 0.1 },
      { id: 'e', x: 24, z: 0, y: 0.1 },
    ],
    edges: [
      { id: 'we', from: 'w', to: 'e', heights: [0.1, 2.3, 4.5, 2.3, 0.1], lift: 4.4, piers: [] },
    ],
  };
  const navigation: ProductionNavigation = {
    ...surface,
    ground: { sample: ({ x }) => (Math.abs(x) < 12 ? -7 : 0), obstacles: [] },
  };
  setManualFreight(unitFor(state, rover.id), route(source, dest));
  const unit = () => state.units[rover.id];
  const step = () => advanceProduction(state, sites, () => 1, {}, navigation);
  for (let t = 0; t < 40 && (unit().motion?.position.x ?? -30) < -5; t++) step();
  expect(onFreightRoad(unit())).toBe(true);
  const plan = quarryFreightPlan(state, sites, source.id, 'regolith', [rover.id], next, navigation);
  expect(plan.issue).toBeUndefined();
  sites.push(next);
  queueQuarryFreight(state, source.id, next.id, 'regolith', plan.routes);
  state = reload(state);
  for (let t = 0; t < 40 && onFreightRoad(unit()); t++) {
    step();
    expect(unit().sourceId).toBe(source.id);
    expect(unit().motion?.position.y).toBeGreaterThanOrEqual(0);
  }
  expect(onFreightRoad(unit())).toBe(false);
  step();
  expect(activeFreight(unit())).toEqual(route(next, dest));
  for (let t = 0; t < 190 && !state.hauled; t++) step();
  expect(state.hauled).toBe(4);
  expect(state.quarryFreight?.[0].phase).toBe('delivered');
});

it('sends two selected trucks to separate original receivers without sharing a load', () => {
  const state = depleted();
  state.groundCapacity = { ...state.groundCapacity, [cell(second)]: 18 };
  const extra = site('extra', 'hauler_01', -28, -29);
  const warehouse = site('warehouse', 'storage_depot_01', -36, -5);
  const sites = [first, truck, depot, extra, warehouse];
  setManualFreight(unitFor(state, truck.id), route(first, depot));
  setManualFreight(unitFor(state, extra.id), route(first, warehouse));
  const plan = quarryFreightPlan(
    state,
    sites,
    first.id,
    'regolith',
    [truck.id, extra.id],
    second,
    surface
  );
  expect(plan.issue).toBeUndefined();
  sites.push(second);
  queueQuarryFreight(state, first.id, second.id, 'regolith', plan.routes);
  for (let t = 0; t < 350 && state.hauled < 18; t++)
    advanceProduction(state, sites, () => 1, {}, surface);
  expect(state.hauled).toBe(18);
  expect(state.units.depot.stock.regolith).toBeGreaterThan(0);
  expect(state.units.warehouse.stock.regolith).toBeGreaterThan(0);
  expect(state.units.depot.stock.regolith + state.units.warehouse.stock.regolith).toBe(18);
  expect(state.quarryFreight?.map((h) => h.phase)).toEqual(['delivered', 'delivered']);
});
