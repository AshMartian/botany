import { describe, expect, it } from 'vitest';
import { registerPoint } from '@/models/terrain/GeologyRegistration';
import { mineQuote } from '@/models/terrain/MineQuote';
import {
  advanceQuarryOrders,
  commissionQuarries,
  dispatchProblem,
} from '@/models/machines/QuarryOrders';
import {
  quarryFloor,
  quarryPlanIssue,
  quarryWorkStrokes,
  type QuarryPlan,
} from '@/models/terrain/QuarryPlan';
import {
  mineCoilStart,
  mineLanding,
  minePathDistance,
  minePathPoint,
  mineRouteLength,
  mineSurfaceLength,
  MINE_RADIUS,
  validMineState,
} from '@/models/terrain/MinePath';
import { advanceMineLift, advanceMineWork } from '@/models/machines/TerrCMine';
import {
  advanceTerrCLocal,
  beginMineReturn,
  holdTerrCOutput,
  hopperSize,
  returnTerrCHome,
} from '@/models/machines/TerrCLocal';
import {
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionNavigation,
  type ProductionSite,
} from '@/models/machines/Production';

const base = { x: 0, y: 0, z: 0 };
const home: ProductionSite = {
  id: 'mine',
  blueprintId: 'excavator_01',
  position: base,
  globalPosition: base,
  rotation: { x: 0, y: 0, z: 0, w: 1 },
};
function plan(pattern: 'ramp' | 'spiral' = 'spiral', depth = 60): QuarryPlan {
  return {
    version: 1,
    id: 'planned-mine',
    frame: 'raster',
    base: { ...base },
    surfaceY: 0,
    yaw: 0,
    stageDepth: 6,
    registration: registerPoint('mine', base, 'raster', 0),
    opening: [
      { x: -7, z: 3 },
      { x: 7, z: 3 },
      { x: 7, z: 36 },
      { x: -7, z: 36 },
    ],
    mine: { version: 1, pattern, depth },
  };
}
function fixture(distance = 0) {
  const state = newProduction(),
    unit = unitFor(state, home.id),
    p = plan();
  unit.quarryPlan = p;
  unit.mine = { enabled: true, frontier: distance };
  const point = minePathPoint(p, distance);
  unit.terrC = {
    position: { ...point },
    work: { ...point },
    trail: [{ ...base }, { ...point }],
    cursor: 1,
    phase: 'working',
    yaw: 0,
    route: { position: distance, work: distance, unload: 0 },
  };
  const nav: ProductionNavigation = {
    engineOrigin: { x: 0, z: 0 },
    mobileDrill: true,
    minePoint: minePathPoint,
    rigClear: () => true,
    ground: { obstacles: [], sample: (p) => -Math.max(0, p.z - 3) * 0.32 },
  };
  const live = new Map([[home.id, home]]);
  return { state, unit, nav, live, plan: p };
}
describe('predictable mine geometry', () => {
  it('rejects a backward entrance or a goal above the surveyed portal without a zero-length route loop', () => {
    const p = plan('ramp', 12);
    p.mine!.portalRise = -16;
    expect(quarryPlanIssue(p)).toContain('stopping depth');
    delete p.mine!.portalRise;
    p.opening[0].z = p.opening[1].z = -37.5;
    p.opening[2].z = p.opening[3].z = 10.5;
    expect(quarryPlanIssue(p)).toContain('ahead');
  });
  it('quotes a traversable default entrance and rejects a short opening before starting', () => {
    const p = plan(),
      ctx = { surface: () => 0, spent: {}, resourcePoint: (p: { x: number; z: number }) => p };
    const quote = mineQuote(p, ctx);
    expect(quote.blocked, JSON.stringify(quote.blockedAt)).toBe(false);
    expect(quote.regolith).toBeGreaterThan(0);
    p.opening[2].z = p.opening[3].z = 23;
    expect(mineQuote(p, ctx).blocked).toBe(true);
  });
  it('fits the work radius, descends continuously and selects the correct floor on repeated turns', () => {
    const p = plan(),
      start = mineCoilStart(p),
      lap = 2 * Math.PI * MINE_RADIUS;
    expect(quarryPlanIssue(p)).toBe('');
    for (let s = 0; s <= mineRouteLength(p); s += 0.75) {
      const a = minePathPoint(p, s),
        b = minePathPoint(p, s + 0.75);
      expect(Math.hypot(a.x, a.z) + 3).toBeLessThan(64);
      expect(b.y).toBeLessThanOrEqual(a.y + 1e-6);
      expect(Math.abs(b.y - a.y)).toBeLessThanOrEqual(0.75 * 0.32 + 1e-6);
      if (s > start + 0.1) expect(minePathDistance(p, a)).toBeCloseTo(s, 6);
    }
    const a = minePathPoint(p, start + 25),
      b = minePathPoint(p, start + 25 + lap);
    expect(a.x).toBeCloseTo(b.x);
    expect(a.z).toBeCloseTo(b.z);
    expect(a.y - b.y).toBeCloseTo(lap * 0.1);
    expect(a.y - b.y).toBeGreaterThan(7.2 + 2);
    expect(minePathPoint(p, mineRouteLength(p)).y).toBeCloseTo(-60);
  });
  it('keeps the opening at the surface and cuts only the lower turn in a spiral', () => {
    const p = plan(),
      s = mineCoilStart(p) + 200,
      source = minePathPoint(p, s);
    const strokes = quarryWorkStrokes(p, source, () => 0)!;
    expect(strokes.length).toBeGreaterThan(0);
    expect(strokes.every((c) => c.center.y + c.axis.y <= source.y + 7.2 + 1e-6)).toBe(true);
    expect(strokes.some((c) => c.floorY < source.y)).toBe(true);
    expect(quarryFloor(p, base, { x: 9, z: 8 })).toBeUndefined();
    expect(quarryPlanIssue(plan('ramp', 24))).toContain('64 m');
  });
});
describe('mine movement and custody', () => {
  it('orients a return haul in the local terrain frame rather than wrapped geographic axes', () => {
    const f = fixture(5);
    f.nav.ground.sample = () => 0;
    f.nav.ground.frame = {
      id: 'rotated-fixture',
      project: (p) => ({ x: p.z, z: p.x }),
      unproject: (p) => ({ x: p.z, z: p.x }),
    };
    f.nav.minePoint = (_p, s) => ({ x: 0, y: 0, z: s });
    f.unit.terrC!.position = f.unit.terrC!.work = { x: 0, y: 0, z: 5 };
    holdTerrCOutput(f.unit, 'regolith');
    beginMineReturn(f.unit);
    for (let n = 0; n < 3; n++) advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1, 32);
    advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 0.1, 32);
    expect(f.unit.terrC!.yaw).toBeCloseTo(-Math.PI / 2);
    expect(f.unit.terrC!.route!.position).toBeCloseTo(4.85);
    expect(hopperSize(f.unit)).toBe(1);
  });
  it('moves only after a completed bench, in bounded steps, then resumes actual cutting', () => {
    const f = fixture();
    expect(advanceMineWork(home, f.state, f.unit, f.nav, f.live, 1)).toBe(false);
    expect(f.unit.mine?.frontier).toBe(0);
    f.unit.excavationWorkState = 'complete';
    for (let n = 0; n < 7; n++)
      expect(advanceMineWork(home, f.state, f.unit, f.nav, f.live, 1)).toBe(true);
    expect(f.unit.mine?.frontier).toBeCloseTo(2.5);
    expect(f.unit.excavationWorkState).toBe('working');
    expect(advanceMineWork(home, f.state, f.unit, f.nav, f.live, 1)).toBe(false);
    expect(home.globalPosition).toEqual(base);
    expect(f.state.groundSpent).toEqual({});
  });
  it.each(['obstacle', 'roof', 'unloaded', 'unsupported'] as const)(
    'retains the work position through a %s obstruction and recovers',
    (kind) => {
      const f = fixture();
      f.unit.excavationWorkState = 'complete';
      if (kind === 'obstacle') f.nav.ground.obstacles = [{ id: 'rock', x: 1, z: 1, radius: 1 }];
      if (kind === 'roof') f.nav.rigClear = () => false;
      if (kind === 'unloaded') f.nav.ground.sample = () => null;
      if (kind === 'unsupported') f.nav.ground.sample = (p) => (p.x > 1 ? -5 : 0);
      for (let n = 0; n < 4; n++) advanceMineWork(home, f.state, f.unit, f.nav, f.live, 1);
      expect(f.unit.mine?.frontier).toBe(0);
      expect(f.unit.status).toContain('blocked');
      const restored = restoreProduction(JSON.parse(JSON.stringify(f.state)));
      expect(restored.units.mine.mine?.advance).toBe(2.5);
      f.nav.ground.obstacles = [];
      f.nav.rigClear = () => true;
      f.nav.ground.sample = () => 0;
      advanceMineWork(home, restored, restored.units.mine, f.nav, f.live, 1);
      expect(restored.units.mine.mine?.frontier).toBe(0.75);
    }
  );
  it('fills an eight-unit hopper and unloads partially without overflow or duplication after reload', () => {
    const f = fixture(5);
    f.nav.ground.sample = () => 0;
    f.nav.minePoint = (p, s) => ({ x: 0, y: 0, z: s });
    f.unit.terrC!.position = f.unit.terrC!.work = { x: 0, y: 0, z: 5 };
    for (let n = 0; n < 7; n++) holdTerrCOutput(f.unit, 'regolith');
    expect(f.unit.terrC!.phase).toBe('working');
    expect(hopperSize(f.unit)).toBe(7);
    holdTerrCOutput(f.unit, 'regolith');
    expect(f.unit.terrC!.phase).toBe('return');
    f.unit.stock.regolith = 31;
    for (let n = 0; n < 14; n++) {
      const trip = advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1, 32);
      for (const [id, q] of Object.entries(trip.unloadedItems ?? {}))
        f.unit.stock[id] = (f.unit.stock[id] ?? 0) + q;
    }
    expect(f.unit.stock.regolith).toBe(32);
    expect(hopperSize(f.unit)).toBe(7);
    const restored = restoreProduction(JSON.parse(JSON.stringify(f.state))),
      u = restored.units.mine;
    u.stock.regolith = 0;
    let trip: ReturnType<typeof advanceTerrCLocal> | undefined;
    for (let n = 0; n < 4; n++) trip = advanceTerrCLocal(home, restored, u, f.nav, f.live, 1, 32);
    expect(trip!.unloadedItems).toEqual({ regolith: 7 });
    expect(hopperSize(u)).toBe(0);
    expect(u.terrC?.phase).toBe('outbound');
    expect(
      advanceTerrCLocal(home, restored, u, f.nav, f.live, 1, 32).unloadedItems
    ).toBeUndefined();
  });
  it('uses a commissioned landing, keeps full-lift cargo aboard, then transfers to physical parcels once', () => {
    const f = fixture(mineCoilStart(plan()) + 2 * Math.PI * MINE_RADIUS + 8),
      s = mineLanding(f.plan, f.unit.mine!.frontier);
    f.unit.mine!.lift = {
      built: 8,
      sections: 7,
      assembly: 0,
      parcels: [
        { item: 'regolith', amount: 8, remaining: 30 },
        { item: 'regolith', amount: 8, remaining: 20 },
      ],
    };
    for (let n = 0; n < 8; n++) holdTerrCOutput(f.unit, 'regolith');
    expect(f.unit.terrC!.route!.unload).toBeCloseTo(s);
    f.unit.terrC!.route!.position = s;
    f.unit.terrC!.position = minePathPoint(f.plan, s);
    for (let n = 0; n < 8; n++) advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1, 32);
    expect(hopperSize(f.unit)).toBe(8);
    expect(f.unit.terrC!.unloading).toBeUndefined();
    f.unit.mine!.lift.parcels = [];
    for (let n = 0; n < 4; n++) advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1, 32);
    expect(hopperSize(f.unit)).toBe(0);
    expect(f.unit.mine!.lift.parcels).toHaveLength(1);
    expect(f.unit.mine!.lift.parcels[0].remaining).toBeCloseTo(
      -minePathPoint(f.plan, s).y + mineSurfaceLength(f.plan)
    );
    expect(f.unit.stock).toEqual({});
  });
  it('retains a timed lift batch across reload and transfers only available capacity', () => {
    const f = fixture(mineCoilStart(plan()) + 2 * Math.PI * MINE_RADIUS + 8),
      s = mineLanding(f.plan, f.unit.mine!.frontier);
    f.unit.mine!.lift = {
      built: 8,
      sections: 7,
      assembly: 0,
      parcels: [
        { item: 'regolith', amount: 8, remaining: 30 },
        { item: 'regolith', amount: 7, remaining: 20 },
      ],
    };
    for (let n = 0; n < 8; n++) holdTerrCOutput(f.unit, 'regolith');
    f.unit.terrC!.route!.position = s;
    f.unit.terrC!.position = minePathPoint(f.plan, s);
    for (let n = 0; n < 9; n++) advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1, 32);
    expect(f.unit.terrC!.unloading).toEqual({ elapsed: 1, amount: 1, destination: 'lift' });
    expect(hopperSize(f.unit)).toBe(8);
    expect(f.unit.mine!.lift.parcels.reduce((n, p) => n + p.amount, 0)).toBe(15);
    const restored = restoreProduction(JSON.parse(JSON.stringify(f.state))),
      u = restored.units.mine;
    advanceTerrCLocal(home, restored, u, f.nav, f.live, 0, 32);
    expect(u.terrC!.unloading!.elapsed).toBe(1);
    for (let n = 0; n < 2; n++) advanceTerrCLocal(home, restored, u, f.nav, f.live, 1, 32);
    expect(hopperSize(u)).toBe(7);
    expect(u.mine!.lift!.parcels.reduce((n, p) => n + p.amount, 0)).toBe(16);
    expect(u.terrC!.phase).toBe('return');
    for (let n = 0; n < 3; n++) advanceTerrCLocal(home, restored, u, f.nav, f.live, 1, 32);
    expect(hopperSize(u)).toBe(7);
    expect(u.terrC!.unloading).toBeUndefined();
    u.mine!.lift!.parcels = [];
    for (let n = 0; n < 4; n++) advanceTerrCLocal(home, restored, u, f.nav, f.live, 1, 32);
    expect(hopperSize(u)).toBe(0);
    expect(u.mine!.lift!.parcels).toHaveLength(1);
    expect(u.mine!.lift!.parcels[0].amount).toBe(7);
    expect(u.terrC!.phase).toBe('outbound');
    expect(hopperSize(f.unit)).toBe(8);
  });
  it('replans a smaller home discharge batch when space is taken before commit', () => {
    const f = fixture();
    for (let n = 0; n < 8; n++) holdTerrCOutput(f.unit, 'regolith');
    for (let n = 0; n < 5; n++) advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1, 32);
    expect(f.unit.terrC!.unloading).toEqual({ elapsed: 1, amount: 8, destination: 'home' });
    f.unit.stock.regolith = 31;
    const replanned = advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1, 32);
    expect(replanned.unloadedItems).toBeUndefined();
    expect(f.unit.terrC!.unloading).toEqual({ elapsed: 0, amount: 1, destination: 'home' });
    expect(hopperSize(f.unit)).toBe(8);
    let accepted: ReturnType<typeof advanceTerrCLocal> | undefined;
    for (let n = 0; n < 3; n++)
      accepted = advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1, 32);
    expect(accepted!.unloadedItems).toEqual({ regolith: 1 });
    expect(hopperSize(f.unit)).toBe(7);
  });
  it('finishes depth by flushing a partial hopper, and explicit recall disables the mine', () => {
    const f = fixture(mineRouteLength(plan()));
    holdTerrCOutput(f.unit, 'regolith');
    advanceMineWork(home, f.state, f.unit, f.nav, f.live, 1);
    expect(f.unit.mine!.enabled).toBe(false);
    expect(f.unit.terrC!.phase).toBe('return');
    returnTerrCHome(f.unit);
    expect(f.unit.terrC!.route!.unload).toBe(0);
    expect(f.unit.terrC!.parkHome).toBe(true);
  });
});
describe('paid lift lifecycle', () => {
  it('holds an older replacement budget even while a mine is paused at home, then releases the hold on retirement', () => {
    const f = fixture();
    f.unit.mine!.enabled = false;
    delete f.unit.terrC;
    const order = {
      sourceId: home.id,
      key: 'old',
      itemId: 'regolith' as const,
      routes: [{ kind: 'manual' as const, truckId: 'truck', destinationId: 'storage' }],
      budget: 1,
      wait: 0,
    };
    f.state.quarries = { proven: true, orders: [order] };
    const ctx = { sites: [home], disabled: {}, powered: true, navigation: f.nav };
    expect(advanceQuarryOrders(f.state, ctx)).toBeUndefined();
    expect(dispatchProblem(f.state, order, ctx)).toContain('Retire');
    expect(commissionQuarries(f.state, [home])).toEqual([]);
    expect(f.state.quarries.orders[0].hold).toContain('Retire');
    expect(order.budget).toBe(1);
    delete f.unit.mine;
    delete f.unit.quarryPlan!.mine;
    commissionQuarries(f.state, [home]);
    expect(f.state.quarries.orders[0].hold).toBeUndefined();
  });
  it('holds completed assembly through worker wait and installs one reserved section after completion', () => {
    const f = fixture();
    f.unit.mine!.lift = { built: 0, sections: 15, assembly: 8, parcels: [] };
    f.nav.extendMineLift = () => ({ ready: false, pending: true, status: 'Preparing shaft' });
    advanceMineLift(home, f.state, f.unit, f.nav, 1);
    expect(f.unit.mine!.lift.sections).toBe(15);
    expect(f.unit.mine!.lift.assembly).toBe(8);
    const restored = restoreProduction(JSON.parse(JSON.stringify(f.state))),
      u = restored.units.mine;
    f.nav.extendMineLift = () => ({ ready: true, status: 'Done' });
    advanceMineLift(home, restored, u, f.nav, 1);
    expect(u.mine!.lift!.sections).toBe(14);
    expect(u.mine!.lift!.built).toBe(1);
    advanceMineLift(home, restored, u, f.nav, 1);
    expect(u.mine!.lift!.built).toBe(1);
  });
  it('requires power, holds parcels at a full home, and delivers remaining quantities exactly once', () => {
    const f = fixture();
    f.unit.mine!.enabled = false;
    f.unit.mine!.lift = {
      built: 3,
      sections: 0,
      assembly: 0,
      parcels: [{ item: 'regolith', amount: 8, remaining: 2 }],
    };
    f.unit.stock.regolith = 32;
    advanceMineLift(home, f.state, f.unit, f.nav, 0);
    expect(f.unit.mine!.lift.parcels[0].remaining).toBe(2);
    for (let n = 0; n < 5; n++) advanceMineLift(home, f.state, f.unit, f.nav, 1);
    expect(f.unit.mine!.lift.parcels[0].amount).toBe(8);
    expect(f.unit.stock.regolith).toBe(32);
    f.unit.stock.regolith = 28;
    advanceMineLift(home, f.state, f.unit, f.nav, 1);
    expect(f.unit.stock.regolith).toBe(32);
    expect(f.unit.mine!.lift.parcels[0].amount).toBe(4);
    f.unit.stock.regolith = 0;
    advanceMineLift(home, f.state, f.unit, f.nav, 1);
    expect(f.unit.stock.regolith).toBe(4);
    expect(f.unit.mine!.lift.parcels).toEqual([]);
  });
  it('rejects invalid budgets and over-capacity or malformed saved parcels', () => {
    expect(
      validMineState({
        enabled: true,
        frontier: 0,
        lift: { built: 0, sections: 35, assembly: 0, parcels: [] },
      })
    ).toBe(false);
    expect(
      validMineState({
        enabled: true,
        frontier: 0,
        lift: {
          built: 0,
          sections: 1,
          assembly: 0,
          parcels: [
            { item: 'regolith', amount: 8, remaining: 0 },
            { item: 'regolith', amount: 8, remaining: 0 },
            { item: 'regolith', amount: 1, remaining: 0 },
          ],
        },
      })
    ).toBe(false);
  });
});
