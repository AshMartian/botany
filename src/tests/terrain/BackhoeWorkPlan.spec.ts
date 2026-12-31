import { describe, expect, it } from 'vitest';
import {
  BACKHOE_STROKES,
  BACKHOE_REACH,
  backhoeStroke,
  backhoeWorkKey,
} from '@/models/terrain/BackhoeWorkPlan';

describe('bounded overlapping backhoe benches', () => {
  const source = { x: 100, y: 20, z: -80 };
  it('starts with a shallow bucket, overlaps adjacent swaths and descends below the surface', () => {
    const first = backhoeStroke(source, 0, 0, 20)!;
    expect(first.center.y - first.radius).toBeCloseTo(19.85);
    expect(first.radius).toBeLessThanOrEqual(0.65);
    expect(BACKHOE_STROKES).toBeLessThanOrEqual(256);
    // Transverse/vertical cell corners must lie inside a cut, unlike the old 2 m sphere grid.
    expect(Math.hypot(0.85 / 2, 0.35 / 2)).toBeLessThan(first.radius * 0.82);
    expect(2 * Math.hypot(first.axis.x, first.axis.z)).toBeGreaterThan(0.9);
    const last = backhoeStroke(source, 0, BACKHOE_STROKES - 1, 20)!;
    expect(last.center.y - last.radius).toBeCloseTo(14);
    expect(backhoeStroke(source, 0, BACKHOE_STROKES, 20)).toBeUndefined();
  });
  it('rotates the same physical workface with the chassis and enforces the full tool reach', () => {
    let deep = 0;
    for (let i = 0; i < BACKHOE_STROKES; i++) {
      const a = backhoeStroke(source, 0, i, 20)!,
        b = backhoeStroke(source, Math.PI / 2, i, 20)!;
      expect(b.center.x - source.x).toBeCloseTo(a.center.z - source.z);
      expect(b.center.z - source.z).toBeCloseTo(-(a.center.x - source.x));
      if (a.reachable) {
        expect(
          Math.hypot(a.center.x - source.x, a.center.y - source.y - 1.2, a.center.z - source.z) +
            1.2
        ).toBeLessThanOrEqual(BACKHOE_REACH);
        deep = Math.max(deep, a.depth);
      }
    }
    expect(deep).toBe(6);
  });
  it('keeps the cursor stable across reload and distinguishes a relocated rig or a different chart', () => {
    const id = backhoeWorkKey('rig', source);
    expect(backhoeWorkKey('rig', JSON.parse(JSON.stringify(source)))).toBe(id);
    expect(backhoeWorkKey('rig', { ...source, x: 110 })).not.toBe(id);
    expect(backhoeWorkKey('rig', source, 'north')).not.toBe(id);
  });
});
