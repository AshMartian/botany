import { expect, it } from 'vitest';
import { surfaceOcclusion, type DetailSurface } from '@/models/terrain/ExcavationDetail';

it.each([16, 64])('keeps ambient-solid queries local with %i distant sectors', (count) => {
  let reads = 0;
  const positions = [0, 6.7, 0, 8, 6.7, 0, 8, 6.7, 8, 0, 6.7, 8];
  const sectors: DetailSurface[] = Array.from({ length: count }, (_, i) => {
    const origin = { x: (i % 8) * 32, y: -8, z: Math.floor(i / 8) * 32 };
    return {
      positions,
      indices: [0, 1, 2, 0, 2, 3],
      normals: [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
      depths: [1.3, 1.3, 1.3, 1.3],
      width: 8,
      depth: 8,
      seedOrigin: { x: origin.x, z: origin.z },
      get origin() {
        reads++;
        return origin;
      },
    };
  });
  const before = JSON.stringify(sectors);
  reads = 0;
  const ao = surfaceOcclusion(sectors, () => 0),
    queryReads = reads;
  console.log('AO_BOUNDS_STRESS', JSON.stringify({ count, queryReads, budget: count * 1024 }));
  expect(queryReads).toBeLessThan(count * 1024);
  expect(ao).toHaveLength(count);
  expect(
    ao.every((a) => Array.from(a).every((n) => Number.isFinite(n) && n >= 0.279 && n <= 1))
  ).toBe(true);
  expect(JSON.stringify(sectors)).toBe(before);
});
