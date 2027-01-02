import type { VolumeBrush } from './VolumeTypes';
const epsilon = 1e-6;
/** Exact union of coaxial quarry cylinders when the new floor is everywhere
 * below the old floor, with overlapping spans and identical protected supports.
 * Historic/manual brushes and fall ordering are never rewritten. */
export function compactQuarryColumns(cuts: readonly VolumeBrush[], barrier = 0): VolumeBrush[] {
  const result = cuts.slice(0, -1),
    incoming = cuts.at(-1);
  if (!incoming?.quarryColumn || !incoming.axis) return [...cuts];
  let merged = { ...incoming, center: { ...incoming.center }, axis: { ...incoming.axis } };
  for (let i = result.length - 1; i >= barrier; i--) {
    const old = result[i];
    if (
      old.backfilled ||
      !old.quarryColumn ||
      !old.axis ||
      Math.abs(old.center.x - merged.center.x) > epsilon ||
      Math.abs(old.center.z - merged.center.z) > epsilon ||
      old.radius !== merged.radius ||
      JSON.stringify(old.protectedColumns ?? []) !== JSON.stringify(merged.protectedColumns ?? [])
    )
      continue;
    const oldBottom = old.center.y - Math.abs(old.axis.y),
      oldTop = old.center.y + Math.abs(old.axis.y);
    const bottom = merged.center.y - Math.abs(merged.axis.y),
      top = merged.center.y + Math.abs(merged.axis.y);
    const a = old.floorSlope ?? { x: 0, z: 0 },
      b = merged.floorSlope ?? { x: 0, z: 0 };
    if (
      top > oldTop + epsilon ||
      bottom - oldBottom + merged.radius * Math.hypot(b.x - a.x, b.z - a.z) > epsilon ||
      top < oldBottom + old.radius * Math.hypot(a.x, a.z) - epsilon
    )
      continue;
    merged = {
      ...merged,
      center: { ...merged.center, y: (oldTop + bottom) / 2 },
      axis: { x: 0, y: (oldTop - bottom) / 2, z: 0 },
    };
    result.splice(i, 1);
  }
  return [...result, merged];
}
