import { expect, it } from 'vitest';
import { AutomationRegistry } from '@/models/machines/AutomationSDK';
import { FixedAutomation } from '@/models/machines/MachineAutomation';
import { conveyorCargo, conveyorPaths } from '@/models/machines/ConveyorNetwork';
import { planConveyors, spanDemand } from '@/models/machines/ConveyorRouting';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { computePowerGridStats } from '@/stores/machineStore';
import { advanceTransfers, productionPower } from '@/models/machines/TransferFlow';
import { freightDispatch } from '@/models/machines/FreightDispatch';
import { goalBelt, goalIncoming, goalReserve } from '@/models/machines/GoalFreight';
import { storageBalance } from '@/models/machines/StorageGoals';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';
import type { SiteLine } from '@/models/building/SitePlan';
import { automationFlow } from '@/models/machines/AutomationFlow';

const edge = (from: string, to: string): SiteLine => ({
  id: from + to,
  kind: 'belt',
  from,
  to,
  fromPort: 'buffer',
  toPort: 'buffer',
  bends: [],
  auto: true,
  item: 'iron',
  progress: 0,
  sections: 1,
  surveyLength: 8,
  reserve: 0,
  fast: false,
  paused: false,
});
const site = (id: string, blueprintId = 'storage_depot_01'): ProductionSite => ({
  id,
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
});
function network() {
  let state = newProduction();
  const sites = [
    site('a'),
    site('b'),
    site('x', 'replicator_01'),
    site('y', 'replicator_01'),
    site('z', 'replicator_01'),
  ];
  const live = new Map(sites.map((s) => [s.id, s]));
  state.conveyorJunctions = ['j', 'k'].map((id, i) => ({
    id,
    globalPosition: { x: i * 8, y: 0.29, z: 0 },
  }));
  state.lines = [
    edge('a', 'j'),
    edge('b', 'j'),
    edge('j', 'k'),
    edge('k', 'x'),
    edge('k', 'y'),
    edge('k', 'z'),
    edge('k', 'j'),
  ];
  const unit = (id: string) => unitFor(state, id);
  unit('a').stock = { iron: 6, regolith: 8 };
  unit('b').stock = { silicon: 6 };
  Object.assign(unit('x'), { recipeId: 'craft_wire', batches: 1 });
  Object.assign(unit('y'), { recipeId: 'craft_silicon_wafer', batches: 1 });
  return {
    get state() {
      return state;
    },
    unit,
    live,
    sites,
    line(id: string) {
      const l = state.lines?.find((l) => l.id === id);
      if (!l) throw Error('Missing span ' + id);
      return l;
    },
    site(id: string) {
      const s = live.get(id);
      if (!s) throw Error('Missing source ' + id);
      return s;
    },
    reload() {
      state = restoreProduction(JSON.parse(JSON.stringify(state)));
    },
    tick(n = 1, off = '', grid = 1) {
      for (let i = 0; i < n; i++)
        advanceTransfers(state, live, (s) => (s.id === off ? 0 : 1), grid);
    },
  };
}
it('moves mixed parcels to different queued consumers along three actual legs without routing through cycles or idle receivers', () => {
  const n = network();
  const preview = planConveyors(n.state, n.live, () => 1, 1);
  expect(preview.loads).toHaveLength(1);
  expect(preview.available.get('jk')).toEqual(new Set(['iron', 'silicon']));
  expect(spanDemand(n.state, n.sites, n.line('jk'), 'iron')).toBe(2);
  expect(spanDemand(n.state, n.sites, n.line('jk'), 'regolith')).toBe(0);
  expect(preview.loads[0].path).toEqual(['aj', 'jk', 'kx']);
  expect(n.unit('a').stock.iron).toBe(6);
  n.tick();
  expect(conveyorCargo(n.state, 'aj')).toMatchObject({
    from: 'a',
    to: 'x',
    item: 'iron',
    progress: 0.25,
  });
  expect(n.unit('a').stock.iron).toBe(5);
  expect(spanDemand(n.state, n.sites, n.line('jk'), 'iron')).toBe(1);
  expect(n.unit('x').stock.iron).toBeUndefined();
  expect(n.state.units.j).toBeUndefined();
  expect(n.state.units.k).toBeUndefined();
  const flow = automationFlow({
    data: n.state,
    sites: n.sites,
    disabled: {},
    circuits: new Map(),
    efficiency: 1,
    stored: {},
    level: 1,
  });
  expect(flow.lines.get('aj')).toMatchObject({ state: 'running', speed: 0.25 });
  n.tick(3);
  expect(conveyorCargo(n.state, 'jk')).toMatchObject({ progress: 0 });
  n.reload();
  n.tick(4);
  expect(conveyorCargo(n.state, 'kx')).toMatchObject({ progress: 0 });
  expect(n.unit('x').stock.iron).toBeUndefined();
  n.tick();
  expect(n.state.conveyorParcels?.map((p) => p.item)).toEqual(['iron', 'silicon']);
  n.tick(50);
  expect(n.unit('x').stock).toEqual({ iron: 2 });
  expect(n.unit('y').stock).toEqual({ silicon: 2 });
  expect(n.unit('z').stock).toEqual({});
  expect(n.unit('a').stock).toEqual({ iron: 4, regolith: 8 });
  expect(n.unit('b').stock).toEqual({ silicon: 4 });
  expect(n.state.conveyorParcels).toEqual([]);
  expect(conveyorPaths(n.state, 'a', 'iron').every((path) => path.length === 3)).toBe(true);
});
it('reserves against legacy Auto, planned supply and rover commitments once across reload', () => {
  const n = network();
  n.unit('x').stock.iron = 1;
  n.unit('b').stock = { iron: 3 };
  const direct = {
    ...edge('b', 'x'),
    fromPort: undefined,
    toPort: undefined,
    surveyLength: undefined,
    progress: 3,
  };
  n.state.lines?.push(direct);
  const route = { from: 'a', to: 'x', item: 'iron', amount: 1 };
  n.unit('x').goal = { recipeId: 'craft_wire', batches: 1, remaining: 1, routes: [route] };
  const truck = site('truck', 'hauler_01');
  n.unit('truck').autopilot = true;
  expect(goalBelt(n.state, 'a', 'x', 'iron', false, n.sites)).toBe(true);
  n.tick();
  n.reload();
  expect(goalIncoming(n.state, 'x', 'iron')).toBe(1);
  expect(goalReserve([route], 'a', 'iron', n.state)).toBe(0);
  expect(n.unit('b').stock.iron).toBe(3);
  expect(freightDispatch(n.state, [...n.sites, truck], truck).job).toBeUndefined();
  n.line('jk').paused = true;
  expect(goalBelt(n.state, 'a', 'x', 'iron')).toBe(false);
  expect(goalBelt(n.state, 'a', 'x', 'iron', true)).toBe(true);
  n.tick(10);
  n.line('jk').paused = false;
  n.tick(12);
  expect(n.unit('x').stock.iron).toBe(2);
  expect(n.unit('x').goal?.routes[0].amount).toBe(0);
  expect(goalIncoming(n.state, 'x', 'iron')).toBe(0);
  const noGoal = network();
  noGoal.unit('x').stock.iron = 1;
  noGoal.unit('b').stock = { iron: 2 };
  noGoal.state.lines?.push(direct);
  noGoal.tick(16);
  expect(noGoal.unit('x').stock.iron).toBe(2);
  expect(noGoal.unit('b').stock.iron).toBe(2);
});
it.each(['pause', 'full', 'offline'])(
  'holds a %s receiver while releasing the shared trunk for another job',
  (reason) => {
    const n = network();
    n.tick();
    if (reason === 'pause') n.line('kx').paused = true;
    if (reason === 'full') n.unit('x').stock = { regolith: 64 };
    n.tick(42, reason === 'offline' ? 'x' : '');
    n.reload();
    expect(n.unit('y').stock.silicon).toBe(2);
    expect(n.unit('x').stock.iron).toBeUndefined();
    expect(n.unit('a').stock.iron).toBe(5);
    expect(conveyorCargo(n.state, 'kx')).toMatchObject({ item: 'iron', to: 'x' });
    expect(n.state.conveyorParcels).toHaveLength(1);
    n.line('kx').paused = false;
    n.unit('x').recipeId = 'craft_wire';
    n.unit('x').stock = {};
    n.tick(24);
    expect(n.unit('x').stock.iron).toBe(2);
    expect(n.unit('a').stock.iron).toBe(4);
  }
);
it('lands the one old ingredient after a recipe change and feeds the replacement without restoring the old queue', () => {
  const n = network();
  n.tick();
  n.unit('x').recipeId = 'craft_silicon_wafer';
  n.tick(80);
  n.reload();
  expect(n.unit('x').stock).toEqual({ iron: 1, silicon: 2 });
  expect(n.unit('y').stock.silicon).toBe(2);
  expect(n.unit('a').stock.iron).toBe(5);
  expect(n.unit('b').stock.silicon).toBe(2);
  expect(n.state.conveyorParcels).toEqual([]);
  n.tick(40);
  expect(n.unit('x').stock).toEqual({ iron: 1, silicon: 2 });
  expect(n.unit('a').stock.iron).toBe(5);
});
it('finishes an old parcel for an active replacement goal that is still waiting to schedule its batch', () => {
  const n = network();
  n.tick();
  n.unit('x').batches = 0;
  n.unit('x').goal = {
    recipeId: 'craft_silicon_wafer',
    batches: 1,
    remaining: 1,
    routes: [{ from: 'b', to: 'x', item: 'silicon', amount: 2 }],
  };
  n.tick(80);
  n.reload();
  expect(n.unit('x').stock).toEqual({ iron: 1, silicon: 2 });
  expect(n.unit('y').stock.silicon).toBe(2);
  expect(n.unit('a').stock.iron).toBe(5);
  expect(n.state.conveyorParcels).toEqual([]);
});
it('uses fair turns under repeated one-item supply, then honors priority, manual edge filters, Keep, pause, power and recovery', () => {
  const n = network();
  for (const id of ['x', 'y', 'z']) n.site(id).blueprintId = 'storage_depot_01';
  n.unit('a').stock = { iron: 0 };
  n.unit('b').stock = {};
  for (let i = 0; i < 9; i++) {
    n.unit('a').stock.iron++;
    n.tick(12);
    n.reload();
  }
  for (const id of ['x', 'y', 'z']) expect(n.unit(id).stock.iron).toBe(3);
  n.line('ky').split = { priority: 2, weight: 60 };
  n.line('kx').split = { priority: 1, weight: 40 };
  n.line('kz').split = { priority: 2, weight: 0 };
  Object.assign(n.line('jk'), { auto: false, item: 'silicon', reserve: 1 });
  n.unit('a').stock = { iron: 6, silicon: 2 };
  n.tick(2, '', 0);
  n.tick(2, 'a');
  n.state.recovery = {
    'building:a': {
      phase: 'reserved',
      id: 'building:a',
      buildingId: 'a',
      blueprintId: 'storage_depot_01',
      position: { x: 0, y: 0, z: 0 },
      stock: {},
    },
  };
  n.tick(2);
  delete n.state.recovery;
  expect(n.unit('a').stock.silicon).toBe(2);
  n.tick(28);
  expect(n.unit('y').stock.silicon).toBe(1);
  expect(n.unit('a').stock).toEqual({ iron: 6, silicon: 1 });
});
it('respects unknown runtime capabilities and rejects raw processor inputs, protected queued work and dedicated factory inlets', () => {
  const n = network();
  class Receiver extends FixedAutomation {
    availability(_s: ProductionSite, _u: unknown, state: Readonly<ProductionState>) {
      return state.completed.disabled ? 'Locked' : undefined;
    }
  }
  AutomationRegistry.register('custom-network-receiver', new Receiver([], { iron: 1 }));
  try {
    n.site('x').blueprintId = 'custom-network-receiver';
    n.site('a').blueprintId = 'replicator_01';
    Object.assign(n.unit('a'), {
      recipeId: 'craft_wire',
      batches: 1,
      upcoming: [{ recipeId: 'craft_wire', batches: 2 }],
      stock: { iron: 6, regolith: 8 },
    });
    n.unit('b').stock = {};
    n.tick(16);
    expect(n.unit('a').stock.iron).toBe(6);
    n.unit('a').produced = { iron: 1 };
    n.tick(16);
    expect(n.unit('a').stock.iron).toBe(6);
    n.unit('a').stock.iron = 7;
    n.state.completed.disabled = 1;
    n.tick(16);
    expect(n.unit('a').stock.iron).toBe(7);
    n.state.completed.disabled = 0;
    n.tick(16);
    expect(n.unit('x').stock).toEqual({ iron: 1 });
    expect(n.unit('a').stock).toEqual({ iron: 6, regolith: 8 });
    n.site('y').blueprintId = 'industrial_factory_01';
    n.site('y').factoryLayout = 1;
    Object.assign(n.unit('y'), {
      bays: [{ kind: 'mill', recipeId: 'craft_silicon_wafer', batches: 1, received: {} }],
      belts: [{ from: 1, to: 0, item: 'silicon' }],
    });
    n.unit('b').stock = { silicon: 5 };
    n.tick(24);
    expect(n.unit('y').stock).toEqual({});
    expect(n.unit('b').stock.silicon).toBe(5);
  } finally {
    AutomationRegistry.unregister('custom-network-receiver');
  }
});
it('charges grid and factory motors for real spans and holds an unpowered factory order', () => {
  const n = network();
  const factory = n.site('x');
  factory.blueprintId = 'industrial_factory_01';
  factory.factoryLayout = 1;
  const energy = dispatchFactoryEnergy(n.state, n.sites, {});
  expect(n.unit('x').meter?.demandKw).toBe(1);
  expect(energy.line('kx')).toBe(false);
  expect(
    computePowerGridStats(n.sites, {}, undefined, n.state.lines, n.state).totalDemandKw
  ).toBeGreaterThanOrEqual(7);
  advanceTransfers(n.state, n.live, () => 1, 1, energy);
  expect(n.unit('a').stock.iron).toBe(6);
});
it('credits standing storage goals on pickup, with no second dispatch or delivery to another depot', () => {
  const n = network();
  n.site('a').blueprintId = 'replicator_01';
  n.site('x').blueprintId = 'storage_depot_01';
  n.site('z').blueprintId = 'storage_depot_01';
  const storage = { id: 'x', target: 1 };
  const route = { from: 'a', to: 'x', item: 'wire', amount: 1 };
  Object.assign(n.unit('a'), {
    recipeId: 'craft_wire',
    stock: { wire: 4 },
    goal: { recipeId: 'craft_wire', batches: 1, remaining: 1, storage, routes: [route] },
  });
  n.unit('b').stock = {};
  n.tick(3);
  expect(storageBalance(n.state, storage, 'wire')).toMatchObject({
    incoming: 1,
    needed: 0,
    stored: 0,
  });
  n.tick(30);
  expect(n.unit('x').stock.wire).toBe(1);
  expect(n.unit('a').stock.wire).toBe(3);
  expect(n.unit('z').stock).toEqual({});
});
it('fails closed on duplicate span occupancy, loops, damaged progress or fake junction inventory', () => {
  const n = network();
  n.tick();
  const parcel = n.state.conveyorParcels?.[0];
  if (!parcel) throw Error('No cargo dispatched');
  for (const invalid of [
    [parcel, parcel],
    [{ ...parcel, id: '' }],
    [parcel, { ...parcel, from: 'b', to: 'y', path: ['bj', 'jk', 'ky'], leg: 2 }],
    [{ ...parcel, path: ['aj', 'jk', 'kj', 'jk', 'kx'] }],
    [{ ...parcel, progress: 1.3 }],
  ])
    expect(() => restoreProduction({ ...n.state, conveyorParcels: invalid })).toThrow(/conveyor/);
  n.unit('k');
  expect(() => n.reload()).toThrow(/conveyor/);
});

it('honors a weighted split over repeated pickups and spills past a paused outlet', () => {
  const n = network();
  for (const id of ['x', 'y']) n.site(id).blueprintId = 'storage_depot_01';
  n.unit('b').stock = {};
  n.unit('a').stock = { iron: 12 };
  n.line('kx').split = { weight: 75, priority: 1 };
  n.line('ky').split = { weight: 25, priority: 1 };
  n.tick(150);
  expect(n.unit('x').stock.iron).toBe(9);
  expect(n.unit('y').stock.iron).toBe(3);
  n.line('kx').paused = true;
  n.unit('a').stock.iron = 2;
  n.tick(24);
  expect(n.unit('y').stock.iron).toBe(5);
});

function tree() {
  const n = network();
  for (const id of ['x', 'y', 'z']) n.site(id).blueprintId = 'storage_depot_01';
  n.unit('b').stock = {};
  n.unit('a').stock = { iron: 0 };
  n.state.lines = [edge('a', 'j'), edge('j', 'x'), edge('j', 'k'), edge('k', 'y'), edge('k', 'z')];
  for (const id of ['jx', 'jk', 'ky', 'kz']) n.line(id).split = { priority: 1, weight: 50 };
  return n;
}

it('counts service at each physical fork regardless of how many sinks its child feeds', () => {
  const n = tree();
  delete n.line('ky').split;
  delete n.line('kz').split;
  for (let i = 0; i < 12; i++) {
    n.unit('a').stock.iron++;
    n.tick(12);
    n.reload();
  }
  expect(['x', 'y', 'z'].map((id) => n.unit(id).stock.iron)).toEqual([6, 3, 3]);
  n.line('jx').split = { priority: 1, weight: 25 };
  n.line('jk').split = { priority: 1, weight: 75 };
  for (let i = 0; i < 8; i++) {
    n.unit('a').stock.iron++;
    n.tick(12);
    n.reload();
  }
  expect(['x', 'y', 'z'].map((id) => n.unit(id).stock.iron)).toEqual([8, 6, 6]);
});

it('honors the upstream winner before resolving conflicting downstream priorities', () => {
  const n = tree();
  n.line('jk').split = { priority: 2, weight: 50 };
  n.line('ky').split = { priority: 0, weight: 50 };
  n.line('kz').split = { priority: 0, weight: 50 };
  n.unit('a').stock.iron = 1;
  n.tick();
  expect(n.state.conveyorParcels?.[0].path).toEqual(['aj', 'jk', 'ky']);
});

function diamond(reverse: boolean) {
  const n = network();
  for (const id of ['p', 'q'])
    n.state.conveyorJunctions?.push({
      id,
      globalPosition: { x: 8, y: 0.29, z: id === 'p' ? 4 : -4 },
    });
  n.state.lines = [
    edge('a', 'j'),
    edge('j', 'p'),
    edge('j', 'q'),
    edge('p', 'k'),
    edge('q', 'k'),
    edge('k', 'x'),
    edge('k', 'j'),
  ];
  if (reverse) n.state.lines.reverse();
  n.line('jp').split = { priority: 1, weight: 50 };
  n.line('jq').split = { priority: 2, weight: 50 };
  n.unit('a').stock = { iron: 1 };
  return n;
}

it.each([false, true])(
  'preserves both paths through a reconvergence, priority, Keep and picker demand in reverse=%s',
  (reverse) => {
    const n = diamond(reverse);
    for (const id of ['jp', 'jq', 'pk', 'qk'])
      expect(spanDemand(n.state, n.sites, n.line(id), 'iron')).toBe(2);
    const paths = conveyorPaths(n.state, 'a', 'iron');
    expect(paths).toHaveLength(2);
    expect(paths.every((path) => path.length === 4)).toBe(true);
    n.line('qk').reserve = 1;
    expect(planConveyors(n.state, n.live, () => 1, 1).loads[0].path).toEqual([
      'aj',
      'jp',
      'pk',
      'kx',
    ]);
    n.line('qk').reserve = 0;
    n.tick();
    expect(n.state.conveyorParcels?.[0].path).toEqual(['aj', 'jq', 'qk', 'kx']);
  }
);

it.each([false, true])(
  'retains an eligible fully manual alternative to an ineligible Auto path in reverse=%s',
  (reverse) => {
    const n = diamond(reverse);
    n.site('a').blueprintId = 'replicator_01';
    n.site('x').blueprintId = 'storage_depot_01';
    for (const line of n.state.lines ?? []) {
      line.auto = line.id === 'pk';
      delete line.split;
    }
    n.line('jq').reserve = 1;
    n.tick();
    expect(n.state.conveyorParcels ?? []).toHaveLength(0);
    n.line('jq').reserve = 0;
    n.tick();
    expect(n.state.conveyorParcels?.[0]).toMatchObject({
      path: ['aj', 'jq', 'qk', 'kx'],
      auto: false,
    });
    n.tick(16);
    expect(n.unit('x').stock.iron).toBe(1);
    expect(n.unit('a').stock.iron).toBe(0);
  }
);

it('releases a configured fork when external delivery fills an in-flight standing target', () => {
  const n = network();
  n.site('a').blueprintId = 'replicator_01';
  n.site('x').blueprintId = 'storage_depot_01';
  const storage = { id: 'x', target: 1 };
  const route = { from: 'a', to: 'x', item: 'wire', amount: 1 };
  Object.assign(n.unit('a'), {
    recipeId: 'craft_wire',
    stock: { wire: 1 },
    goal: { recipeId: 'craft_wire', batches: 1, remaining: 1, storage, routes: [route] },
  });
  n.line('kx').split = { priority: 1, weight: 50 };
  n.line('ky').split = { priority: 2, weight: 50 };
  n.unit('b').stock = {};
  n.tick();
  n.unit('x').stock.wire = 1;
  n.tick(12);
  n.reload();
  expect(conveyorCargo(n.state, 'kx')).toMatchObject({ item: 'wire', progress: 1 });
  n.unit('b').stock = { silicon: 1 };
  const projection = planConveyors(n.state, n.live, () => 1, 1);
  expect(projection.meters.get('kx')).toMatchObject({ status: 'Input supplied', drive: 0 });
  expect(projection.loads[0]?.path).toEqual(['bj', 'jk', 'ky']);
  n.tick(12);
  expect(n.unit('y').stock.silicon).toBe(1);
  expect(n.unit('x').stock.wire).toBe(1);
  expect(n.state.conveyorParcels).toHaveLength(1);
  n.unit('x').stock.wire = 0;
  n.tick();
  expect(n.unit('x').stock.wire).toBe(1);
  expect(n.state.conveyorParcels).toHaveLength(0);
});

it('pays mixed direct and shared turns only at settlement or pickup across reload', () => {
  const n = tree();
  n.state.lines = [edge('a', 'x'), edge('a', 'j'), edge('j', 'y')];
  n.line('ax').split = { priority: 1, weight: 25 };
  n.line('aj').split = { priority: 1, weight: 75 };
  for (let i = 0; i < 12; i++) {
    n.unit('a').stock.iron++;
    n.tick();
    n.reload();
    n.tick(7);
    expect(n.unit('a').stock.iron).toBe(0);
    expect(n.state.conveyorParcels ?? []).toHaveLength(0);
  }
  expect(n.unit('x').stock.iron).toBe(3);
  expect(n.unit('y').stock.iron).toBe(9);
});

it('retains choices in a long chain of diamonds without walking exponentially many routes', () => {
  const n = tree();
  n.state.lines = [edge('a', 'j')];
  let at = 'j';
  const preferred = ['aj'];
  for (let i = 0; i < 16; i++) {
    const nodes = ['l' + i, 'r' + i, 'm' + i];
    const [left, right, merge] = nodes;
    for (const id of nodes)
      n.state.conveyorJunctions?.push({ id, globalPosition: { x: i, y: 1, z: 0 } });
    const fast = edge(at, right);
    fast.split = { priority: 2, weight: 50 };
    const slow = edge(at, left);
    slow.split = { priority: 1, weight: 50 };
    n.state.lines.push(slow, fast, edge(left, merge), edge(right, merge));
    preferred.push(fast.id, right + merge);
    at = merge;
  }
  n.state.lines.push(edge(at, 'x'));
  preferred.push(at + 'x');
  const paths = conveyorPaths(n.state, 'a', 'iron');
  expect(paths.length).toBeLessThanOrEqual(n.state.lines.length);
  expect(new Set(paths.flat().map((line) => line.id)).size).toBe(n.state.lines.length);
  n.unit('a').stock.iron = 1;
  n.tick();
  expect(n.state.conveyorParcels?.[0].path).toEqual(preferred);
});

it('alternates separate manual and Auto forks competing for scarce upstream cargo', () => {
  const n = tree();
  n.state.lines = [edge('a', 'j'), edge('j', 'x'), edge('j', 'y')];
  n.line('jx').auto = false;
  for (let i = 0; i < 6; i++) {
    n.unit('a').stock.iron++;
    n.tick(8);
    n.reload();
  }
  expect(n.unit('x').stock.iron).toBe(3);
  expect(n.unit('y').stock.iron).toBe(3);
});

it('keeps a direct outlet on its factory pack during a grid outage after a sibling is tapped', () => {
  const n = tree();
  Object.assign(n.site('a'), { blueprintId: 'industrial_factory_01', factoryLayout: 1 });
  const factory = n.unit('a');
  Object.assign(factory, { stock: { iron: 3 }, produced: { iron: 3 } });
  const direct = edge('a', 'x');
  direct.split = { priority: 2, weight: 50 };
  const sibling = edge('a', 'y');
  sibling.split = { priority: 1, weight: 50 };
  // An ordinary motor needs grid power even before the tap.
  n.state.lines = [direct, sibling, edge('b', 'z')];
  dispatchFactoryEnergy(n.state, n.sites, {});
  if (!factory.meter) throw Error('Missing factory pack');
  factory.meter.chargeKwh = 17 / 3600;
  function step(disabled: Record<string, boolean> = {}) {
    const allocation = dispatchFactoryEnergy(n.state, n.sites, disabled);
    const grid = allocation.gridEfficiency;
    const power = productionPower(disabled, grid, allocation);
    expect(grid).toBe(0);
    expect(power(n.site('x'))).toBe(0);
    advanceTransfers(n.state, n.live, power, grid, allocation);
    return allocation.line(direct.id);
  }
  for (let i = 0; i < 4; i++) expect(step()).toBe(true);
  expect(n.unit('x').stock.iron).toBe(1);
  n.state.lines = [direct, { ...sibling, to: 'j' }, edge('j', 'y'), edge('j', 'z')];
  expect(step({ x: true })).toBe(false);
  expect(direct.progress).toBe(0);
  for (let i = 0; i < 4; i++) expect(step()).toBe(true);
  expect(n.unit('x').stock.iron).toBe(2);
  expect(factory.meter.chargeKwh).toBeCloseTo(0, 10);
  expect(factory.meter.usedKwh).toBeCloseTo(17 / 3600, 10);
  for (let i = 0; i < 4; i++) expect(step()).toBe(false);
  expect(direct.progress).toBe(0);
  expect(factory.stock.iron).toBe(1);
  expect(n.state.conveyorParcels ?? []).toHaveLength(0);
});

it.each(['iron', 'water'])(
  'reserves the last depot slot for a loaded %s rover across reload',
  (itemId) => {
    const n = network();
    n.site('x').blueprintId = 'storage_depot_01';
    n.state.lines = [edge('a', 'j'), edge('j', 'x'), edge('b', 'x')];
    n.unit('a').stock = { iron: 2 };
    n.unit('b').stock = { iron: 2 };
    n.unit('x').stock = { wire: 239 };
    n.line('bx').progress = 3;
    Object.assign(n.unit('truck'), {
      destinationId: 'x',
      cargo: { itemId, quantity: 1, remaining: 0 },
    });
    n.reload();
    n.tick(10);
    expect(n.unit('x').stock).toEqual({ wire: 239 });
    expect(n.unit('a').stock.iron).toBe(2);
    expect(n.unit('b').stock.iron).toBe(2);
    expect(n.state.conveyorParcels ?? []).toHaveLength(0);
    n.unit('x').stock.wire--;
    n.tick(8);
    expect(n.unit('x').stock).toEqual({ wire: 238, iron: 1 });
    expect(n.unit('a').stock.iron).toBe(1);
    expect(n.unit('b').stock.iron).toBe(2);
  }
);

function startRoverWithParcelInTransit(n: ReturnType<typeof network>, itemId: string) {
  const sites = [site('truck', 'hauler_01'), n.site('a'), n.site('b'), n.site('x')];
  sites.forEach((s, i) => (s.position.x = i * 12));
  n.tick();
  expect(n.state.conveyorParcels).toHaveLength(1);
  n.line('jx').paused = true;
  Object.assign(n.unit('truck'), { sourceId: 'b', destinationId: 'x', itemId });
  return (seconds: number) => {
    for (let i = 0; i < seconds; i++)
      advanceProduction(
        n.state,
        sites,
        () => 1,
        {},
        {
          engineOrigin: { x: 0, z: 0 },
          ground: { sample: () => 0, obstacles: [] },
        }
      );
  };
}

it.each(['iron', 'water'])(
  'a parcel reserves the last slot before manual %s pickup, including reload and unload',
  (itemId) => {
    const n = network();
    n.site('x').blueprintId = 'storage_depot_01';
    n.state.lines = [edge('a', 'j'), edge('j', 'x')];
    n.unit('a').stock = { iron: 1 };
    n.unit('b').stock = { [itemId]: 3 };
    n.unit('x').stock = { wire: 239 };
    const run = startRoverWithParcelInTransit(n, itemId);
    n.reload();
    run(45);
    expect(n.unit('truck').status).toMatch(/full/);
    expect(n.unit('truck').cargo).toBeUndefined();
    expect(n.unit('b').stock[itemId]).toBe(3);
    n.unit('x').stock.wire -= 2;
    run(1);
    expect(n.unit('truck').cargo?.quantity).toBe(2);
    n.reload();
    run(45);
    expect(n.unit('truck').cargo).toBeUndefined();
    expect(n.unit('x').stock[itemId]).toBe(2);
    n.line('jx').paused = false;
    run(6);
    expect(n.unit('x').stock.iron).toBe(itemId === 'iron' ? 3 : 1);
    expect(n.state.conveyorParcels).toHaveLength(0);
  }
);

function methaneTank(oxygen = 0) {
  const n = network();
  n.site('x').blueprintId = 'methane_generator_01';
  delete n.unit('x').recipeId;
  n.unit('x').batches = 0;
  n.unit('x').stock = { methane: 19, oxygen };
  n.unit('a').stock = { methane: 1 };
  n.unit('b').stock = { methane: 1 };
  const manual = (from: string, to: string) => ({
    ...edge(from, to),
    auto: false,
    item: 'methane',
  });
  n.state.lines = [manual('a', 'j'), manual('j', 'x')];
  return { n, manual };
}

it('reserves the last fuel slot across disjoint manual paths in one dispatch', () => {
  const { n, manual } = methaneTank();
  n.state.lines?.push(manual('b', 'k'), manual('k', 'x'));
  n.tick();
  expect(n.state.conveyorParcels).toHaveLength(1);
  expect(n.unit('a').stock.methane + n.unit('b').stock.methane).toBe(1);
  n.reload();
  n.tick(12);
  expect(n.unit('x').stock.methane).toBe(20);
  expect(n.state.conveyorParcels).toHaveLength(0);
});

it('a loaded rover reserves methane while leaving the final oxygen slot free', () => {
  const { n, manual } = methaneTank(39);
  Object.assign(n.unit('truck'), {
    destinationId: 'x',
    cargo: { itemId: 'methane', quantity: 1, remaining: 0 },
  });
  n.unit('b').stock = { oxygen: 1 };
  n.state.lines?.push(
    { ...manual('b', 'k'), item: 'oxygen' },
    { ...manual('k', 'x'), item: 'oxygen' }
  );
  n.reload();
  n.tick(12);
  expect(n.unit('x').stock).toEqual({ methane: 19, oxygen: 40 });
  expect(n.unit('a').stock.methane).toBe(1);
  expect(n.unit('b').stock.oxygen).toBe(0);
});

it.each(['pipe', 'belt'] as const)(
  'a direct %s cannot take the methane reserved by a shared pickup on the same tick',
  (kind) => {
    const { n, manual } = methaneTank();
    const direct: SiteLine = { ...manual('b', 'x'), kind, progress: 3 };
    if (kind === 'pipe') {
      delete direct.auto;
      delete direct.fromPort;
      delete direct.toPort;
      delete direct.surveyLength;
    }
    n.state.lines?.push(direct);
    n.reload();
    n.tick();
    expect(n.state.conveyorParcels).toHaveLength(1);
    expect(n.unit('b').stock.methane).toBe(1);
    expect(n.unit('x').stock.methane).toBe(19);
    n.reload();
    n.tick(12);
    expect(n.state.conveyorParcels).toHaveLength(0);
    expect(n.unit('x').stock.methane).toBe(20);
    n.unit('x').stock.methane--;
    n.tick(4);
    expect(n.unit('b').stock.methane).toBe(0);
    expect(n.unit('x').stock.methane).toBe(20);
  }
);

it.each([0, 40])(
  'a manual rover respects methane reservations with %i oxygen and unloads its own cargo',
  (oxygen) => {
    const { n } = methaneTank(oxygen);
    const run = startRoverWithParcelInTransit(n, 'methane');
    n.reload();
    run(45);
    expect(n.unit('truck').status).toMatch(/full/);
    expect(n.unit('b').stock.methane).toBe(1);
    n.unit('x').stock.methane--;
    run(1);
    expect(n.unit('truck').cargo?.quantity).toBe(1);
    n.reload();
    run(45);
    expect(n.unit('truck').cargo).toBeUndefined();
    expect(n.unit('x').stock.methane).toBe(19);
    n.line('jx').paused = false;
    run(8);
    expect(n.unit('x').stock.methane).toBe(20);
    expect(n.state.conveyorParcels).toHaveLength(0);
  }
);

it.each([
  [1, false, 1, 1],
  [1, true, 1, 1],
  [5, false, 1, 3],
  [5, true, 1, 2],
  [5, false, 0.75, 4],
  [6, false, 1, 3],
  [12, true, 1, 3],
  [12, false, 1, 6],
] as const)(
  'span at %im, fast=%s, grid=%f takes %i ticks then releases the slot',
  async (surveyLength, fast, grid, ticks) => {
    const { conveyorRate } = await import('@/views/gui/ConveyorRates');
    const n = network();
    const first = { ...edge('a', 'j'), surveyLength, fast };
    n.site('x').blueprintId = 'storage_depot_01';
    n.state.lines = [first, { ...edge('j', 'x'), surveyLength: 1, fast: true }];
    n.unit('a').stock = { iron: 3 };
    n.tick(1, '', 0);
    expect(conveyorRate(0, first)).toBe(0);
    expect(n.unit('a').stock.iron).toBe(3);
    n.tick(ticks, '', grid);
    expect(n.state.conveyorParcels?.[0].leg).toBe(1);
    expect(n.unit('x').stock.iron).toBeUndefined();
    expect(conveyorRate(grid * (fast ? 2 : 1), first)).toBe(60 / ticks);
    n.tick(1, '', grid);
    expect(n.unit('x').stock.iron).toBe(1);
    expect(n.unit('a').stock.iron).toBe(2); // Next outlet is still reserved at dispatch.
    n.tick(1, '', grid);
    expect(n.unit('a').stock.iron).toBe(1);
  }
);

it('restores only the original factory buffer after an unknown receiver closes permanently', async () => {
  const { returnStrandedCargo } = await import('@/models/machines/ConveyorRouting');
  let lost = false;
  class Receiver extends FixedAutomation {
    permanentClosure() {
      return lost ? 'Terminal closed' : undefined;
    }
  }
  const blueprint = 'temporary-recovery-test';
  AutomationRegistry.register(blueprint, new Receiver([], { iron: 1 }));
  try {
    const n = network();
    n.site('x').blueprintId = blueprint;
    n.site('a').blueprintId = 'industrial_factory_01';
    const factory = n.unit('a');
    factory.stock = { iron: 1 };
    factory.produced = { iron: 1 };
    n.state.lines = [edge('a', 'j'), edge('j', 'x')];
    n.tick();
    const parcel = n.state.conveyorParcels?.[0];
    if (!parcel) throw Error('No load');
    lost = true;
    const recover = () => returnStrandedCargo(n.state, n.sites, parcel);
    expect(() => returnStrandedCargo(n.state, [n.site('x')], parcel)).toThrow(/unavailable/);
    factory.stock.wire = 191;
    factory.belts = [{ from: 0, to: -1, item: 'wire', cargo: { quantity: 1, progress: 0 } }];
    expect(recover).toThrow(/space/);
    expect(factory.stock.iron).toBe(0);
    factory.stock.wire--;
    recover();
    expect(factory.stock).toEqual({ iron: 1, wire: 190 });
    expect(factory.produced.iron).toBe(1);
    expect(factory.belts[0].cargo?.quantity).toBe(1);
    expect(n.state.conveyorParcels).toHaveLength(0);
  } finally {
    AutomationRegistry.unregister(blueprint);
  }
});

it('a direct timer carries excess drive and cannot spend the final slot before a loaded rover', () => {
  const n = network();
  n.site('x').blueprintId = 'storage_depot_01';
  const direct = { ...edge('a', 'x'), progress: 3.75 };
  n.state.lines = [direct];
  n.unit('x').stock = { wire: 239 };
  n.unit('a').stock = { iron: 2 };
  Object.assign(n.unit('truck'), {
    destinationId: 'x',
    cargo: { itemId: 'water', quantity: 1, remaining: 0 },
  });
  n.tick();
  expect(direct.progress).toBe(3.75);
  expect(n.unit('a').stock.iron).toBe(2);
  n.unit('x').stock.wire--;
  n.tick();
  expect(direct.progress).toBeCloseTo(0.75);
  expect(n.unit('x').stock.iron).toBe(1);
  expect(n.unit('a').stock.iron).toBe(1);
});
