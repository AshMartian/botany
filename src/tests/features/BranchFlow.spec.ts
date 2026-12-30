import { it, expect } from 'vitest';
import { type SiteLine, quoteLine } from '@/models/building/SitePlan';
import {
  newProduction,
  unitFor,
  advanceProduction,
  restoreProduction,
  recipeInputs,
  type ProductionSite,
} from '@/models/machines/Production';
import { routeWater, PIPE, TANK, EXTRACTOR } from '@/models/machines/Irrigation';
import { waterSpans } from '@/models/machines/WaterSpans';
import { previewEnergy, dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { distribute, percentages } from '@/models/machines/BranchFlow';
import {
  transferFlow,
  advanceTransfers,
  productionPower,
  beltItem,
  autoBeltWait,
} from '@/models/machines/TransferFlow';
const store = 'storage_depot_01';
const site = (id: string, blueprintId = store, x = 0, z = 0): ProductionSite => ({
  id,
  blueprintId,
  position: { x, y: 0, z },
});
const line = (
  kind: SiteLine['kind'],
  from: string,
  to: string,
  weight?: number,
  item = 'regolith'
): SiteLine => ({
  id: from + to,
  from,
  to,
  kind,
  item,
  reserve: 0,
  paused: false,
  fast: false,
  bends: [],
  sections: 1,
  progress: 0,
  split: weight === undefined ? undefined : { weight, priority: 1 },
});
it('keeps 100% when dragging a leg and spills to the next tier only after higher priority demand', () => {
  const list = ['a', 'b', 'c'].map((to) => line('belt', 'src', to));
  expect(percentages(list, { id: 'srcb', value: 75 }).map((s) => s.weight)).toEqual([13, 75, 12]);
  const wants = [2, 1, 1, 0].map((priority, i) => ({
    priority,
    capacity: [1, 5, 2, 4][i],
    weight: 1,
  }));
  expect(distribute(5, wants)).toEqual([1, 2, 2, 0]);
  expect(distribute(10, wants)).toEqual([1, 5, 2, 2]);
});
it('allocates actual water into two tanks and redistributes when one is full', () => {
  const sites = [
    site('pump', EXTRACTOR),
    site('j', PIPE, 9),
    site('a', TANK, 18),
    site('b', TANK, 9, 9),
  ];
  const lines = [line('pipe', 'pump', 'j'), line('pipe', 'j', 'a', 75), line('pipe', 'j', 'b', 25)];
  const step = (a = 0) => routeWater(sites, {}, 1, {}, { a }, 1, true, {}, undefined, {}, 2, lines);
  const c = step(),
    flow = waterSpans(c);
  expect(flow('j', 'a')).toBeCloseTo(4.5);
  expect(flow('j', 'b')).toBeCloseTo(1.5);
  // The pump still contributes 0.1 L, while stored water balances concurrently.
  expect(step(96).get('b')?.storedDelta).toBeCloseTo(1.1);
  lines[2].split = { weight: 25, priority: 2 };
  expect(step().get('b')?.storedDelta).toBeCloseTo(0.1);
  lines[2].split.weight = 0;
  expect(step(96).get('pump')?.drawn).toBe(0);
});
it('balances connected tanks without inventing water and respects closed branches and reserved space', () => {
  const sites = [
    site('a', TANK, 0),
    site('j', PIPE, 30),
    { ...site('b', TANK, 60), upgradeLevel: 1 },
  ];
  const lines = [
    line('pipe', 'a', 'j', undefined, 'water'),
    line('pipe', 'j', 'b', undefined, 'water'),
  ];
  const stored = { a: 20, b: 0 };
  for (let i = 0; i < 30; i++) {
    const c = routeWater(sites, {}, 1, {}, stored, 1, true, {}, undefined, { b: 4 }, 2, lines);
    stored.a += c.get('a')!.storedDelta;
    stored.b += c.get('b')!.storedDelta;
    expect(stored.a + stored.b).toBeCloseTo(20);
  }
  expect(stored.a / 96).toBeCloseTo(stored.b / 236);
  lines[1].split = { weight: 0, priority: 1 };
  const closed = routeWater(
    sites,
    {},
    1,
    {},
    { a: 20, b: 0 },
    1,
    true,
    {},
    undefined,
    {},
    2,
    lines
  );
  expect(closed.get('a')!.storedDelta).toBe(0);
  expect(closed.get('b')!.storedDelta).toBe(0);
});
it('continues balancing while a regulated network supplies a consumer', () => {
  const sites = [
    site('pump', EXTRACTOR, 0),
    site('j', PIPE, 24),
    site('a', TANK, 48),
    site('b', TANK, 24, 24),
    site('farm', 'hydroponics_01', 24, -24),
  ];
  const lines = [
    line('pipe', 'pump', 'j', undefined, 'water'),
    line('pipe', 'j', 'a', 50, 'water'),
    line('pipe', 'j', 'b', 50, 'water'),
    line('pipe', 'j', 'farm', 100, 'water'),
  ];
  const c = routeWater(sites, {}, 1, {}, { a: 80, b: 0 }, 1, true, {}, undefined, {}, 2, lines);
  expect(c.get('farm')!.litresPerMinute).toBeGreaterThan(0);
  expect(c.get('a')!.storedDelta).toBeLessThan(0);
  expect(c.get('b')!.storedDelta).toBeGreaterThan(0.1);
  expect(
    c.get('a')!.storedDelta + c.get('b')!.storedDelta + c.get('farm')!.litresPerMinute / 60
  ).toBeCloseTo(c.get('pump')!.drawn);
});
it.each(['oxygen', 'hydrogen', 'methane'])(
  'routes %s through an unpowered passive junction',
  (item) => {
    const sites = [site('src'), site('j', PIPE), site('dst')];
    const state = newProduction();
    state.lines = [
      line('pipe', 'src', 'j', undefined, item),
      line('pipe', 'j', 'dst', undefined, item),
    ];
    unitFor(state, 'src').stock[item] = 1;
    const plan = transferFlow(
      state,
      new Map(sites.map((s) => [s.id, s])),
      (site) => (site.id === 'j' ? productionPower({}, 0)(site) : 1),
      0
    );
    expect(plan.moves).toHaveLength(1);
    expect(plan.moves[0].from).toBe('src');
    expect(plan.moves[0].line.to).toBe('dst');
    expect(
      transferFlow(state, new Map(sites.map((s) => [s.id, s])), productionPower({ j: true }, 1), 1)
        .moves
    ).toHaveLength(0);
  }
);
it('honors a gas reserve on the upstream span across a junction', () => {
  const sites = [site('src'), site('j', PIPE), site('dst')];
  const state = newProduction();
  state.lines = [
    line('pipe', 'src', 'j', undefined, 'oxygen'),
    line('pipe', 'j', 'dst', undefined, 'oxygen'),
  ];
  state.lines[0].reserve = 2;
  unitFor(state, 'src').stock.oxygen = 2;
  for (let i = 0; i < 8; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.units.src.stock.oxygen).toBe(2);
  expect(state.units.dst?.stock.oxygen ?? 0).toBe(0);
});
it.each(['oxygen', 'hydrogen', 'methane'])(
  'automatically routes %s backwards through junctions without bouncing',
  (item) => {
    const sites = [site('a'), site('j', PIPE), site('b')];
    let state = newProduction();
    state.lines = [
      line('pipe', 'a', 'j', undefined, item),
      line('pipe', 'j', 'b', undefined, item),
    ];
    unitFor(state, 'b').stock[item] = 2;
    const preview = transferFlow(state, new Map(sites.map((s) => [s.id, s])), () => 1, 1);
    expect(preview.meters.get('aj')?.status).toBe('Moving reverse');
    for (let i = 0; i < 16; i++) {
      if (i === 7) state = restoreProduction(JSON.parse(JSON.stringify(state)));
      advanceProduction(state, sites, () => 1, {});
    }
    expect(state.units.a.stock[item]).toBe(2);
    expect(state.units.b.stock[item]).toBe(0);
    state = restoreProduction(JSON.parse(JSON.stringify(state)));
    expect(state.lines!.some((l) => l.status === 'Moving reverse')).toBe(false);
    for (let i = 0; i < 12; i++) advanceProduction(state, sites, () => 1, {});
    expect(state.units.a.stock[item]).toBe(2);
    expect(state.units.b.stock[item]).toBe(0);
    // A new externally added unit can flow in the other direction without returning the two just received.
    state.units.a.stock[item]++;
    for (let i = 0; i < 8; i++) advanceProduction(state, sites, () => 1, {});
    expect(state.units.a.stock[item]).toBe(2);
    expect(state.units.b.stock[item]).toBe(1);
  }
);
it('does not apply a receiving factory goal as a reverse gas source reserve', () => {
  const sites = [site('a'), site('b')];
  const state = newProduction();
  state.lines = [line('pipe', 'a', 'b', undefined, 'hydrogen')];
  unitFor(state, 'a').goal = {
    recipeId: 'synthesize_methane', batches: 1, remaining: 1, routes: [],
  };
  unitFor(state, 'b').stock.hydrogen = 1;
  const live = new Map(sites.map((s) => [s.id, s]));
  for (let i = 0; i < 8; i++) advanceTransfers(state, live, () => 1, 1);
  expect(state.units.a.stock.hydrogen).toBe(1);
  expect(state.units.b.stock.hydrogen).toBe(0);
});
it('respects gas direction locks and closed reverse branches', () => {
  const sites = [site('a'), site('j', PIPE), site('b')];
  const state = newProduction();
  state.lines = [
    line('pipe', 'a', 'j', undefined, 'oxygen'),
    line('pipe', 'j', 'b', undefined, 'oxygen'),
  ];
  state.lines[0].gasDirection = 'forward';
  unitFor(state, 'b').stock.oxygen = 1;
  for (let i = 0; i < 8; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.units.a?.stock.oxygen ?? 0).toBe(0);
  state.lines[0].gasDirection = 'reverse';
  state.lines[1].split = { weight: 0, priority: 1 };
  for (let i = 0; i < 8; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.units.a?.stock.oxygen ?? 0).toBe(0);
  state.lines[1].split = undefined;
  for (let i = 0; i < 8; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.units.a?.stock.oxygen).toBe(1);
});
it('retains the source reserve and does not balance a disabled tank', () => {
  const sites = [site('a', TANK, 0), site('j', PIPE, 30), site('b', TANK, 60)];
  const lines = [
    line('pipe', 'a', 'j', undefined, 'water'),
    line('pipe', 'j', 'b', undefined, 'water'),
  ];
  lines[0].reserve = 19;
  const stored = { a: 20, b: 0 };
  for (let i = 0; i < 10; i++) {
    const c = routeWater(sites, {}, 1, {}, stored, 1, true, {}, undefined, {}, 2, lines);
    stored.a += c.get('a')!.storedDelta;
    stored.b += c.get('b')!.storedDelta;
  }
  expect(stored).toEqual({ a: 19, b: 1 });
  const disabled = routeWater(
    sites,
    { b: true },
    1,
    {},
    { a: 20, b: 0 },
    1,
    true,
    {},
    undefined,
    {},
    2,
    lines
  );
  expect(disabled.get('a')!.storedDelta).toBe(0);
});
it('joins explicitly connected extractors to supply the same tank', () => {
  const sites = [site('p1', EXTRACTOR, 0), site('p2', EXTRACTOR, 24), site('tank', TANK, 48)];
  const lines = [
    line('pipe', 'p1', 'p2', undefined, 'water'),
    line('pipe', 'p2', 'tank', undefined, 'water'),
  ];
  expect(quoteLine(lines[0], sites, []).issue).toBe('');
  const c = routeWater(sites, {}, 1, {}, {}, 1, true, {}, undefined, {}, 2, lines);
  expect(c.get('p1')!.drawn + c.get('p2')!.drawn).toBeCloseTo(0.2);
  expect(c.get('tank')!.storedDelta).toBeCloseTo(0.2);
});
it('divides a real generator budget across nested outlets without charging a battery in previews', () => {
  const state = newProduction();
  const sites = [
    site('sun', 'solar_array_01'),
    site('j', 'power_pylon_01'),
    site('k', 'power_pylon_01'),
    ...['a', 'b', 'c'].map((id) => ({
      ...site(id, 'industrial_factory_01'),
      factoryLayout: 1 as const,
    })),
  ];
  state.lines = [
    line('wire', 'sun', 'j'),
    line('wire', 'j', 'k', 75),
    line('wire', 'j', 'a', 25),
    line('wire', 'k', 'b', 50),
    line('wire', 'k', 'c', 50),
  ];
  const meter = previewEnergy(state, sites, {});
  expect(state.units).toEqual({});
  expect(meter.wireKw?.get('sunj')).toBeCloseTo(12);
  expect(meter.wireKw?.get('jk')).toBeCloseTo(9);
  dispatchFactoryEnergy(state, sites, {});
  expect(['a', 'b', 'c'].map((id) => state.units[id].meter?.inputKw)).toEqual([3, 4.5, 4.5]);
});
it('controls ordinary wired consumers and caps a priority load at its demand', () => {
  const state = newProduction();
  const sites = [
    site('sun', 'solar_array_01'),
    site('j', 'power_pylon_01'),
    site('a', EXTRACTOR),
    site('b', EXTRACTOR),
  ];
  state.lines = [line('wire', 'sun', 'j'), line('wire', 'j', 'a', 50), line('wire', 'j', 'b', 50)];
  state.lines[1].split = { weight: 50, priority: 2 };
  const e = dispatchFactoryEnergy(state, sites, {});
  expect(e.siteEfficiency?.get('a')).toBeCloseTo(1);
  expect(e.siteEfficiency?.get('b')).toBeCloseTo(4.8 / 7.2);
  expect(e.wireKw?.get('sunj')).toBeCloseTo(12);
});
for (const item of ['oxygen', 'hydrogen', 'methane', 'iron']) {
  it(
    'moves exactly 3:1 of ' +
      item +
      ' after reload, spills blocked outlets, and never invents cargo',
    () => {
      const gas = item !== 'iron',
        kind = gas ? 'pipe' : 'belt',
        from = gas ? 'j' : 'src';
      const sites = [site('src'), site('a'), site('b'), ...(gas ? [site('j', PIPE)] : [])];
      let state = newProduction();
      state.lines = [line(kind, from, 'a', 75, item), line(kind, from, 'b', 25, item)];
      if (gas) state.lines.push(line('pipe', 'src', 'j', undefined, item));
      unitFor(state, 'src').stock[item] = 12;
      const live = new Map(sites.map((s) => [s.id, s]));
      const plan = transferFlow(state, live, () => 1, 1);
      expect(plan.meters.get(from + 'a')?.drive).toBe(0.75);
      expect(state.units.src.stock[item]).toBe(12);
      for (let i = 0; i < 16; i++) {
        if (i === 7) state = restoreProduction(JSON.parse(JSON.stringify(state)));
        advanceProduction(state, sites, () => 1, {});
      }
      expect(state.units.a.stock[item]).toBe(3);
      expect(state.units.b.stock[item]).toBe(1);
      expect(state.units.src.stock[item]).toBe(8);
      state.units.a.stock.regolith = 237;
      for (let i = 0; i < 4; i++) advanceProduction(state, sites, () => 1, {});
      expect(state.units.b.stock[item]).toBe(2);
      expect(state.units.src.stock[item]).toBe(7);
      if (gas)
        expect(
          routeWater(sites, {}, 1, {}, {}, 1, true, {}, undefined, {}, 2, state.lines).has('j')
        ).toBe(false);
    }
  );
}
it('rejects mixed fluids and invalid settings and exposes the complete gas recipe chain', () => {
  const sites = [site('a', store, -9), site('j', PIPE), site('b', store, 9)];
  const feed = line('pipe', 'a', 'j', undefined, 'oxygen');
  expect(quoteLine(feed, sites, []).issue).toBe('');
  expect(quoteLine(line('pipe', 'j', 'b', undefined, 'hydrogen'), sites, [feed]).issue).toMatch(
    /separate/
  );
  expect(quoteLine(line('pipe', 'j', 'b', undefined, 'oxygen'), sites, [feed]).issue).toBe('');
  expect(recipeInputs('synthesize_methane')).toEqual({ hydrogen: 2, frozen_co2: 1 });
  expect(() =>
    restoreProduction({ ...newProduction(), lines: [line('wire', 'a', 'b', 101)] })
  ).toThrow();
});

it('auto belts drain mixed source stock after reload and stop at a full destination', () => {
  const sites = [site('src'), site('a')];
  let state = newProduction();
  state.lines = [{ ...line('belt', 'src', 'a', undefined, 'regolith'), auto: true }];
  unitFor(state, 'src').stock = { iron: 2, wire: 1 };
  for (let i = 0; i < 12; i++) {
    if (i === 5) state = restoreProduction(JSON.parse(JSON.stringify(state)));
    advanceProduction(state, sites, () => 1, {});
  }
  expect(state.units.src.stock).toEqual({ iron: 0, wire: 0 });
  expect(state.units.a.stock).toMatchObject({ iron: 2, wire: 1 });
  state.units.src.stock.iron = 1;
  state.units.a.stock.regolith = 237;
  for (let i = 0; i < 8; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.units.src.stock.iron).toBe(1);
});

it('automatic refinery belts select compatible requested cargo and explain reserve', () => {
  const state = newProduction();
  const refinery = site('mill', 'refinery_01');
  const belt = { ...line('belt', 'src', 'mill'), auto: true, reserve: 2 };
  state.lines = [belt];
  unitFor(state, 'src').stock = { wire: 20, iron_ore: 2 };
  expect(beltItem(state, belt, refinery)).toBeUndefined();
  expect(autoBeltWait(state, belt, refinery).label).toBe('Stock held at pickup');
  state.units.src.stock.iron_ore = 3;
  expect(beltItem(state, belt, refinery)).toBe('iron_ore');
  const moves = transferFlow(
    state,
    new Map([
      ['src', site('src')],
      ['mill', refinery],
    ]),
    () => 1,
    1
  );
  expect(moves.moves[0]?.item).toBe('iron_ore');
});

it('keeps gas path reserves while balancing an independent water circuit across reload', () => {
  const sites = [
    site('src', store, 0), site('gas-junction', PIPE, 6), site('dst', store, 12),
    site('tank-a', TANK, 60), site('tank-b', TANK, 70),
  ];
  let state = newProduction();
  const trunk = line('pipe', 'src', 'gas-junction', undefined, 'oxygen');
  trunk.reserve = 3;
  state.lines = [trunk, line('pipe', 'gas-junction', 'dst', undefined, 'oxygen'),
    line('pipe', 'tank-a', 'tank-b', undefined, 'water')];
  unitFor(state, 'src').stock = { oxygen: 6 };
  for (let i = 0; i < 32; i++) {
    if (i === 12) state = restoreProduction(JSON.parse(JSON.stringify(state)));
    advanceProduction(state, sites, productionPower({}, 1), {});
  }
  expect(state.units.src.stock.oxygen).toBe(3);
  expect(state.units.dst.stock.oxygen).toBe(3);
  const water = routeWater(sites, {}, 1, {}, { 'tank-a': 10, 'tank-b': 0 }, 1, true, {}, undefined, {}, 2, state.lines);
  expect(water.has('gas-junction')).toBe(false);
  expect(water.get('tank-a')?.storedDelta).toBeCloseTo(-1);
  expect(water.get('tank-b')?.storedDelta).toBeCloseTo(1);
});

it.each([false, true])('moves actual refinery silicon to wafer production with intermediate storage=%s', (viaStorage) => {
  const mill = site('mill', 'refinery_01', 0);
  const bench = site('bench', 'replicator_01', 16);
  const depot = site('depot', store, 8);
  const sites = viaStorage ? [mill, depot, bench] : [mill, bench];
  let state = newProduction();
  Object.assign(unitFor(state, 'mill'), {
    stock: { silica_ore: 4, regolith: 3, water: 2 },
    refinery: { goal: 'silicon', auto: false, allowRegolith: false },
    recipeId: 'refine_silica_ore', batches: 2,
  });
  Object.assign(unitFor(state, 'bench'), { recipeId: 'craft_silicon_wafer', batches: 1 });
  state.lines = viaStorage
    ? [{ ...line('belt', 'mill', 'depot'), auto: true }, { ...line('belt', 'depot', 'bench'), auto: true }]
    : [{ ...line('belt', 'mill', 'bench'), auto: true }];
  const tick = (powered = true) => advanceProduction(state, sites, (s) => s.id === 'mill' && !powered ? 0 : 1, {});
  for (let i = 0; i < 8; i++) tick(false);
  expect(state.units.mill.stock).toEqual({ silica_ore: 4, regolith: 3, water: 2 });
  expect(state.units.bench.stock).toEqual({});
  for (let i = 0; i < 100; i++) {
    if (i === 25) state = restoreProduction(JSON.parse(JSON.stringify(state)));
    tick();
    const stores = Object.values(state.units);
    expect(stores.reduce((n, u) => n + (u.stock.silica_ore ?? 0), 0) +
      2 * stores.reduce((n, u) => n + (u.stock.silicon ?? 0) + (u.stock.silicon_wafer ?? 0), 0)).toBe(4);
    expect(state.units.mill.stock.regolith).toBe(3);
    expect(state.units.mill.stock.water).toBe(2);
    expect(state.units.bench.stock.regolith ?? 0).toBe(0);
    expect(state.units.bench.stock.water ?? 0).toBe(0);
    expect(state.units.bench.stock.silica_ore ?? 0).toBe(0);
  }
  expect(state.units.bench.stock.silicon_wafer).toBe(2);
  expect(state.completed.refine_silica_ore).toBe(2);
  expect(state.completed.craft_silicon_wafer).toBe(1);
});

it('does not send refinery inputs or silicon into an incompatible refinery', () => {
  const a = site('a', 'refinery_01'), b = site('b', 'refinery_01', 8);
  const state = newProduction();
  Object.assign(unitFor(state, 'a'), { stock: { silica_ore: 3, regolith: 4, water: 2, silicon: 1 }, produced: { silicon: 1, silica_ore: 20, regolith: 20 }, refinery: { goal: 'silicon', auto: false, allowRegolith: true } });
  unitFor(state, 'b').refinery = { goal: 'silicon', auto: false, allowRegolith: true };
  state.lines = [{ ...line('belt', 'a', 'b'), auto: true }];
  for (let i = 0; i < 12; i++) advanceProduction(state, [a, b], () => 1, {});
  expect(state.units.a.stock).toEqual({ silica_ore: 3, regolith: 4, water: 2, silicon: 1 });
  expect(state.units.b.stock).toEqual({});
  expect(state.lines[0].status).toBe('No compatible output');
});

it('holds active and queued processor ingredients even when historically produced', () => {
  const machine = site('machine', 'replicator_01'), depot = site('depot', store, 8);
  const state = newProduction();
  Object.assign(unitFor(state, 'machine'), {
    stock: { iron: 4, wire: 3 }, produced: { iron: 4, wire: 3 },
    recipeId: 'craft_wire', batches: 1,
    upcoming: [{ recipeId: 'craft_wire', batches: 1 }],
  });
  state.lines = [{ ...line('belt', 'machine', 'depot'), auto: true }];
  for (let i = 0; i < 8; i++) advanceProduction(state, [machine, depot], () => 1, {});
  expect(state.units.machine.stock.iron).toBe(4);
  expect(state.units.depot.stock.iron ?? 0).toBe(0);
  expect(state.units.depot.stock.wire).toBe(2);
});

it.each(['repeatRecipe', 'continuous'] as const)('holds the next %s inputs even when historically produced', (mode) => {
  const source = site('source', 'replicator_01'), dest = site('dest', store, 8);
  const state = newProduction();
  const unit = unitFor(state, 'source');
  Object.assign(unit, { stock: { iron: 2, wire: 1 }, produced: { iron: 2, wire: 1 },
    ...(mode === 'repeatRecipe' ? { repeatRecipe: 'craft_wire' } : { recipeId: 'craft_wire', batches: 1, continuous: true }),
  });
  const belt = { ...line('belt', 'source', 'dest'), auto: true };
  state.lines = [belt];
  // Pausing the machine lets the transfer run without consuming its inputs.
  const sourcePower = () => 1;
  const live = new Map([[source.id, source], [dest.id, dest]]);
  expect(beltItem(state, belt, dest, source)).toBe('wire');
  const plan = transferFlow(state, live, sourcePower, 1);
  expect(plan.moves[0].item).toBe('wire');
  delete unit.stock.wire;
  expect(beltItem(state, belt, dest, source)).toBeUndefined();
  expect(unit.stock.iron).toBe(2);
});

it('exports atmospheric co-products without carrying unprocessed water', () => {
  const source = site('source', 'sabatier_01'), dest = site('dest', store, 8);
  const state = newProduction();
  unitFor(state, 'source').stock = { water: 4 };
  state.lines = [{ ...line('belt', 'source', 'dest'), auto: true }];
  for (let i = 0; i < 80; i++) advanceProduction(state, [source, dest], () => 1, {});
  expect(state.units.source.stock.water).toBe(2);
  expect(state.units.dest.stock.water ?? 0).toBe(0);
  expect(state.units.dest.stock.oxygen).toBe(2);
  expect(state.units.dest.stock.methane).toBe(1);
});

it.each([
  ['soil_reclaimer_01', { regolith: 3, soil: 2 }, 'soil', 'regolith'],
  ['biology_lab_01', { iron: 3, mycelium_culture: 2 }, 'mycelium_culture', 'iron'],
] as const)('lets %s auto-export its output without forwarding unrelated stock', (type, stock, output, held) => {
  const source = site('source', type), dest = site('dest', store, 8);
  const state = newProduction();
  unitFor(state, source.id).stock = { ...stock };
  state.lines = [{ ...line('belt', source.id, dest.id), auto: true }];
  for (let i = 0; i < 8; i++) advanceProduction(state, [source, dest], () => 1, {});
  expect(state.units.source.stock[held]).toBe(3);
  expect(state.units.dest.stock[output]).toBe(2);
  expect(state.units.dest.stock[held] ?? 0).toBe(0);
});

it('keeps explicitly filtered conveyor behavior unchanged', () => {
  const source = site('source', 'refinery_01'), dest = site('dest', store, 8);
  const state = newProduction();
  unitFor(state, source.id).stock = { silica_ore: 2 };
  state.lines = [line('belt', source.id, dest.id, undefined, 'silica_ore')];
  for (let i = 0; i < 4; i++) advanceProduction(state, [source, dest], () => 1, {});
  expect(state.units.dest.stock.silica_ore).toBe(1);
});


it('prefers silica ore, completes a paid wet fallback, and exports only silicon to a wafer Replicator', () => {
  const mill = site('mill', 'refinery_01'), bench = site('bench', 'replicator_01', 8);
  let state = newProduction();
  Object.assign(unitFor(state, 'mill'), {
    stock: { silica_ore: 2, regolith: 15, water: 1 },
    refinery: { goal: 'silicon', auto: true, allowRegolith: true },
  });
  Object.assign(unitFor(state, 'bench'), { recipeId: 'craft_silicon_wafer', batches: 1 });
  state.lines = [{ ...line('belt', 'mill', 'bench'), auto: true }];
  const tick = (n: number) => { for (let i = 0; i < n; i++) advanceProduction(state, [mill, bench], () => 1, {}); };
  tick(10);
  expect(state.units.mill).toMatchObject({ recipeId: 'refine_silica_ore', progress: 10, stock: { silica_ore: 2, regolith: 15, water: 1 } });
  state = restoreProduction(JSON.parse(JSON.stringify(state)));
  tick(10);
  expect(state.completed.refine_silica_ore).toBe(1);
  expect(state.units.mill.stock).toMatchObject({ silica_ore: 0, regolith: 15, water: 1 });
  tick(10);
  expect(state.units.mill).toMatchObject({ recipeId: 'refine_silicon', progress: 10 });
  // An incoming ore delivery cannot switch an in-progress wet batch.
  state.units.mill.stock.silica_ore = 2;
  state = restoreProduction(JSON.parse(JSON.stringify(state)));
  tick(10);
  expect(state.completed.refine_silicon).toBe(1);
  expect(state.units.mill.stock).toMatchObject({ silica_ore: 2, regolith: 0, water: 0 });
  state.units.mill.refinery!.auto = false;
  tick(40);
  expect(state.units.mill.stock.silica_ore).toBe(2);
  expect(state.units.bench.stock).toMatchObject({ silicon: 0, silicon_wafer: 2 });
  expect(state.units.bench.stock.silica_ore ?? 0).toBe(0);
  expect(state.units.bench.stock.regolith ?? 0).toBe(0);
  expect(state.units.bench.stock.water ?? 0).toBe(0);
  expect(state.completed.craft_silicon_wafer).toBe(1);
});

it('keeps idle processor input stock unless there is output evidence', () => {
  const source = site('source', 'replicator_01'), dest = site('dest', store, 8);
  const state = newProduction();
  const unit = unitFor(state, 'source');
  unit.stock = { water: 2 };
  const belt = { ...line('belt', 'source', 'dest'), auto: true };
  state.lines = [belt];
  expect(beltItem(state, belt, dest, source)).toBeUndefined();
  for (let i = 0; i < 8; i++) advanceProduction(state, [source, dest], () => 1, {});
  expect(unit.stock.water).toBe(2);
  expect(state.units.dest.stock.water ?? 0).toBe(0);
  unit.produced = { water: 2 };
  for (let i = 0; i < 4; i++) advanceProduction(state, [source, dest], () => 1, {});
  expect(state.units.dest.stock.water).toBe(1);
});

it.each(['replicator_01', 'industrial_factory_01'])('retains ambiguous legacy %s stock and allows explicit manual recovery', (type) => {
  const source = site('source', type), dest = site('dest', store, 8);
  let state = newProduction();
  unitFor(state, source.id).stock = { wire: 2 };
  state.lines = [{ ...line('belt', source.id, dest.id), auto: true }];
  state = restoreProduction(JSON.parse(JSON.stringify(state)));
  for (let i = 0; i < 8; i++) advanceProduction(state, [source, dest], () => 1, {});
  expect(state.units.source.stock.wire).toBe(2);
  expect(state.units.dest.stock.wire ?? 0).toBe(0);
  expect(state.lines?.[0].status).toBe('Output origin unknown');
  Object.assign(state.lines![0], { auto: false, item: 'wire' });
  for (let i = 0; i < 4; i++) advanceProduction(state, [source, dest], () => 1, {});
  expect(state.units.source.stock.wire).toBe(1);
  expect(state.units.dest.stock.wire).toBe(1);
});
