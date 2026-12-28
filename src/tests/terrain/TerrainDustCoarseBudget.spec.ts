import { expect, it, vi } from 'vitest';
const probe = vi.hoisted(() => ({ calls: 0 }));
vi.mock('simplex-noise', async (importOriginal) => {
  const actual = await importOriginal<typeof import('simplex-noise')>();
  return {
    ...actual,
    createNoise2D: (...args: Parameters<typeof actual.createNoise2D>) => {
      const noise = actual.createNoise2D(...args);
      return (x: number, z: number) => {
        probe.calls++;
        return noise(x, z);
      };
    },
  };
});
import { filteredDustMantle } from '@/models/terrain/PolarBiome';

// At these footprints both octave gains are exactly zero. The pending early-return
// optimization must preserve the numeric result while removing all procedural work.
it.each([52, 64, 128, 512])(
  'averages a %im dust footprint without evaluating unresolved noise',
  (footprint) => {
    probe.calls = 0;
    expect(filteredDustMantle({ x: 1280, z: 4608 }, footprint)).toBe(0.5);
    expect(probe.calls).toBe(0);
  }
);
