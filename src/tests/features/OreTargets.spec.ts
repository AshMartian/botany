import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import {
  bankOre,
  claimOre,
  discoverOre,
  newOreState,
  type OreDeposit,
} from '@/models/terrain/UndergroundOre';
import { oreToEngine } from '@/models/terrain/OreCoordinates';
import { newBorer } from '@/models/machines/Borer';
import {
  groupedOreTargets,
  drillOrigin,
  oreTargetAt,
  ORE_CYCLE_SECONDS,
} from '@/models/machines/OreTargets';
import { knownOreRows } from '@/models/machines/OreSurveyPresentation';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionNavigation,
} from '@/models/machines/Production';

let origin: Vector3;
beforeEach(() => {
  origin = WorldManager.getGlobalPlayerPosition();
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
});
afterEach(() => WorldManager.setGlobalPlayerPosition(origin));

function vein(x: number, z: number, frame: 'north' | 'raster' = 'raster'): OreDeposit {
  return {
    id: `ore-v1:${frame}:${x}:${z}`,
    itemId: (x + z) % 2 === 0 ? 'iron_ore' : 'silica_ore',
    center: { x: 24 * x + 12, y: -8, z: 24 * z + 12 },
    frame,
    radius: 3.8,
    capacity: 48,
    spent: 0,
    surfaceY: 0,
  };
}
const near = vein(0, 0),
  far = vein(1, 1),
  other = vein(1, 0);
const machine = {
  id: 'C',
  blueprintId: 'excavator_01',
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x: 22, y: 0, z: 22 },
};
function setup() {
  const s = newProduction();
  s.ore = discoverOre(newOreState(), [other, far, near, vein(1, 1, 'north'), vein(2, 2)]);
  const unit = unitFor(s, machine.id);
  unit.oreDepositId = far.id;
  unit.progress = 4;
  unit.oreCursor = 17;
  const mineOre = vi.fn<NonNullable<ProductionNavigation['mineOre']>>((site, state) => {
    const id = state.units[site.id].oreDepositId;
    if (!id || !state.ore || claimOre(state.ore, id, 1) !== 1) throw Error('Unfunded cut');
    return { status: 'Collected', itemId: state.ore.deposits[id].itemId };
  });
  const tick = (power = 1) =>
    advanceProduction(
      s,
      [machine],
      () => power,
      {},
      {
        engineOrigin: { x: 0, z: 0 },
        ground: { sample: () => 0, obstacles: [] },
        mineOre,
      }
    );
  return { s, unit, tick, mineOre, ore: s.ore };
}

it('counts only reachable, local reserves and keeps a working vein across origin changes', () => {
  const { ore } = setup();
  ore.deposits[far.id].spent = 42;
  WorldManager.setGlobalPlayerPosition(new Vector3(500, 0, 200));
  const rows = knownOreRows(ore, drillOrigin(machine), oreToEngine);
  const groups = groupedOreTargets(rows, far.id);
  expect(groups).toHaveLength(2);
  expect(groups.find((g) => g.itemId === 'iron_ore')).toMatchObject({
    count: 2,
    discovered: 4,
    remaining: 54,
    target: { deposit: { id: far.id } },
  });
  expect(oreTargetAt(machine, ore, 'iron_ore')?.deposit.id).toBe(near.id);
  expect(oreTargetAt(machine, ore, 'iron_ore', far.id)?.deposit.id).toBe(far.id);
  expect(oreTargetAt(machine, ore, 'silica_ore', far.id)?.deposit.id).toBe(other.id);
});
it('changes vein only after the final debit, then spends a fresh five seconds on the next vein', () => {
  const { s, unit, ore, tick, mineOre } = setup();
  ore.deposits[far.id].spent = 47;
  bankOre(ore, far.id, 2);
  bankOre(ore, near.id, 2);
  tick();
  expect(unit).toMatchObject({
    oreDepositId: near.id,
    oreCursor: 0,
    progress: 0,
    stock: { iron_ore: 1 },
  });
  expect(ore.deposits[far.id].spent).toBe(48);
  expect(ore.deposits[near.id].spent).toBe(0);
  expect(restoreProduction(JSON.parse(JSON.stringify(s))).units.C).toEqual(unit);
  for (let i = 1; i < ORE_CYCLE_SECONDS; i++) tick();
  expect(mineOre).toHaveBeenCalledTimes(1);
  tick();
  expect(unit.produced).toEqual({ iron_ore: 2 });
  expect(ore.deposits[near.id].spent).toBe(1);
  expect(ore.delivered).toEqual({ iron_ore: 0, silica_ore: 0 });
});
it('stays on the requested resource when exhausted and resumes after a local survey', () => {
  const { s, unit, ore, tick, mineOre } = setup();
  ore.deposits[far.id].spent = 48;
  delete ore.deposits[near.id];
  tick();
  expect(unit.oreDepositId).toBe(far.id);
  expect(unit.status).toMatch(/exhausted.*Iron Ore/);
  expect(mineOre).not.toHaveBeenCalled();
  s.ore = discoverOre(ore, [near]);
  tick();
  expect(unit).toMatchObject({ oreDepositId: near.id, oreCursor: 0, progress: 1 });
  expect(unit.stock).toEqual({});
});
it('never redirects a disabled, full or borer-controlled unit', () => {
  const { unit, ore, tick, mineOre } = setup();
  ore.deposits[far.id].spent = 48;
  tick(0);
  unit.stock.regolith = 32;
  tick();
  unit.stock.regolith = 0;
  unit.borer = newBorer(machine.position, 0, near.id);
  tick();
  expect(unit).toMatchObject({ oreDepositId: far.id, oreCursor: 17, progress: 4 });
  expect(mineOre).not.toHaveBeenCalled();
});

it('keeps an unknown legacy assignment safe until the player chooses a target', () => {
  const { unit, tick, mineOre } = setup();
  unit.oreDepositId = 'missing';
  tick();
  expect(unit.status).toMatch(/Survey and select/);
  expect(unit.stock).toEqual({});
  expect(mineOre).not.toHaveBeenCalled();
});
