import { beforeAll, afterEach, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  initVolumeKernel,
  buildVolumePatch,
  clearVolumeKernelCache,
} from '@/models/terrain/VolumeKernel';
import { excavationSurfaceQuery } from '@/models/terrain/ExcavationSurfaceQuery';
import type { DetailSurface } from '@/models/terrain/ExcavationDetail';
beforeAll(() =>
  initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')))
);
afterEach(clearVolumeKernelCache);
function surface(x: number, cave: boolean): DetailSurface {
  const mesh = buildVolumePatch({
    key: String(x),
    origin: { x, y: -10, z: 0 },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
    cuts: [
      { id: 'hole', center: { x: 8, y: cave ? -4 : -0.8, z: 4 }, radius: 3, profile: 'rough-v1' },
    ],
  });
  return {
    ...mesh,
    origin: { x, y: -10, z: 0 },
    seedOrigin: { x, z: 0 },
    width: 8,
    depth: 8,
    normals: [],
    depths: [],
  };
}
// Deliberately exhaustive reference: no bins, precomputed planes or production helpers.
function intersections(s: DetailSurface, x: number, z: number) {
  const out: number[] = [],
    p = s.positions,
    ids = s.indices;
  x -= s.origin.x;
  z -= s.origin.z;
  for (let i = 0; i < ids.length; i += 3) {
    const a = ids[i] * 3,
      b = ids[i + 1] * 3,
      c = ids[i + 2] * 3;
    const den = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
    if (Math.abs(den) < 1e-10) continue;
    const u = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (z - p[c + 2])) / den;
    const v = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (z - p[c + 2])) / den;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001)
      out.push(u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1] + s.origin.y);
  }
  return out;
}
it.each([false, true])(
  'matches exhaustive support and rock/air for a seam-crossing cave=%s, including rebasing',
  (cave) => {
    const sources = [surface(0, cave), surface(8, cave)];
    for (const [dx, dz] of [
      [0, 0],
      [1000.25, -500.5],
    ]) {
      const surfaces = sources.map((s) => ({
        ...s,
        origin: { ...s.origin, x: s.origin.x - dx, z: s.origin.z - dz },
      }));
      const query = excavationSurfaceQuery(surfaces, () => 0);
      for (let i = 0; i < 600; i++) {
        const x = i < 10 ? 8 : -1 + ((i * 0.61803398875) % 1) * 18,
          z = -1 + ((i * 0.41421356237) % 1) * 10,
          y = -11 + ((i * 0.73205080757) % 1) * 12;
        const covered = sources.filter(
          (s) =>
            x >= s.origin.x &&
            x <= s.origin.x + s.width &&
            z >= s.origin.z &&
            z <= s.origin.z + s.depth
        );
        const lists = covered.map((s) => intersections(s, x, z));
        const solid = covered.length
          ? lists.some(
              (list) =>
                list.filter(
                  (h, n) =>
                    h > y + 0.015 &&
                    !list.slice(0, n).some((old) => old > y + 0.015 && Math.abs(old - h) < 1e-4)
                ).length %
                  2 ===
                1
            )
          : y < -0.015;
        expect(query.solid(x - dx, y, z - dz)).toBe(solid);
        const sx = Math.round(x * 4) / 4,
          sz = Math.round(z * 4) / 4;
        expect(query.ambientSolid(x - dx, y, z - dz)).toBe(query.solid(sx - dx, y, sz - dz));
        const top = Math.max(-Infinity, ...lists.flat().filter((h) => h <= 0.05));
        const rim = covered.length ? (top >= -0.05 ? top : undefined) : 0;
        const actual = query.rimHeight(x - dx, z - dz);
        if (rim === undefined) expect(actual).toBeUndefined();
        else expect(actual).toBeCloseTo(rim, 8);
      }
    }
  }
);
it('does not invent support when native terrain is unavailable', () => {
  const query = excavationSurfaceQuery([surface(0, false)], () => undefined);
  expect(query.rimHeight(1, 1)).toBeUndefined();
  expect(query.rimHeight(20, 20)).toBeUndefined();
  expect(query.solid(20, -1, 20)).toBe(false);
});
