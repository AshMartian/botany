import type { PolarResource } from './PolarBiome';
/** RG = tangent normal X/Z, B = ice grain/crack shade, A = dielectric roughness. */
export function generatePolarDetail(kind: PolarResource, size = 128): Uint8Array {
  const data = new Uint8Array(size * size * 4),
    heights = new Float32Array(size * size);
  const random = (x: number, y: number) => {
    const v = Math.sin(x * 127.1 + y * 311.7 + 41.2) * 43758.5453;
    return v - Math.floor(v);
  };
  const wrap = (x: number, n: number) => ((x % n) + n) % n;
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size,
        grain = random(x, y);
      let first = Infinity,
        second = Infinity;
      const gx = u * 8,
        gy = v * 8;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const cx = Math.floor(gx) + dx,
            cy = Math.floor(gy) + dy;
          const px = cx + 0.2 + random(wrap(cx, 8), wrap(cy, 8)) * 0.6;
          const py = cy + 0.2 + random(wrap(cy, 8), wrap(cx, 8) + 11) * 0.6;
          const d = Math.hypot(gx - px, gy - py);
          if (d < first) {
            second = first;
            first = d;
          } else if (d < second) second = d;
        }
      const crack = Math.max(0, 1 - (second - first) / 0.065);
      const water = kind === 'water_ice';
      heights[y * size + x] = water
        ? Math.sin(u * Math.PI * 12) * 0.008 + Math.cos(v * Math.PI * 8) * 0.008 - crack * 0.075
        : grain * 0.035 - crack * 0.012;
      const i = (y * size + x) * 4;
      data[i + 2] = Math.round(
        255 * (water ? 0.6 + grain * 0.35 - crack * 0.45 : 0.72 + grain * 0.28 - crack * 0.12)
      );
      data[i + 3] = Math.round(
        255 * (water ? 0.25 + grain * 0.18 + crack * 0.14 : 0.73 + grain * 0.21)
      );
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx =
        (heights[y * size + wrap(x - 1, size)] - heights[y * size + wrap(x + 1, size)]) * 12;
      const dz =
        (heights[wrap(y - 1, size) * size + x] - heights[wrap(y + 1, size) * size + x]) * 12;
      const length = Math.hypot(dx, 1, dz),
        i = (y * size + x) * 4;
      data[i] = Math.round(255 * ((dx / length) * 0.5 + 0.5));
      data[i + 1] = Math.round(255 * ((dz / length) * 0.5 + 0.5));
    }
  return data;
}
