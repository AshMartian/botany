import { describe, expect, it } from 'vitest';
import { shoreLandingCandidates } from '@/models/navigation/LandingSites';
import { globeReliefPositions } from '@/models/navigation/GlobeRelief';
import { fromGlobe } from '@/models/navigation/AtlasCoordinates';

describe('orbital elevation guidance', () => {
  it('recommends separated terraces above planning water and refuses missing data', () => {
    const heights = new Float32Array(32 * 16).fill(124);
    heights.fill(100, 7 * 32, 8 * 32);
    const result = shoreLandingCandidates({ width: 32, height: 16, heights }, 100);
    expect(result).toHaveLength(3);
    expect(result.every((site) => site.margin >= 12 && site.elevation > 100)).toBe(true);
    expect(new Set(result.map((s) => s.point.x)).size).toBe(3);
    expect(shoreLandingCandidates({ width: 32, height: 16, heights }, 150)).toEqual([]);
    expect(
      shoreLandingCandidates({ width: 32, height: 16, heights: heights.fill(NaN) }, 100)
    ).toEqual([]);
  });
  it('raises real radial geometry without moving a selected geographic address', () => {
    const base = [2.5, 0, 0, 0, 2.5, 0, 0, 0, -2.5];
    const heights = new Float32Array(8).fill(512);
    const raised = globeReliefPositions(base, heights, 4, 2, 2.5);
    for (let i = 0; i < base.length; i += 3) {
      expect(Math.hypot(raised[i], raised[i + 1], raised[i + 2])).toBeCloseTo(2.62);
      expect(fromGlobe({ x: raised[i], y: raised[i + 1], z: raised[i + 2] })).toEqual(
        fromGlobe({ x: base[i], y: base[i + 1], z: base[i + 2] })
      );
    }
    const missing = globeReliefPositions(base, heights.fill(NaN), 4, 2, 2.5);
    expect([...missing]).toEqual(base);
  });
});
