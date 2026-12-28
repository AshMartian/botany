import { sampleGridHeightBilinear } from '@/models/terrain/TerrainHeightSampler';
export { sampleGridHeightBilinear };
export type LiveMapInterpolation = 'bilinear' | 'triangle';
/** Pure optional indexed-surface sampler for charted reference fixtures; main keeps bilinear physics. */
export function sampleGridHeightTriangle(
  positions: ArrayLike<number>,
  resolution: number,
  size: number,
  x: number,
  z: number
): number | null {
  if (
    !Number.isInteger(resolution) ||
    resolution < 2 ||
    !Number.isFinite(size) ||
    size <= 0 ||
    !Number.isFinite(x) ||
    !Number.isFinite(z) ||
    x < 0 ||
    z < 0 ||
    x > size ||
    z > size ||
    positions.length < resolution * resolution * 3
  )
    return null;
  const gx = (x / size) * (resolution - 1),
    gz = (z / size) * (resolution - 1),
    ix = Math.min(resolution - 2, Math.floor(gx)),
    iz = Math.min(resolution - 2, Math.floor(gz)),
    fx = gx - ix,
    fz = gz - iz;
  const at = (a: number, b: number) => positions[(b * resolution + a) * 3 + 1];
  const h00 = at(ix, iz),
    h10 = at(ix + 1, iz),
    h01 = at(ix, iz + 1),
    h11 = at(ix + 1, iz + 1);
  const h =
    fx >= fz
      ? h00 + (h10 - h00) * fx + (h11 - h10) * fz
      : h00 + (h11 - h01) * fx + (h01 - h00) * fz;
  return Number.isFinite(h) ? h : null;
}
export const liveMapHeightSampler = (mode: LiveMapInterpolation = 'triangle') =>
  mode === 'bilinear' ? sampleGridHeightBilinear : sampleGridHeightTriangle;
