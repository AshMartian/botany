// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { oreWorkStrokes, ORE_WORK_MAX_STROKES } from '@/models/terrain/OreWorkPlan';
import type { OreDeposit } from '@/models/terrain/UndergroundOre';

const source = { x: 0, y: 5, z: 0 };
const deposit: OreDeposit = {
  id: 'ore-v1:raster:0:0',
  itemId: 'iron_ore',
  center: { x: 12, y: -3, z: 8 },
  radius: 3.75,
  capacity: 48,
  spent: 0,
  surfaceY: 5,
};

describe('finite ore work strokes', () => {
  it('starts outside the excavator and connects an access path to the vein without gaps', () => {
    const strokes = oreWorkStrokes(source, deposit);
    const access = strokes.filter((stroke) => stroke.phase === 'access');
    expect(strokes.length).toBeLessThanOrEqual(ORE_WORK_MAX_STROKES);
    expect(Math.hypot(access[0].center.x, access[0].center.z)).toBeCloseTo(4, 10);
    expect(access[0].center.y).toBeCloseTo(source.y - 0.45, 10);
    expect(access.at(-1)!.center).toEqual(deposit.center);
    for (let i = 0; i < access.length; i++) {
      expect(access[i].radius).toBe(1.4);
      expect(
        Math.hypot(access[i].center.x - source.x, access[i].center.z - source.z)
      ).toBeGreaterThan(3.5);
      if (i > 0)
        expect(
          Math.hypot(
            access[i].center.x - access[i - 1].center.x,
            access[i].center.y - access[i - 1].center.y,
            access[i].center.z - access[i - 1].center.z
          )
        ).toBeLessThanOrEqual(1.25 + 1e-10);
    }
  });

  it('mines a deterministic center-out filtered 5×5×5 lattice and survives JSON reload', () => {
    const strokes = oreWorkStrokes(source, deposit);
    const mining = strokes.filter((stroke) => stroke.phase === 'ore');
    expect(mining).toHaveLength(117);
    expect(mining[0].center).toEqual(deposit.center);
    let prior = -Infinity;
    for (const stroke of mining) {
      const distance = Math.hypot(
        stroke.center.x - deposit.center.x,
        stroke.center.y - deposit.center.y,
        stroke.center.z - deposit.center.z
      );
      expect(distance).toBeLessThanOrEqual(deposit.radius + 0.8 + 1e-10);
      expect(distance).toBeGreaterThanOrEqual(prior - 1e-10);
      expect(stroke.radius).toBe(1.35);
      prior = distance;
    }
    expect(
      oreWorkStrokes(JSON.parse(JSON.stringify(source)), JSON.parse(JSON.stringify(deposit)))
    ).toEqual(strokes);
    expect(deposit.spent).toBe(0);
  });

  it('stays bounded at extreme eligible range/depth and supports metric negative chart coordinates', () => {
    const far = { ...deposit, center: { x: 24, y: -19, z: 0 } };
    expect(oreWorkStrokes(source, far).length).toBeLessThanOrEqual(ORE_WORK_MAX_STROKES);
    const shiftedSource = { x: -10000, y: 5, z: -20000 };
    const shiftedDeposit = {
      ...deposit,
      center: { x: shiftedSource.x + 12, y: -3, z: shiftedSource.z + 8 },
      frame: 'north' as const,
    };
    const shifted = oreWorkStrokes(shiftedSource, shiftedDeposit);
    const original = oreWorkStrokes(source, deposit);
    expect(shifted).toHaveLength(original.length);
    for (let i = 0; i < shifted.length; i++) {
      expect(shifted[i].center.x - shiftedSource.x).toBeCloseTo(original[i].center.x, 8);
      expect(shifted[i].center.y).toBe(original[i].center.y);
      expect(shifted[i].center.z - shiftedSource.z).toBeCloseTo(original[i].center.z, 8);
      expect(shifted[i].phase).toBe(original[i].phase);
    }
  });

  it('rejects out-of-range, nonfinite and unsupported vein geometry without mutating inputs', () => {
    for (const center of [
      { x: 5.99, y: -3, z: 0 },
      { x: 24.01, y: -3, z: 0 },
      { x: 12, y: -19.01, z: 0 },
      { x: NaN, y: -3, z: 0 },
    ])
      expect(() => oreWorkStrokes(source, { ...deposit, center })).toThrow(/work order/);
    expect(() => oreWorkStrokes(source, { ...deposit, radius: Infinity })).toThrow(/geometry/);
    expect(() => oreWorkStrokes({ ...source, z: Infinity }, deposit)).toThrow(/geometry/);
  });
});
