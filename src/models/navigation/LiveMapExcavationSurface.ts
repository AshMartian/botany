/** Presentation-only top-down intersections with the actual exposed excavation mesh.
 * The native top mask says which grid faces were replaced; it is not a pit outline.
 * This bounded index is built once per immutable mesh snapshot, not per map pixel.
 */
export const EXCAVATION_SURFACE_MAX_BYTES = 2 * 1024 * 1024;
export const EXCAVATION_SURFACE_MAX_REFERENCES = 262144;
export const EXCAVATION_SURFACE_MAX_BIN_TRIANGLES = 512;
const SIDE = 64;
const SIZE = 128;
const BIN_COUNT = SIDE * SIDE;
const VALID = 1 << 24;

export interface ExcavationSurface {
  /** Tile-local X/Z in [0,128]; absolute native Y. No hit is explicitly unknown. */
  sample(x: number, z: number): number | null;
  triangleCount: number;
  referenceCount: number;
  /** Retained snapshot and typed index storage, excluding the fixed sampler closure. */
  bytes: number;
}

/** Both windings are intentional: top-down visibility is the highest geometric
 * intersection. An intact roof wins over any underground floor beneath it.
 * Degenerate/vertical faces have no top-down area and contribute no fabricated fill.
 * Invalid or oversized snapshots reject atomically; no partly indexed result escapes.
 */
export async function buildExcavationSurface(
  triangles: Float32Array,
  yieldControl: () => Promise<void> = () => new Promise((resolve) => setTimeout(resolve, 0)),
  cancelled: () => boolean = () => false
): Promise<ExcavationSurface> {
  if (triangles.byteLength > EXCAVATION_SURFACE_MAX_BYTES || triangles.length % 9)
    throw new RangeError('Excavation map geometry exceeds its snapshot budget or is truncated');
  const check = () => {
    if (cancelled()) throw new DOMException('Excavation map work cancelled', 'AbortError');
  };
  check();
  const count = triangles.length / 9;
  const ranges = new Uint32Array(count);
  const counts = new Uint32Array(BIN_COUNT);
  let referenceCount = 0;
  let triangleCount = 0;
  const bin = (coordinate: number) => Math.max(0, Math.min(SIDE - 1, Math.floor(coordinate / 2)));
  for (let triangle = 0; triangle < count; triangle++) {
    const offset = triangle * 9;
    for (let i = offset; i < offset + 9; i++)
      if (!Number.isFinite(triangles[i]))
        throw new RangeError('Excavation map geometry contains non-finite coordinates');
    const ax = triangles[offset],
      az = triangles[offset + 2];
    const bx = triangles[offset + 3],
      bz = triangles[offset + 5];
    const cx = triangles[offset + 6],
      cz = triangles[offset + 8];
    const determinant = (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
    const left = Math.min(ax, bx, cx),
      right = Math.max(ax, bx, cx);
    const top = Math.min(az, bz, cz),
      bottom = Math.max(az, bz, cz);
    if (Math.abs(determinant) > 1e-12 && right >= 0 && left <= SIZE && bottom >= 0 && top <= SIZE) {
      const x0 = bin(left),
        x1 = bin(right),
        z0 = bin(top),
        z1 = bin(bottom);
      const references = (x1 - x0 + 1) * (z1 - z0 + 1);
      if (referenceCount + references > EXCAVATION_SURFACE_MAX_REFERENCES)
        throw new RangeError('Excavation map geometry exceeds its spatial-reference budget');
      ranges[triangle] = VALID | x0 | (x1 << 6) | (z0 << 12) | (z1 << 18);
      referenceCount += references;
      triangleCount++;
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++)
          if (++counts[z * SIDE + x] > EXCAVATION_SURFACE_MAX_BIN_TRIANGLES)
            throw new RangeError('Excavation map geometry exceeds its per-bin query budget');
    }
    if ((triangle & 127) === 127) {
      check();
      await yieldControl();
      check();
    }
  }
  check();
  const offsets = new Uint32Array(BIN_COUNT + 1);
  for (let i = 0; i < BIN_COUNT; i++) offsets[i + 1] = offsets[i] + counts[i];
  const references = new Uint32Array(referenceCount);
  counts.fill(0);
  for (let triangle = 0; triangle < count; triangle++) {
    const range = ranges[triangle];
    if (range & VALID) {
      const x0 = range & 63,
        x1 = (range >>> 6) & 63;
      const z0 = (range >>> 12) & 63,
        z1 = (range >>> 18) & 63;
      for (let z = z0; z <= z1; z++)
        for (let x = x0; x <= x1; x++) {
          const cell = z * SIDE + x;
          references[offsets[cell] + counts[cell]++] = triangle * 9;
        }
    }
    if ((triangle & 127) === 127) {
      check();
      await yieldControl();
      check();
    }
  }
  check();
  return {
    triangleCount,
    referenceCount,
    bytes: triangles.byteLength + offsets.byteLength + references.byteLength,
    sample(x, z) {
      if (!Number.isFinite(x) || !Number.isFinite(z) || x < 0 || z < 0 || x > SIZE || z > SIZE)
        return null;
      const cell = bin(z) * SIDE + bin(x);
      let highest = -Infinity;
      for (let r = offsets[cell]; r < offsets[cell + 1]; r++) {
        const i = references[r];
        const ax = triangles[i],
          az = triangles[i + 2];
        const bx = triangles[i + 3] - ax,
          bz = triangles[i + 5] - az;
        const cx = triangles[i + 6] - ax,
          cz = triangles[i + 8] - az;
        const px = x - ax,
          pz = z - az;
        const determinant = bx * cz - bz * cx;
        const u = (px * cz - pz * cx) / determinant;
        const v = (bx * pz - bz * px) / determinant;
        if (u >= -1e-7 && v >= -1e-7 && u + v <= 1 + 1e-7) {
          const y =
            triangles[i + 1] +
            u * (triangles[i + 4] - triangles[i + 1]) +
            v * (triangles[i + 7] - triangles[i + 1]);
          if (Number.isFinite(y)) highest = Math.max(highest, y);
        }
      }
      return highest === -Infinity ? null : highest;
    },
  };
}
