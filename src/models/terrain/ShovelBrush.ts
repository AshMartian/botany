import { fractureAt } from './TerrainBrush';
import { DEFAULT_UNITS_PER_REGOLITH } from './TerrainEarthworks';

export const shovelModes = ['Dig', 'Raise', 'Flatten', 'Smooth'] as const;
export type ShovelMode = (typeof shovelModes)[number];
export function brushRadius(mode: ShovelMode) {
  return mode === 'Dig' || mode === 'Raise' ? 1.65 : 2.25;
}
export interface EarthSample {
  x: number;
  z: number;
  height: number;
  distance: number;
}

// Work in the shared grid, once per physical vertex, even at four-way seams.
// Smooth exchanges equal amounts with adjacent vertices, preserving the
// total volume. Missing and protected neighbours do not donate any soil.
export function shovelPlan<T extends EarthSample>(samples: T[], mode: ShovelMode, grade: number) {
  const radius = brushRadius(mode);
  const weight = (distance: number) => {
    const core = mode === 'Flatten' ? 1.06 : 0;
    const t = Math.min(1, Math.max(0, (radius - distance) / (radius - core)));
    return t * t * (3 - 2 * t);
  };
  const deltas = samples.map((v) => ({ v, delta: 0 }));
  if (mode === 'Smooth') {
    const grid = new Map(deltas.map((d) => [d.v.x + ',' + d.v.z, d]));
    for (const a of deltas) {
      for (const key of [a.v.x + 1 + ',' + a.v.z, a.v.x + ',' + (a.v.z + 1)]) {
        const b = grid.get(key);
        if (!b) continue;
        const share =
          (b.v.height - a.v.height) * 0.18 * weight(Math.max(a.v.distance, b.v.distance));
        if (Math.abs(share) < 0.001) continue;
        a.delta += share;
        b.delta -= share;
      }
    }
  } else {
    for (const d of deltas) {
      const step =
        mode === 'Flatten'
          ? Math.max(-0.45, Math.min(0.45, grade - d.v.height))
          : mode === 'Raise'
            ? 0.35
            : -0.38;
      d.delta = step * weight(d.v.distance);
    }
  }
  if (mode === 'Dig') {
    // Move spoil from the shoulder to the outer rim using the global sample grid.
    // Both sides of the transfer must be editable. Preserve the scoop volume,
    // the centre depth and the charge, including strokes clipped by a foundation.
    const transfers = deltas.map(({ v, delta }) => {
      const u = v.distance / radius;
      const grain = 1 + 0.46 * fractureAt(v.x, v.z);
      const supply = u > 0.25 && u < 0.76 ? -delta * 0.48 * grain : 0;
      const rim = Math.max(0, 1 - ((u - 0.86) / 0.14) ** 2);
      const capacity = Math.max(0, Math.min(0.053 * grain * rim, grade + 0.09 - v.height - delta));
      return { supply, capacity };
    });
    const supply = transfers.reduce((n, t) => n + t.supply, 0);
    const capacity = transfers.reduce((n, t) => n + t.capacity, 0);
    const volume = Math.min(supply, capacity);
    if (volume > 0.0001) {
      transfers.forEach((t, i) => {
        deltas[i].delta += volume * (t.capacity / capacity - t.supply / supply);
      });
    }
  }
  const edits = deltas.filter((d) => Math.abs(d.delta) >= 0.0001);
  const net = edits.reduce((sum, d) => sum + d.delta, 0);
  const cost =
    mode === 'Smooth' || !edits.length
      ? 0
      : mode === 'Dig'
        ? -1
        : mode === 'Raise'
          ? 1
          : net > 0.001
            ? Math.ceil(net / DEFAULT_UNITS_PER_REGOLITH)
            : 0;
  return { edits, cost };
}
