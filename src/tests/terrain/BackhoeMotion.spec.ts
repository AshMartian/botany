import { describe, expect, it } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import { backhoeMotion, backhoeGrain, BACKHOE_HOPPER } from '@/models/terrain/BackhoeMotion';
import { validBackhoeScoop } from '@/models/terrain/BackhoeWorkPlan';

const next = { start: { x: -1, y: -3, z: 5 }, end: { x: -1, y: -3, z: 3.9 } };
const last = { start: { x: 1, y: -2.65, z: 5 }, end: { x: 1, y: -2.65, z: 3.9 } };
describe('bucket presentation around committed terrain work', () => {
  it('lifts the confirmed scoop before slewing and empties it before the next cut', () => {
    expect(backhoeMotion(0, next, last).contact).toEqual(last.end);
    expect(backhoeMotion(0.18, next, last).contact.y).toBeGreaterThan(2.7);
    expect(backhoeMotion(0.3, next, last).load).toBe(1);
    expect(backhoeMotion(0.46, next, last).load).toBeCloseTo(0.5);
    expect(backhoeMotion(0.52, next, last).contact).toEqual(BACKHOE_HOPPER);
    expect(backhoeMotion(0.84, next, last).contact).toEqual(next.start);
    expect(backhoeMotion(1, next, last).contact).toEqual(next.end);
    expect(backhoeMotion(1, next, last).load).toBe(0);
  });
  it('never loads or pours without a committed scoop and keeps stage boundaries continuous', () => {
    for (let i = 0; i <= 100; i++) {
      const motion = backhoeMotion(i / 100, next);
      expect(motion.load).toBe(0);
      expect(motion.unload).toBe(0);
    }
    for (const phase of [0.18, 0.4, 0.52, 0.72, 0.84]) {
      const before = backhoeMotion(phase - 1e-7, next, last).contact;
      const after = backhoeMotion(phase + 1e-7, next, last).contact;
      expect(Math.hypot(before.x - after.x, before.y - after.y, before.z - after.z)).toBeLessThan(
        1e-4
      );
    }
  });
  it('supports Babylon vector accessors through every stage without losing coordinates', () => {
    const vectors = (stroke: typeof next) => ({
      start: new Vector3(stroke.start.x, stroke.start.y, stroke.start.z),
      end: new Vector3(stroke.end.x, stroke.end.y, stroke.end.z),
    });
    for (let i = 0; i <= 100; i++) {
      const phase = i / 100;
      expect(backhoeMotion(phase, vectors(next), vectors(last))).toEqual(
        backhoeMotion(phase, next, last)
      );
    }
  });
  it('lands every unloading grain inside the hopper even when the lip starts outside its rear wall', () => {
    for (const lip of [
      { x: -0.4, y: 3.2, z: -1.94 },
      { x: 0.6, y: 2.4, z: -1.86 },
    ]) {
      for (let seed = 0; seed < 12; seed++) {
        expect(backhoeGrain(lip, 0, seed)).toEqual(lip);
        const landing = backhoeGrain(lip, 1, seed);
        expect(landing.x).toBeGreaterThan(-0.45);
        expect(landing.x).toBeLessThan(0.75);
        expect(landing.z).toBeGreaterThan(-1.7);
        expect(landing.z).toBeLessThan(-0.9);
        expect(landing.y).toBeCloseTo(1.1);
      }
    }
  });
  it('rejects malformed saved scoop receipts', () => {
    const scoop = {
      key: 'bucket-v2:test',
      ordinal: 3,
      center: next.start,
      axis: { x: 0, y: 0, z: 0.55 },
      radius: 0.65,
      volume: 0.7,
    };
    expect(validBackhoeScoop(scoop)).toBe(true);
    for (const value of [
      { ...scoop, volume: -1 },
      { ...scoop, ordinal: 216 },
      { ...scoop, center: { x: NaN, y: 0, z: 0 } },
      { ...scoop, axis: { x: 200, y: 0, z: 0 } },
    ])
      expect(validBackhoeScoop(value)).toBe(false);
  });
});
