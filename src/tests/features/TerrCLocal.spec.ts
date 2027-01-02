import { commissionQuarries } from '@/models/machines/QuarryOrders';
import { quarryReserve } from '@/models/machines/QuarrySurvey';
import { groundDeposit } from '@/models/machines/Production';
import { describe, expect, it } from 'vitest';
import {
  advanceTerrCLocal,
  holdTerrCOutput,
  returnTerrCHome,
  terrCWorkSite,
  validTerrCLocal,
} from '@/models/machines/TerrCLocal';
import {
  newProduction,
  restoreProduction,
  unitFor,
  advanceProduction,
  type ProductionNavigation,
  type ProductionSite,
} from '@/models/machines/Production';
const home: ProductionSite = {
  id: 'C',
  blueprintId: 'excavator_01',
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x: 100, y: 0, z: 100 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
};
function fixture() {
  const state = newProduction(),
    unit = unitFor(state, 'C');
  unit.terrC = {
    position: { x: 106, y: 0, z: 100 },
    work: { x: 106, y: 0, z: 100 },
    trail: [
      { x: 100, y: 0, z: 100 },
      { x: 103, y: 0, z: 100 },
      { x: 106, y: 0, z: 100 },
    ],
    cursor: 2,
    phase: 'working',
    yaw: Math.PI / 2,
  };
  const nav: ProductionNavigation = {
    engineOrigin: { x: 100, z: 100 },
    mobileDrill: true,
    ground: { obstacles: [], sample: () => 0 },
  };
  const live = new Map([['C', home]]);
  return { state, unit, nav, live, tick: () => advanceProduction(state, [home], () => 1, {}, nav) };
}
describe('Terr-C mobile work keeps its home and resource custody', () => {
  it('changes the working pose without moving the home or its freight ports', () => {
    const { unit } = fixture();
    const working = terrCWorkSite(home, unit, { x: 100, z: 100 });
    expect(working.position).toEqual({ x: 6, y: 0, z: 0 });
    expect(home.globalPosition).toEqual({ x: 100, y: 0, z: 100 });
    expect(validTerrCLocal(unit.terrC!)).toBe(true);
  });
  it('holds each paid load through return, unloads once at home and travels back before working', () => {
    const f = fixture();
    expect(holdTerrCOutput(f.unit, 'regolith')).toBe(true);
    expect(f.unit.stock).toEqual({});
    f.tick();
    f.tick();
    f.tick();
    expect(f.unit.terrC?.position).toEqual({ x: 106, y: 0, z: 100 });
    expect(f.unit.terrC?.stowRemaining).toBeUndefined();
    for (let i = 0; i < 4; i++) f.tick();
    expect(f.unit.terrC?.stowRemaining).toBe(3);
    expect(f.unit.terrC?.yaw).toBeCloseTo(0);
    expect(f.unit.terrC?.unloading).toBeUndefined();
    for (let i = 0; i < 4; i++) f.tick();
    expect(f.unit.terrC?.unloading).toEqual({ elapsed: 0, amount: 1, destination: 'home' });
    expect(f.unit.terrC?.cargo).toBe('regolith');
    f.tick();
    f.tick();
    expect(f.unit.stock).toEqual({});
    f.tick();
    expect(f.unit.stock.regolith).toBe(1);
    expect(f.unit.terrC?.position).toEqual(home.globalPosition);
    expect(f.unit.terrC?.phase).toBe('outbound');
    for (let i = 0; i < 7; i++) f.tick();
    expect(f.unit.terrC?.phase).toBe('working');
    expect(f.unit.stock.regolith).toBe(1);
    expect(f.unit.terrC?.cargo).toBeUndefined();
  });
  it('retains a blocked carried load and exact route through save and reload', () => {
    const f = fixture();
    holdTerrCOutput(f.unit, 'iron_ore');
    f.nav.ground.obstacles = [{ id: 'rock', x: 104, z: 100, radius: 0.5 }];
    for (let i = 0; i < 4; i++) f.tick();
    expect(f.unit.status).toContain('Home route blocked');
    expect(f.unit.stock).toEqual({});
    expect(f.unit.terrC?.cargo).toBe('iron_ore');
    const restored = restoreProduction(JSON.parse(JSON.stringify(f.state)));
    expect(restored.units.C.terrC).toEqual(f.unit.terrC);
    f.nav.ground.obstacles = [];
    for (let i = 0; i < 11; i++) advanceProduction(restored, [home], () => 1, {}, f.nav);
    expect(restored.units.C.stock.iron_ore).toBe(1);
    expect(f.unit.stock).toEqual({});
  });
  it('holds cargo at a full home buffer until space is available', () => {
    const f = fixture();
    holdTerrCOutput(f.unit, 'regolith');
    f.unit.stock.regolith = 32;
    for (let i = 0; i < 7; i++) f.tick();
    expect(f.unit.stock.regolith).toBe(32);
    expect(f.unit.terrC?.cargo).toBe('regolith');
    f.unit.stock.regolith = 31;
    for (let i = 0; i < 7; i++) f.tick();
    expect(f.unit.stock.regolith).toBe(32);
    expect(f.unit.terrC?.cargo).toBeUndefined();
  });
  it('recalls an empty rig to its original home and clears only the local work pose', () => {
    const f = fixture();
    f.unit.oreDepositId = 'retained-vein';
    returnTerrCHome(f.unit);
    for (let i = 0; i < 7; i++) advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1);
    expect(f.unit.terrC).toBeUndefined();
    expect(f.unit.oreDepositId).toBe('retained-vein');
    expect(home.globalPosition).toEqual({ x: 100, y: 0, z: 100 });
  });
  it('persists departure stowing and does not move the chassis without power', () => {
    const f = fixture();
    holdTerrCOutput(f.unit, 'regolith');
    f.tick();
    expect(f.unit.terrC?.stowRemaining).toBe(2);
    const restored = restoreProduction(JSON.parse(JSON.stringify(f.state))),
      u = restored.units.C;
    const before = JSON.stringify(u.terrC);
    advanceTerrCLocal(home, restored, u, f.nav, f.live, 0);
    expect(JSON.stringify(u.terrC)).toBe(before);
    for (let i = 0; i < 2; i++) advanceTerrCLocal(home, restored, u, f.nav, f.live, 1);
    expect(u.terrC?.position).toEqual({ x: 106, y: 0, z: 100 });
    expect(u.terrC?.stowRemaining).toBeUndefined();
  });
  it('orients breadcrumb travel from the actual local terrain segment', () => {
    const f = fixture();
    f.nav.ground.frame = {
      id: 'rotated-breadcrumb-frame',
      project: (p) => ({ x: p.z, z: p.x }),
      unproject: (p) => ({ x: p.z, z: p.x }),
    };
    holdTerrCOutput(f.unit, 'regolith');
    for (let i = 0; i < 4; i++) f.tick();
    expect(f.unit.terrC?.position.x).toBeCloseTo(104.5);
    expect(Math.abs(f.unit.terrC!.yaw)).toBeCloseTo(Math.PI);
    expect(f.unit.terrC?.pitch).toBeCloseTo(0);
  });
  it('reloads mid-discharge, pauses without power, and commits its carried unit exactly once', () => {
    const f = fixture();
    holdTerrCOutput(f.unit, 'iron_ore');
    for (let i = 0; i < 12; i++) f.tick();
    expect(f.unit.terrC?.unloading?.elapsed).toBe(1);
    expect(f.unit.stock).toEqual({});
    const restored = restoreProduction(JSON.parse(JSON.stringify(f.state))),
      u = restored.units.C;
    const progress = JSON.stringify(u.terrC);
    advanceTerrCLocal(home, restored, u, f.nav, f.live, 0);
    expect(JSON.stringify(u.terrC)).toBe(progress);
    for (let i = 0; i < 2; i++) advanceProduction(restored, [home], () => 1, {}, f.nav);
    expect(u.stock.iron_ore).toBe(1);
    expect(u.terrC?.cargo).toBeUndefined();
    expect(u.terrC?.unloading).toBeUndefined();
    for (let i = 0; i < 3; i++) advanceProduction(restored, [home], () => 1, {}, f.nav);
    expect(u.stock.iron_ore).toBe(1);
    expect(f.unit.terrC?.cargo).toBe('iron_ore');
  });
  it('stops pouring if the home fills during discharge and resumes with custody intact', () => {
    const f = fixture();
    holdTerrCOutput(f.unit, 'regolith');
    for (let i = 0; i < 12; i++) f.tick();
    f.unit.stock.regolith = 32;
    f.tick();
    expect(f.unit.terrC?.unloading).toEqual({
      elapsed: 1,
      amount: 1,
      destination: 'home',
      blocked: true,
    });
    expect(f.unit.terrC?.cargo).toBe('regolith');
    f.unit.stock.regolith = 31;
    f.tick();
    expect(f.unit.terrC?.unloading?.elapsed).toBe(2);
    expect(f.unit.terrC?.unloading?.blocked).toBeUndefined();
    f.tick();
    expect(f.unit.stock.regolith).toBe(32);
    expect(f.unit.terrC?.cargo).toBeUndefined();
  });
  it('recall restarts an uncommitted discharge and parks with exactly one received unit', () => {
    const f = fixture();
    holdTerrCOutput(f.unit, 'regolith');
    for (let i = 0; i < 12; i++) f.tick();
    returnTerrCHome(f.unit);
    expect(f.unit.terrC?.unloading).toBeUndefined();
    expect(f.unit.terrC?.cargo).toBe('regolith');
    for (let i = 0; i < 7; i++) f.tick();
    expect(f.unit.terrC).toBeUndefined();
    expect(f.unit.stock.regolith).toBe(1);
  });
  it('accepts legacy local saves and rejects impossible discharge amounts and timers', () => {
    const f = fixture();
    expect(validTerrCLocal(f.unit.terrC!)).toBe(true);
    holdTerrCOutput(f.unit, 'regolith');
    for (const unloading of [
      { elapsed: -1, amount: 1, destination: 'home' },
      { elapsed: 4, amount: 1, destination: 'home' },
      { elapsed: 1, amount: 2, destination: 'home' },
      { elapsed: 1, amount: 1, destination: 'lift' },
      { elapsed: 1, amount: 1, destination: 'home', blocked: false },
    ])
      expect(validTerrCLocal({ ...f.unit.terrC!, unloading } as any)).toBe(false);
    expect(validTerrCLocal({ ...f.unit.terrC!, stowRemaining: 4 })).toBe(false);
  });
});

it('quotes the working reserve and defers quarry retirement until the mobile rig is home', () => {
  const f = fixture();
  f.unit.terrC!.work.x += 24;
  const working = { ...home, globalPosition: f.unit.terrC!.work };
  expect(quarryReserve(home, f.state)?.key).toBe(groundDeposit(working, {}).key);
  const candidate = {
    position: { x: 150, y: 0, z: 100 },
    key: 'next-cell',
    itemId: 'regolith' as const,
    left: 10,
    capacity: 10,
    distance: 50,
  };
  f.state.quarries = {
    orders: [
      { sourceId: 'C', key: 'old', itemId: 'regolith', budget: 1, wait: 0, routes: [], candidate },
    ],
  };
  const next = {
    ...home,
    id: 'replacement',
    globalPosition: candidate.position,
    replacesQuarryId: 'C',
  };
  expect(commissionQuarries(f.state, [home, next])).toEqual([]);
  expect(f.state.quarries.orders[0].sourceId).toBe('C');
  expect(f.state.quarries.orders[0].hold).toContain('Return Terr-C home');
  delete f.unit.terrC;
  expect(commissionQuarries(f.state, [home])).toEqual([]);
  expect(f.state.quarries.orders[0].hold).toBeUndefined();
});
