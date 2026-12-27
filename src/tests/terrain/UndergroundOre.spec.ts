// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  bankOre,
  candidatesNear,
  claimOre,
  discoverOre,
  newOreState,
  ORE_RASTER_WIDTH,
  oreLeft,
  validOreState,
  type OreDeposit,
} from '@/models/terrain/UndergroundOre';

function nearby(): OreDeposit[] {
  return candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0);
}
function first() {
  return nearby().find((deposit) => deposit.id === 'ore-v1:raster:0:0')!;
}

describe('deterministic underground ore and finite claims', () => {
  it('places disjoint deterministic bodies below native terrain, with both kinds within 48 metres', () => {
    const deposits = nearby();
    expect(new Set(deposits.map((deposit) => deposit.itemId))).toEqual(
      new Set(['iron_ore', 'silica_ore'])
    );
    expect(deposits).toEqual(nearby());
    for (const deposit of deposits) {
      expect(deposit.surfaceY - deposit.center.y).toBeGreaterThanOrEqual(6);
      expect(deposit.surfaceY - deposit.center.y).toBeLessThanOrEqual(10);
      expect(deposit.radius).toBeGreaterThanOrEqual(3.5);
      expect(deposit.radius).toBeLessThanOrEqual(4);
      expect(deposit.capacity).toBe(48);
      for (const other of deposits)
        if (other.id !== deposit.id)
          expect(
            Math.hypot(
              other.center.x - deposit.center.x,
              other.center.y - deposit.center.y,
              other.center.z - deposit.center.z
            )
          ).toBeGreaterThan(deposit.radius + other.radius);
    }
    for (const x of [-100, 0, 101])
      for (const z of [-70, 0, 142])
        expect(
          new Set(candidatesNear({ x, y: 0, z }, 48, () => 0).map((deposit) => deposit.itemId)).size
        ).toBe(2);
    expect(candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => null)).toEqual([]);
  });

  it('keeps chart identities separate and requires metric global coordinates rather than engine origins', () => {
    const raster = first();
    const north = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0, 'north').find(
      (deposit) => deposit.id === 'ore-v1:north:0:0'
    )!;
    const south = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0, 'south').find(
      (deposit) => deposit.id === 'ore-v1:south:0:0'
    )!;
    expect(north.center).toEqual(raster.center);
    expect(new Set([raster.id, north.id, south.id]).size).toBe(3);
    const state = discoverOre(newOreState(), [raster, north, south]);
    expect(validOreState(state)).toBe(true);
    // A player rebase is not an input to the pure generator.
    expect(
      candidatesNear({ x: raster.center.x, y: 0, z: raster.center.z }, 8, () => 0).find(
        (deposit) => deposit.id === raster.id
      )
    ).toEqual(raster);
  });

  it('uses one canonical vein and depletion ledger across the raster longitude seam', () => {
    const sampledWest: number[] = [],
      sampledEast: number[] = [];
    const west = candidatesNear({ x: -12, y: 0, z: 12 }, 20, (x) => {
      sampledWest.push(x);
      return 0;
    }).find((deposit) => deposit.id === 'ore-v1:raster:767:0')!;
    const east = candidatesNear({ x: ORE_RASTER_WIDTH - 12, y: 0, z: 12 }, 20, (x) => {
      sampledEast.push(x);
      return 0;
    }).find((deposit) => deposit.id === west.id)!;
    expect(west).toEqual(east);
    expect(west.center.x).toBeGreaterThan(ORE_RASTER_WIDTH - 24);
    expect(sampledWest.some((x) => x < 0)).toBe(true);
    expect(sampledWest).toContain(west.center.x - ORE_RASTER_WIDTH);
    expect(sampledEast).toContain(east.center.x);
    const state = discoverOre(newOreState(), [west]);
    bankOre(state, west.id, 6);
    expect(claimOre(state, west.id, 2)).toBe(2);
    const restored = discoverOre(JSON.parse(JSON.stringify(state)), [east]);
    expect(Object.keys(restored.deposits)).toEqual([west.id]);
    expect(restored.deposits[west.id].spent).toBe(2);
    expect(restored.loose[west.id]).toBe(2);
    expect(validOreState(restored)).toBe(true);
    const invalidWest = {
      ...west,
      id: 'ore-v1:raster:-1:0',
      center: { ...west.center, x: west.center.x - ORE_RASTER_WIDTH },
    };
    expect(validOreState({ ...newOreState(), deposits: { [invalidWest.id]: invalidWest } })).toBe(
      false
    );
    const invalidEast = {
      ...east,
      id: 'ore-v1:raster:768:0',
      center: { ...east.center, x: east.center.x + 24 },
    };
    expect(validOreState({ ...newOreState(), deposits: { [invalidEast.id]: invalidEast } })).toBe(
      false
    );
    const polar = candidatesNear({ x: -12, y: 0, z: 12 }, 20, () => 0, 'north').find(
      (deposit) => deposit.id === 'ore-v1:north:-1:0'
    )!;
    expect(polar.center.x).toBeLessThan(0);
    expect(validOreState(discoverOre(newOreState(), [polar]))).toBe(true);
  });

  it('discovers without granting and retains original geometry, frame, geography and depletion on rediscovery', () => {
    const deposit = { ...first(), geographicCenter: { x: 1000, y: 0, z: 2000 } };
    const empty = newOreState();
    const state = discoverOre(empty, [deposit]);
    expect(empty.deposits).toEqual({});
    expect(state.loose).toEqual({});
    expect(state.delivered).toEqual({ iron_ore: 0, silica_ore: 0 });
    bankOre(state, deposit.id, 5);
    expect(claimOre(state, deposit.id, 1)).toBe(1);
    const restored = JSON.parse(JSON.stringify(state));
    const shifted = {
      ...deposit,
      surfaceY: 100,
      center: { ...deposit.center, y: deposit.center.y + 100 },
      radius: 3.5,
      spent: 0,
    };
    const surveyed = discoverOre(restored, [shifted]);
    expect(surveyed.deposits[deposit.id]).toEqual(state.deposits[deposit.id]);
    expect(surveyed.loose[deposit.id]).toBe(3);
    expect(surveyed.deposits[deposit.id].spent).toBe(1);
    expect(validOreState(surveyed)).toBe(true);
    expect(surveyed.deposits[deposit.id].geographicCenter).toEqual(deposit.geographicCenter);
  });

  it('banks exact physical volume, claims at two cubic metres per unit, and never fabricates delivery receipts', () => {
    const deposit = first(),
      state = discoverOre(newOreState(), [deposit]);
    expect(bankOre(state, deposit.id, 3.75)).toBe(3.75);
    expect(claimOre(state, deposit.id, 50)).toBe(1);
    expect(state.loose[deposit.id]).toBe(1.75);
    expect(state.deposits[deposit.id].spent).toBe(1);
    expect(oreLeft(state, deposit.id)).toBe(47);
    bankOre(state, deposit.id, 0.25);
    expect(claimOre(state, deposit.id, 0)).toBe(0);
    expect(claimOre(state, deposit.id, 1)).toBe(1);
    expect(state.loose[deposit.id]).toBe(0);
    expect(state.delivered).toEqual({ iron_ore: 0, silica_ore: 0 });
    expect(state.deposits[deposit.id].spent * 2 + state.loose[deposit.id]).toBe(4);
  });

  it('caps finite claims at 48 units while preserving excess unclaimable physical rubble', () => {
    const deposit = first(),
      state = discoverOre(newOreState(), [deposit]);
    bankOre(state, deposit.id, 110);
    expect(claimOre(state, deposit.id, 1000)).toBe(48);
    expect(oreLeft(state, deposit.id)).toBe(0);
    expect(state.loose[deposit.id]).toBe(14);
    expect(claimOre(state, deposit.id, 1)).toBe(0);
    expect(validOreState(JSON.parse(JSON.stringify(state)))).toBe(true);
    expect(() => bankOre(state, deposit.id, 1000)).toThrow(/body volume/);
    expect(state.loose[deposit.id]).toBe(14);
  });

  it('rejects malformed and future states without resetting known ore', () => {
    const deposit = first(),
      state = discoverOre(newOreState(), [deposit]);
    expect(validOreState(newOreState())).toBe(true);
    for (const invalid of [
      null,
      [],
      { ...state, version: 2 },
      { ...state, delivered: { iron_ore: -1, silica_ore: 0 } },
      { ...state, loose: { missing: 4 } },
      { ...state, deposits: { [deposit.id]: { ...deposit, frame: 'south' } } },
      {
        ...state,
        deposits: { [deposit.id]: { ...deposit, center: { ...deposit.center, y: NaN } } },
      },
      { ...state, deposits: { [deposit.id]: { ...deposit, spent: 49 } } },
      {
        ...state,
        deposits: { [deposit.id]: { ...deposit, geographicCenter: { x: Infinity, y: 0, z: 0 } } },
      },
    ])
      expect(validOreState(invalid)).toBe(false);
    expect(() => bankOre(state, 'missing', 1)).toThrow(/Invalid/);
    expect(() => claimOre(state, deposit.id, 1.5)).toThrow(/Invalid/);
    expect(() => candidatesNear({ x: 0, y: 0, z: 0 }, Infinity, () => 0)).toThrow(/bounds/);
  });
});
