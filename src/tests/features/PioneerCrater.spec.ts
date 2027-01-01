import { describe, expect, it } from 'vitest';
import { impactCrater, impactCraterHeight } from '@/models/starship/ImpactCrater';

describe('Pioneer impact crater profile', () => {
  it('increases and bounds the bowl and raised rim as impact speed increases', () => {
    const slow = impactCrater(7), fast = impactCrater(30), maximum = impactCrater(40);
    expect(fast.radius).toBeGreaterThan(slow.radius);
    expect(fast.depth).toBeGreaterThan(slow.depth);
    expect(fast.rimHeight).toBeGreaterThan(slow.rimHeight);
    expect(impactCrater(500)).toEqual(maximum);
  });

  it('has an excavated center, raised rim, and continuous edges', () => {
    const crater = impactCrater(20);
    expect(impactCraterHeight(0, crater)).toBe(-crater.depth);
    expect(impactCraterHeight(crater.radius, crater)).toBe(0);
    expect(impactCraterHeight(crater.radius * 1.25, crater)).toBeCloseTo(crater.rimHeight);
    expect(impactCraterHeight(crater.radius * 1.5, crater)).toBe(0);
  });

  it('rejects invalid speed and distance', () => {
    expect(() => impactCrater(Infinity)).toThrow();
    expect(() => impactCraterHeight(-1, impactCrater(10))).toThrow();
  });
});
