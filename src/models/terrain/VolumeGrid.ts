import type { VolumePatch } from './VolumeTypes';

/** Exact saved top triangles. Default clamps; foreign grid nodes may instead
 * continue the nearest edge triangle's plane so slopes survive rotation. */
export function volumeGridHeight(
  patch: VolumePatch,
  heights: readonly number[],
  px: number,
  pz: number,
  extrapolate = false
): number {
  const gx = (px / patch.width) * (patch.nx - 1),
    gz = (pz / patch.depth) * (patch.nz - 1),
    x = extrapolate ? gx : Math.max(0, Math.min(patch.nx - 1, gx)),
    z = extrapolate ? gz : Math.max(0, Math.min(patch.nz - 1, gz)),
    i = Math.max(0, Math.min(patch.nx - 2, Math.floor(x))),
    j = Math.max(0, Math.min(patch.nz - 2, Math.floor(z))),
    u = x - i,
    v = z - j,
    a = heights[j * patch.nx + i],
    b = heights[j * patch.nx + i + 1],
    c = heights[(j + 1) * patch.nx + i],
    d = heights[(j + 1) * patch.nx + i + 1];
  return v >= u ? a + (d - c) * u + (c - a) * v : a + (b - a) * u + (d - b) * v;
}

/** Callers supply only saved native grids in this destination chart. Prefer
 * covered neighboring sectors, then extrapolate the target edge plane. */
export function savedVolumeSurface(patches: readonly VolumePatch[], fallback: VolumePatch) {
  const candidates = [
    fallback,
    ...patches.filter((p) => p.key !== fallback.key).sort((a, b) => a.key.localeCompare(b.key)),
  ];
  return (x: number, z: number) => {
    const p =
      candidates.find(
        (p) =>
          x >= p.origin.x &&
          x <= p.origin.x + p.width &&
          z >= p.origin.z &&
          z <= p.origin.z + p.depth
      ) ?? fallback;
    return volumeGridHeight(p, p.heights, x - p.origin.x, z - p.origin.z, true);
  };
}
