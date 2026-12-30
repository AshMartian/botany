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
