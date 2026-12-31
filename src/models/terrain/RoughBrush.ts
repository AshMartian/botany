import type { VolumeBrush } from './VolumeTypes';
/** Saved algorithm version: changing this function would change existing caves.
 * Inward-only smooth radial variation keeps the original brush bounds valid.
 * A >=82% radial core preserves overlapping backhoe strokes without noise needles.
 * The local brush basis is shared by every sector and registered chart view. */
export function roughBrushScale(id: string, x: number, y: number, z: number): number {
  let seed = 2166136261;
  for (let i = 0; i < id.length; i++) seed = Math.imul(seed ^ id.charCodeAt(i), 16777619);
  const phase = ((seed >>> 0) / 0x100000000) * Math.PI * 2;
  return (
    0.91 +
    (0.09 / 3) *
      (Math.sin(3.1 * x + 1.7 * y - 2.3 * z + phase) +
        Math.sin(-1.9 * x + 3.7 * y + 2.1 * z + phase * 1.37) +
        Math.cos(2.7 * x - 2.9 * y + 3.3 * z - phase * 0.73))
  );
}

/** Semantic coordinates, never object insertion order, wall time or engine origin. */
export function roughBrushSeed(brush: VolumeBrush): string {
  return JSON.stringify([
    brush.center.x,
    brush.center.y,
    brush.center.z,
    brush.axis?.x ?? 0,
    brush.axis?.y ?? 0,
    brush.axis?.z ?? 0,
    brush.radius,
  ]);
}
