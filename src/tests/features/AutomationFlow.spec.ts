import '@/stores/terrainStore';
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { it, expect } from 'vitest';
import { DOME, GLASSHOUSE, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { automationFlow, missingInputs, type FlowContext } from '@/models/machines/AutomationFlow';
import { connectionReadout } from '@/models/machines/ConnectionReadout';
import { AIR_TERMINAL } from '@/models/machines/PlanetIndustry';
import {
  newProduction,
  unitFor,
  advanceProduction,
  recipeInputs,
} from '@/models/machines/Production';
import { routeWater, EXTRACTOR, TANK, PIPE, FARM } from '@/models/machines/Irrigation';
import { waterSpans } from '@/models/machines/WaterSpans';
import { routeSignals } from '@/services/RouteSignals';
import { blockedFlowHint } from '@/models/machines/ConnectionReadout';
import type { SiteLine } from '@/models/building/SitePlan';

function requiredReading<T>(value: T | undefined) {
  if (!value) throw Error('Expected a flow reading');
  return value;
}

const site = (id: string, blueprintId: string, x = 0) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
});
const line = (kind: SiteLine['kind'] = 'belt', from = 'src', to = 'dst'): SiteLine => ({
  id: from + '-' + to,
  kind,
  from,
  to,
  item: 'regolith',
  bends: [],
  reserve: 1,
  paused: false,
  fast: false,
  sections: 2,
  progress: 0,
});
const setup = () => {
  const data = newProduction(),
    belt = line();
  const source = unitFor(data, 'src'),
    dest = unitFor(data, 'dst');
  dest.recipeId = 'refine_iron';
  // Exercise exactly three inbound belt deliveries independently of recipe tuning.
  dest.stock = recipeInputs(dest.recipeId);
  dest.stock.regolith -= 3;
  dest.batches = 1;
  source.stock.regolith = 7;
  data.lines = [belt];
  const ctx: FlowContext = {
    sites: [site('src', 'storage_depot_01'), site('dst', 'refinery_01', 12)],
    data,
    disabled: {},
    circuits: new Map(),
    stored: {},
    efficiency: 1,
    level: 1,
  };
  return {
    ctx,
    belt,
    source,
    dest,
    read: () => automationFlow(ctx),
    route: () => automationFlow(ctx).lines.get(belt.id),
  };
};
it('names the resource in a standalone reading and omits the repetition beside a belt name', () => {
  const { source, belt, route } = setup();
  source.stock.regolith = belt.reserve;
  source.status = 'Collecting regolith';
  expect(route()).toMatchObject({
    state: 'ready',
    label: 'Collecting Regolith',
    compact: { label: 'Collecting', detail: 'Waiting for the next extraction' },
  });
});

it('distinguishes a lab waiting for full power from a disabled lab', () => {
  const { ctx, read } = setup();
  ctx.sites = [site('lab', 'biology_lab_01')];
  const lab = unitFor(ctx.data, 'lab');
  lab.status = 'Paused · enable and restore power';
  ctx.efficiency = 0.7;
  const signal = () => read().machines.get('lab');
  expect(signal()).toMatchObject({
    state: 'blocked',
    label: 'Full power required',
    detail: 'Add generation or reduce power demand.',
  });
  ctx.disabled.lab = true;
  expect(signal()).toMatchObject({ state: 'paused', label: 'Standby' });
  ctx.disabled.lab = false;
  ctx.siteEfficiency = new Map([['lab', 1]]);
  lab.status = 'Waiting for a rested, housed colonist';
  expect(signal()?.detail).toBe(lab.status);
});

it('explains a blocked line at both endpoints, follows the recipe shortage and clears on repair', () => {
  const { ctx, belt, read } = setup();
  ctx.disabled.src = true;
  const hint = (id: string) => {
    const flow = read();
    const problems = [
      {
        id: belt.id,
        title: 'Regolith belt',
        signal: flow.lines.get(belt.id)!,
        line: belt,
        endpoints: 'Store → Mill',
      },
      { id: 'dst', title: 'Mill', signal: flow.machines.get('dst')! },
    ].filter((e) => e.signal.state === 'blocked');
    return blockedFlowHint(id, problems, (key) => (key === 'src' ? 'Store' : 'Mill'), ctx.disabled);
  };
  expect(hint('src')).toEqual(hint(belt.id));
  expect(hint('src')).toMatchObject({
    label: 'Regolith belt · Source off',
    context: 'Store → Mill',
    detail: 'Enable Store.',
  });
  expect(hint('src')?.missing).toBeUndefined();
  expect(hint('dst')).toMatchObject({
    label: 'Need 3 Regolith',
    missing: [{ itemId: 'regolith', quantity: 3 }],
    detail: 'Enable Store.',
    more: 0,
  });
  expect(hint('unrelated')).toBeUndefined();
  ctx.disabled.src = false;
  expect(hint('src')).toBeUndefined();
  // The feed restarts first. Its order is still short until supplies move.
  expect(hint('dst')?.detail).toContain('Starting');
  for (let i = 0; i < 12; i++) advanceProduction(ctx.data, ctx.sites, () => 1, {});
  expect(hint('dst')).toBeUndefined();
  belt.paused = true;
  expect(hint('src')).toBeUndefined();
});

it('shows only outstanding next-batch inputs without expanding the one-item load action', () => {
  const { ctx, dest, read } = setup();
  dest.batches = 8;
  delete dest.stock.water;
  const signal = () => requiredReading(read().machines.get('dst'));
  const regolith = { itemId: 'regolith', quantity: 3 };
  const water = { itemId: 'water', quantity: 1 };
  expect(signal().need).toEqual(regolith);
  expect(missingInputs(signal())).toEqual([regolith, water]);
  dest.stock.regolith += 3;
  expect(missingInputs(signal())).toEqual([water]);
  ctx.disabled.dst = true;
  expect(missingInputs(signal())).toBeUndefined();
  ctx.disabled.dst = false;
  dest.stock.water = 1;
  expect(missingInputs(signal())).toBeUndefined();
});

it('reports dedicated inlet shortages separately from shared stock and conveyor faults', () => {
  const { ctx, dest, read } = setup();
  ctx.sites = [site('dst', 'industrial_factory_01')];
  const received = { regolith: 1 };
  dest.bays = [{ kind: 'mill', recipeId: 'mix_concrete', batches: 2, progress: 0, received }];
  dest.stock = { regolith: 12 };
  dest.belts = [{ from: -1, to: 0, item: 'regolith' }];
  const signal = () => requiredReading(read().machines.get('dst'));
  expect(missingInputs(signal())).toEqual([
    { itemId: 'regolith', quantity: 2 },
    { itemId: 'water', quantity: 1 },
  ]);
  dest.belts[0].off = true;
  expect(signal().label).toBe('Bay 1 · Belt off');
  expect(missingInputs(signal())).toBeUndefined();
  dest.belts[0].off = false;
  dest.belts[0].cargo = { progress: 0.5, quantity: 2 };
  expect(missingInputs(signal())).toBeUndefined();
});

it('only identifies routed supplies when the route is out of the requested resource', () => {
  const { belt, source, route } = setup();
  const inputs = () => missingInputs(requiredReading(route()));
  source.stock = {};
  expect(inputs()).toBeUndefined(); // Held by the pickup reserve.
  belt.reserve = 0;
  expect(inputs()).toEqual([{ itemId: 'regolith' }]);
  belt.kind = 'pipe';
  belt.status = 'Need 1 L';
  expect(inputs()).toEqual([{ itemId: 'water' }]);
  belt.status = 'Buffer full';
  expect(inputs()).toBeUndefined();
  belt.item = 'oxygen';
  belt.status = 'Waiting for oxygen';
  expect(inputs()).toEqual([{ itemId: 'oxygen' }]);
  belt.status = 'Destination full';
  expect(inputs()).toBeUndefined();
});

it('presents soil and water as alternatives only where the bed accepts both', () => {
  const { ctx, dest, read } = setup();
  ctx.sites = [site('dst', DOME)];
  ctx.data.biology = newBiosphere();
  ctx.data.biology.beds.dst = { ...newHabitat('dst'), growth: 1, nutrients: 0 };
  dest.stock = {};
  const signal = () => requiredReading(read().machines.get('dst'));
  expect(missingInputs(signal())).toEqual([
    { itemId: 'soil', quantity: 1 },
    { itemId: 'water', quantity: 1, alternative: true },
  ]);
  dest.stock.water = 1;
  expect(missingInputs(signal())).toBeUndefined();
  ctx.sites[0].blueprintId = GLASSHOUSE;
  dest.status = 'Add soil for plant growth';
  expect(missingInputs(signal())).toEqual([{ itemId: 'soil', quantity: 1 }]);
});

it('traces an actual stalled recipe and follows powered progress without changing anything', () => {
  const { ctx, belt, read, route } = setup();
  ctx.disabled.src = true;
  expect(read().machines.get('dst')).toMatchObject({
    state: 'blocked',
    follow: belt.id,
    label: 'Need 3 Regolith',
  });
  expect(route()).toMatchObject({ state: 'blocked', follow: 'src', label: 'Source off' });
  ctx.disabled.src = false;
  for (let i = 0; i < 12; i++) advanceProduction(ctx.data, ctx.sites, () => 1, {});
  const snapshot = JSON.stringify(ctx.data);
  expect(route()?.state).toBe('running');
  expect(read().machines.get('dst')).toMatchObject({ state: 'running', progress: 0.05 });
  expect(JSON.stringify(ctx.data)).toBe(snapshot);
});
it('distinguishes disabled, reserved, unpowered, paused and full routes from stale moving status', () => {
  const { ctx, belt, source, dest, route } = setup();
  belt.status = 'Moving';
  source.stock.regolith = 1;
  expect(route()).toMatchObject({ follow: 'src', label: 'Reserve 1' });
  source.stock.regolith = 6;
  dest.stock = { iron: 64 };
  expect(route()).toMatchObject({ follow: 'dst', label: 'Destination full' });
  ctx.efficiency = 0;
  expect(route()?.label).toBe('No grid power');
  belt.paused = true;
  expect(route()?.state).toBe('paused');
  belt.paused = false;
  ctx.disabled.dst = true;
  expect(route()?.label).toBe('Destination off');
});
it('shows the bay short of materials when two orders compete for the last batch', () => {
  const { ctx, dest, read } = setup();
  ctx.sites = [site('dst', 'industrial_factory_01')];
  const batch = recipeInputs('refine_iron');
  dest.stock = { ...batch };
  Object.assign(dest, {
    bays: [
      null,
      ...[1, 2].map(() => ({ recipeId: 'refine_iron', batches: 1, progress: 2, kind: 'mill' })),
    ],
    recipeId: undefined,
    batches: 0,
  });
  expect(read().machines.get('dst')).toMatchObject({
    state: 'blocked',
    label: 'Bay 3 · Need ' + batch.regolith + ' Regolith',
  });
  expect(dest.stock).toEqual(batch);
  for (const id of Object.keys(batch)) dest.stock[id] *= 2;
  expect(read().machines.get('dst')?.label).toBe('2 running');
  ctx.efficiency = 0;
  expect(read().machines.get('dst')?.label).toBe('No grid power');
});
it('follows occupied rover cargo to its full destination', () => {
  const { ctx, read } = setup();
  const rover = site('truck', 'hauler_01');
  ctx.sites = [...ctx.sites, rover];
  Object.assign(unitFor(ctx.data, rover.id), {
    status: 'Cargo held · delivery buffer full',
    cargo: { itemId: 'iron_ore', quantity: 4, remaining: 0 },
    sourceId: 'src',
    destinationId: 'dst',
    energyWh: 50,
  });
  expect(read().machines.get('truck')).toMatchObject({
    state: 'blocked',
    follow: 'dst',
    detail: expect.stringContaining('4 Iron Ore · 25% battery'),
  });
});
it('computes signed branch flow instead of lighting every pipe in an active network', () => {
  const pump = site('p', EXTRACTOR),
    joint = site('j', PIPE, 10),
    tank = site('t', TANK, 20),
    farm = site('f', FARM, 21),
    dead = site('d', PIPE, 36);
  const sites = [pump, joint, tank, farm, dead];
  const lines = [
    line('pipe', 'j', 'p'),
    line('pipe', 'j', 't'),
    line('pipe', 't', 'f'),
    line('pipe', 't', 'd'),
  ];
  const water = (disabled: Record<string, boolean>, fill: number) =>
    waterSpans(
      routeWater(sites, disabled, 1, {}, { t: fill }, 1, true, {}, undefined, {}, 2, lines)
    );
  const supplied = water({}, 0);
  expect(supplied('j', 'p')).toBeCloseTo(-6);
  expect(supplied('j', 't')).toBeCloseTo(6);
  expect(supplied('t', 'f')).toBeCloseTo(1);
  expect(supplied('t', 'd')).toBe(0);
  const backup = water({ p: true }, 3);
  expect(backup('j', 't')).toBe(0);
  expect(backup('t', 'f')).toBeCloseTo(1);
  expect(water({ p: true }, 0)('t', 'f')).toBe(0);
});
it('reuses the same 3D indicator across rebases and removes it on stop', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const marks = routeSignals(scene),
      belt = line(),
      path = [Vector3.Zero(), new Vector3(2, 1, 0), new Vector3(2, 1, 8)];
    belt.progress = 2;
    marks.show(belt, path, 0.25);
    const m = scene.getMeshByName('route-signal-' + belt.id);
    if (!m) throw Error('No belt load');
    expect(m.position.x).toBeCloseTo(2);
    expect(m.position.z).toBeGreaterThan(2);
    expect(m.isPickable).toBe(false);
    marks.show(
      belt,
      path.map((p) => p.add(new Vector3(100, 0, 0))),
      0.25
    );
    expect(m.position.x).toBeCloseTo(102);
    marks.finish(new Set());
    expect(m.isDisposed()).toBe(true);
    expect(scene.meshes).toHaveLength(0);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});

it('traces an incoming truck through the input conveyor without masking a real outage', () => {
  const { ctx, source, dest, belt, read, route } = setup();
  source.stock.regolith = 0;
  ctx.sites = [...ctx.sites, site('rig', 'hauler_01')];
  const truck = unitFor(ctx.data, 'rig');
  truck.autopilot = true;
  truck.destinationId = 'src';
  truck.cargo = { itemId: 'regolith', quantity: 4, remaining: 0 };
  expect(read().machines.get('dst')).toMatchObject({
    state: 'ready',
    label: 'Incoming 4 Regolith',
    follow: belt.id,
  });
  expect(route()).toMatchObject({ state: 'ready', follow: 'rig' });
  ctx.disabled.rig = true;
  expect(route()?.state).toBe('blocked');
  ctx.disabled.rig = false;
  truck.cargo.quantity = 1;
  expect(route()?.state).toBe('blocked');
  truck.destinationId = 'dst';
  expect(read().machines.get('dst')).toMatchObject({
    state: 'ready',
    label: 'Incoming 1 Regolith',
    follow: 'rig',
  });
  truck.status = 'Cargo held · delivery buffer full';
  expect(read().machines.get('dst')?.state).toBe('blocked');
  dest.batches = 0;
  belt.reserve = 0;
  expect(route()?.label).toBe('Idle');
  ctx.disabled.src = true;
  expect(route()?.label).toBe('Source off');
});

it('balances two pump feeds at a four-way fitting and reports automatic fallback on pause', () => {
  const { ctx } = setup();
  ctx.sites = [
    site('p', EXTRACTOR),
    site('q', EXTRACTOR, 24),
    site('j', PIPE, 12),
    site('f', FARM, 13),
    site('t', TANK, 30),
  ];
  const lines = [
    line('pipe', 'p', 'j'),
    line('pipe', 'q', 'j'),
    line('pipe', 'j', 'f'),
    line('pipe', 'j', 't'),
  ];
  ctx.data.lines = lines;
  const update = () => {
    ctx.circuits = routeWater(ctx.sites, {}, 1, {}, {}, 1, true, {}, undefined, {}, 2, lines);
    return automationFlow(ctx);
  };
  const { water } = update();
  expect(water('p', 'j')).toBeCloseTo(6);
  expect(water('q', 'j')).toBeCloseTo(6);
  expect(water('j', 'f')).toBeCloseTo(1);
  expect(water('j', 't')).toBeCloseTo(11);
  lines[2].paused = true;
  expect(update().lines.get('j-f')).toMatchObject({
    state: 'paused',
    speed: 0,
    label: 'Paused · Hose 1 L/min',
  });
});

it('shows held Replicator work as paused even when fully supplied', () => {
  const { dest, read } = setup();
  dest.stock = recipeInputs('refine_iron');
  dest.queueSlot = -1;
  expect(read().machines.get('dst')).toMatchObject({ state: 'paused', label: 'Orders paused' });
});

it('only reports an automatic belt as incoming for the item it is moving', () => {
  const { belt, source, read } = setup();
  belt.auto = true;
  belt.status = 'Moving';
  source.stock = { iron: 7 };
  expect(read().machines.get('dst')?.label).toBe('Need 3 Regolith');
  source.stock = { regolith: 7 };
  expect(read().machines.get('dst')?.label).toBe('Incoming Regolith');
});

it('counts only compatible auto-belt stock for a dedicated receiver', () => {
  const { ctx, belt, source, dest, route } = setup();
  ctx.sites[1].blueprintId = AIR_TERMINAL;
  belt.auto = true;
  belt.status = 'Moving';
  source.stock = { regolith: 40 };
  dest.stock = {};
  let signal = route()!;
  expect(signal.detail).not.toContain('40 items at pickup');
  expect(connectionReadout(ctx, belt, signal, {})?.stats).toContainEqual({
    label: 'At pickup',
    value: '0',
  });
  source.stock.wire = 3;
  signal = route()!;
  expect(signal.detail).toContain('3 items at pickup');
  expect(connectionReadout(ctx, belt, signal, {})?.stats).toContainEqual({
    label: 'At pickup',
    value: '3',
  });
});

it('clears a production goal fault once freight is in transit', () => {
  const { ctx, read } = setup();
  const unit = unitFor(ctx.data, 'dst');
  unit.supplyFor = 'dst';
  unit.goal = {
    recipeId: unit.recipeId!,
    batches: 1,
    remaining: 1,
    routes: [],
    blocked: true,
    status: 'Build or power a Refinery',
  };
  expect(read().machines.get('dst')).toMatchObject({
    state: 'blocked',
    label: 'Goal blocked',
    detail: 'Build or power a Refinery',
  });
  delete unit.goal.blocked;
  unit.goal.status = 'Iron in transit';
  expect(read().machines.get('dst')).toMatchObject({ state: 'running', detail: 'Iron in transit' });
});
it('distinguishes stalled rigs and a supplied rig at its station from live drilling', () => {
  const { ctx, read } = setup();
  ctx.sites = [site('rig', 'excavator_01')];
  const rig = unitFor(ctx.data, 'rig');
  for (const status of [
    'Clear the tracks between Terr-C and its shaft · check the ground',
    'Load the local terrain to continue drilling',
  ]) {
    rig.status = status;
    expect(read().machines.get('rig')).toMatchObject({
      state: 'blocked',
      label: 'Drill stopped',
      detail: status,
    });
  }
  rig.status = 'Goal supplied · waiting at station';
  expect(read().machines.get('rig')?.state).toBe('ready');
  rig.status = 'Boring access · Iron';
  expect(read().machines.get('rig')?.state).toBe('running');
});

it('keeps a standing target visible without flagging a stocked shelf or a delivery as blocked', () => {
  const { ctx, read } = setup();
  const unit = unitFor(ctx.data, 'dst');
  unit.batches = 0;
  unit.goal = {
    recipeId: 'craft_wire',
    batches: 1,
    remaining: 0,
    routes: [],
    storage: { id: 'src', target: 6 },
    status: 'Stocked · watching supply',
  };
  const signal = () => read().machines.get('dst');
  expect(signal()).toMatchObject({ state: 'ready', label: 'Stocked' });
  unit.goal.routes.push({ from: 'dst', to: 'src', item: 'wire', amount: 3 });
  unit.goal.status = 'Terr-D · delivering to storage';
  expect(signal()).toMatchObject({ state: 'running', detail: unit.goal.status });
  unit.goal.blocked = true;
  unit.goal.status = 'Make room in storage';
  expect(signal()).toMatchObject({ state: 'blocked', detail: unit.goal.status });
});
