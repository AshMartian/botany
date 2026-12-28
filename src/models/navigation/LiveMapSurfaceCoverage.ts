/** Native grid-top availability only. Never reconstruct excavation floors or walls. */
export function nativeSurfaceMask(
  resolution: number,
  indices?: ArrayLike<number>,
  faces?: ArrayLike<number>,
  currentIndexCount?: number
): Uint8Array | undefined {
  if (!indices && !faces) return undefined;
  if (!Number.isInteger(resolution) || resolution < 2 || resolution > 512)
    throw Error('Invalid native map coverage grid');
  const cells = resolution - 1,
    count = cells * cells,
    mask = new Uint8Array(count);
  if (!indices || !faces || indices.length < count * 6 || faces.length < count * 2) return mask;
  let incomplete = false;
  for (let z = 0; z < cells; z++)
    for (let x = 0; x < cells; x++) {
      const cell = z * cells + x,
        a = z * resolution + x,
        offset = cell * 6;
      const first =
        indices[offset] === a &&
        indices[offset + 1] === a + 1 &&
        indices[offset + 2] === a + resolution + 1;
      const second =
        indices[offset + 3] === a &&
        indices[offset + 4] === a + resolution + 1 &&
        indices[offset + 5] === a + resolution;
      const present = (n: number) =>
        Number.isInteger(n) &&
        n >= 0 &&
        n < (currentIndexCount === undefined ? faces.length : currentIndexCount / 3);
      mask[cell] =
        Number(first && present(faces[cell * 2])) |
        (Number(second && present(faces[cell * 2 + 1])) << 1);
      incomplete ||= mask[cell] !== 3;
    }
  return incomplete ? mask : undefined;
}
export function nativeSurfaceAvailable(
  mask: Uint8Array | undefined,
  resolution: number,
  x: number,
  z: number
): boolean {
  if (!mask) return true;
  const cells = resolution - 1;
  if (
    mask.length !== cells * cells ||
    ![x, z].every(Number.isFinite) ||
    x < 0 ||
    z < 0 ||
    x > 128 ||
    z > 128
  )
    return false;
  const gx = (x / 128) * cells,
    gz = (z / 128) * cells,
    ix = Math.min(cells - 1, Math.floor(gx)),
    iz = Math.min(cells - 1, Math.floor(gz)),
    bit = gx - ix >= gz - iz ? 1 : 2;
  const value = mask[iz * cells + ix];
  return value <= 3 && !!(value & bit);
}
