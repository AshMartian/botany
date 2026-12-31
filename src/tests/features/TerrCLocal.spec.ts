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
    expect(f.unit.stock).toEqual({});
    f.tick();
    expect(f.unit.stock.regolith).toBe(1);
    expect(f.unit.terrC?.position).toEqual(home.globalPosition);
    expect(f.unit.terrC?.phase).toBe('outbound');
    for (let i = 0; i < 4; i++) f.tick();
    expect(f.unit.terrC?.phase).toBe('working');
    expect(f.unit.stock.regolith).toBe(1);
    expect(f.unit.terrC?.cargo).toBeUndefined();
  });
  it('retains a blocked carried load and exact route through save and reload', () => {
    const f = fixture();
    holdTerrCOutput(f.unit, 'iron_ore');
    f.nav.ground.obstacles = [{ id: 'rock', x: 104, z: 100, radius: 0.5 }];
    f.tick();
    expect(f.unit.status).toContain('Home route blocked');
    expect(f.unit.stock).toEqual({});
    expect(f.unit.terrC?.cargo).toBe('iron_ore');
    const restored = restoreProduction(JSON.parse(JSON.stringify(f.state)));
    expect(restored.units.C.terrC).toEqual(f.unit.terrC);
    f.nav.ground.obstacles = [];
    for (let i = 0; i < 4; i++) advanceProduction(restored, [home], () => 1, {}, f.nav);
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
    f.tick();
    expect(f.unit.stock.regolith).toBe(32);
    expect(f.unit.terrC?.cargo).toBeUndefined();
  });
  it('recalls an empty rig to its original home and clears only the local work pose', () => {
    const f = fixture();
    f.unit.oreDepositId = 'retained-vein';
    returnTerrCHome(f.unit);
    for (let i = 0; i < 4; i++) advanceTerrCLocal(home, f.state, f.unit, f.nav, f.live, 1);
    expect(f.unit.terrC).toBeUndefined();
    expect(f.unit.oreDepositId).toBe('retained-vein');
    expect(home.globalPosition).toEqual({ x: 100, y: 0, z: 100 });
  });
});
