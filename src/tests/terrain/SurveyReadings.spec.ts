// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readingsAt, veinReading, waterReading } from '@/models/terrain/SurveyReadings';
import {
  bankOre,
  candidatesNear,
  claimOre,
  discoverOre,
  newOreState,
} from '@/models/terrain/UndergroundOre';

const center = { x: 0, z: 0 };
const signal = { key: '0,0', frame: 'raster', ...center, left: 12 } as const;
const [deposit] = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0);

describe('survey contours and reserve readings', () => {
  it('reveals only discovered ore and reports remaining stock after claims, including depletion', () => {
    const fresh = newOreState();
    expect(veinReading(fresh, deposit.id, center)).toBeUndefined();
    const ore = discoverOre(fresh, [deposit]);
    expect(veinReading(ore, deposit.id, center)).toMatchObject({ left: 48, strength: 1 });
    bankOre(ore, deposit.id, 96);
    claimOre(ore, deposit.id, 12);
    expect(veinReading(ore, deposit.id, center)).toMatchObject({ left: 36, strength: 0.75 });
    claimOre(ore, deposit.id, 36);
    expect(veinReading(ore, deposit.id, center)).toMatchObject({ left: 0, strength: 0 });
  });
  it('uses the recorded water key and current pumped litres, never the old observation', () => {
    expect(waterReading(signal, { x: 120, z: 36 }, { '0,0': 8.5 })).toMatchObject({
      x: 120,
      z: 36,
      left: 3.5,
    });
    expect(waterReading({ ...signal, key: 'invalid' }, center, {})).toBeUndefined();
  });
  it('returns both resources at intersections and observes circular and half-open cell boundaries', () => {
    const vein = veinReading(discoverOre(newOreState(), [deposit]), deposit.id, center);
    const water = waterReading(signal, center, {});
    if (!vein || !water) throw Error('Expected both surveyed deposits');
    const readings = [vein, water];
    expect(readingsAt(readings, center)).toEqual([vein, water]);
    expect(readingsAt(readings, { x: vein.radius, z: 0 })).toEqual([vein, water]);
    expect(readingsAt(readings, { x: vein.radius, z: vein.radius })).toEqual([water]);
    expect(readingsAt(readings, { x: -6, z: 0 })).toEqual([water]);
    expect(readingsAt(readings, { x: 6, z: 0 })).toEqual([]);
  });
});
