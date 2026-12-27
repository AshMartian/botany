import { expect, it } from 'vitest';
import { shovelPlan } from '@/models/terrain/ShovelBrush';

const patch = Array.from({ length: 25 }, (_, i) => {
  const x = (i % 5) - 2,
    z = Math.floor(i / 5) - 2;
  return { x, z, height: 10, distance: Math.hypot(x, z) };
});

it('softens a high point without creating fill or crediting material', () => {
  const samples = patch.map((v) => (v.distance ? v : { ...v, height: 11 }));
  const smooth = shovelPlan(samples, 'Smooth', 0);
  expect(smooth.cost).toBe(0);
  expect(smooth.edits.reduce((n, e) => n + e.delta, 0)).toBeCloseTo(0, 6);
  expect(smooth.edits.filter((e) => e.delta > 0)).toHaveLength(4);
  expect(smooth.edits.find((e) => !e.v.distance)?.delta).toBeLessThan(0);
  expect(shovelPlan(patch, 'Smooth', 0).edits).toHaveLength(0);
});

it('levels toward a common grade and charges for imported soil only', () => {
  expect(shovelPlan(patch, 'Flatten', 10).cost).toBe(0);
  expect(shovelPlan(patch, 'Flatten', 10.1).cost).toBe(1);
  const cut = shovelPlan(patch, 'Flatten', 9);
  expect(cut.cost).toBe(0);
  expect(cut.edits[0].delta).toBeGreaterThan(-0.45);
  expect(cut.edits.find((e) => !e.v.distance)?.delta).toBeCloseTo(-0.45);
  const balanced = patch.map((v) => ({ ...v, height: 10 + v.x * 0.13 }));
  expect(shovelPlan(balanced, 'Flatten', 10).cost).toBe(0);
});

it('applies a radial stroke between vertices and never charges an empty footprint', () => {
  const samples = patch.map((v) => ({ ...v, distance: Math.hypot(v.x - 0.5, v.z - 0.5) }));
  const stroke = shovelPlan(samples, 'Raise', 10);
  expect(stroke.cost).toBe(1);
  const peak = Math.max(...stroke.edits.map((e) => e.delta));
  expect(stroke.edits.filter((e) => e.delta === peak)).toHaveLength(4);
  expect(shovelPlan([], 'Raise', 0).cost).toBe(0);
  expect(shovelPlan([], 'Dig', 0).cost).toBe(0);
});

it('casts a seeded lip with the same net cut on complete and protected footprints', () => {
  const dig = (grid: typeof patch) => shovelPlan(grid, 'Dig', 10);
  const full = dig(patch);
  expect(full.cost).toBe(-1);
  expect(full.edits.find((e) => !e.v.distance)?.delta).toBe(-0.38);
  expect(full.edits.some((e) => e.delta > 0.01)).toBe(true);
  const shifted = patch.map((v) => ({ ...v, x: v.x + 127 }));
  expect(full.edits.map((e) => e.delta)).not.toEqual(dig(shifted).edits.map((e) => e.delta));
  for (const grid of [
    patch,
    patch.filter((v) => v.x >= 0),
    patch.filter((v) => v.z === 0),
    shifted,
  ]) {
    const entries = dig(grid).edits;
    const radial = grid.reduce((sum, v) => {
      const u = Math.max(0, 1 - v.distance / 1.65);
      return sum - 0.38 * u * u * (3 - 2 * u);
    }, 0);
    expect(entries.reduce((sum, e) => sum + e.delta, 0)).toBeCloseTo(radial, 6);
    for (const { v, delta } of entries) {
      expect(grid).toContain(v);
      expect(delta).toBeCloseTo(
        dig([...grid].reverse()).edits.find((e) => e.v === v)?.delta ?? 0,
        9
      );
    }
  }
});
