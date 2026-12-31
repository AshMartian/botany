import { describe, expect, it } from 'vitest';
import { bakeAprons } from '@/models/terrain/Regolith';
import { terrainNeighborhood } from '@/models/terrain/TerrainManager';
import { canopyPixels } from '@/models/building/Canopy';

describe('surface streaming', () => {
  it.each([
    [1, 9],
    [2, 13],
    [3, 29],
  ])('loads a complete near ring first at radius %i', (radius, total) => {
    const neighbors = terrainNeighborhood(12, 13, radius);
    expect(neighbors).toHaveLength(total);
    expect(new Set(neighbors.map(({ x, y }) => x + '/' + y)).size).toEqual(total);
    expect(neighbors.slice(0, 9).map(({ d }) => d)).toEqual([0, 1, 1, 1, 1, 2, 2, 2, 2]);
    for (const { x, y } of neighbors)
      expect(neighbors).toContainEqual(expect.objectContaining({ x: 24 - x, y: 26 - y }));
    expect(terrainNeighborhood(0, 71, radius).every(({ x, y }) => y <= 71)).toBe(true);
  });

  it('streams a complete cap ring beyond both poles with no longitude boundary', () => {
    expect(terrainNeighborhood(0, 0, 1, 'north')).toHaveLength(9);
    expect(terrainNeighborhood(0, -1, 1, 'south')).toHaveLength(9);
    expect(terrainNeighborhood(0, 71, 1).some((p) => p.x < 0)).toBe(true);
  });

  it('matches both sides of a site on a chunk boundary and clears without touching saved channels', () => {
    const side = 17;
    const left = new Uint8Array(side * side * 4).fill(117),
      right = left.slice();
    const alpha = (i: number) => i % 4 === 3;
    const before = left.filter((_, i) => !alpha(i));
    const sites = [
      { x: 15, z: 8, radius: 4 },
      { x: 19, z: 6, radius: 1 },
    ];
    bakeAprons(left, side, 16, sites);
    bakeAprons(right, side, 16, sites.map((site) => ({ ...site, x: site.x - 16 })).reverse());
    for (let j = 0; j < side; j++)
      expect(left[(j + 1) * side * 4 - 1]).toBe(right[j * side * 4 + 3]);
    expect(left[(8 * side + 16) * 4 + 3]).toBe(0);
    expect(left[(8 * side + 15) * 4 + 3]).toBe(0);
    expect(left[3]).toBe(255);
    bakeAprons(left, side, 16, []);
    expect(left.every((v, i) => !alpha(i) || v === 255)).toBe(true);
    expect(left.filter((_, i) => !alpha(i))).toEqual(before);
  });
});

it('keeps leaf tips cut out and ground texels fully opaque in the shared atlas', () => {
  const atlas = canopyPixels();
  expect(atlas).toHaveLength(512 * 512 * 4);
  let opaque = 0;
  for (let i = 3; i < atlas.length; i += 4) {
    if ((i >> 2) % 512 >= 400 && atlas[i] !== 255) throw Error('Gap in the forest floor');
    if ((i >> 2) % 512 < 384 && atlas[i] === 255) opaque++;
  }
  expect(opaque).toBeGreaterThan(14000);
  expect(opaque).toBeLessThan(384 * 512 * 0.75);
});

it('adds only grounded decorative fragments and respects excavations on High', async () => {
  const { screeTransforms } = await import('@/models/terrain/Scree');
  const positions = new Float32Array(128 * 128 * 3);
  for (let i = 0; i < 128 * 128; i++)
    positions.set([i % 128, 2 + 0.023 * (i % 128), Math.floor(i / 128)], i * 3);
  const splat = new Uint8Array(64 * 64 * 4);
  const colors: number[] = [];
  const excluded = [{ x: 68, z: 55, radius: 13 }];
  const high = screeTransforms('29_29', positions, 128, splat, 64, excluded, colors, true);
  const balanced = screeTransforms('29_29', positions, 128, splat, 64, excluded);
  expect(high.slice(0, balanced.length)).toEqual(balanced);
  expect(high.length).toBeGreaterThan(balanced.length);
  expect(colors.length * 4).toBe(high.length);
  expect(colors.every(Number.isFinite)).toBe(true);
  for (let i = balanced.length; i < high.length; i += 16) {
    const x = high[i + 12],
      z = high[i + 14];
    if (Math.hypot(x - 68, z - 55) < 13 || high[i + 13] !== positions[3 * (128 * z + x) + 1])
      throw Error('Unstable gravel placement');
  }
  splat.fill(255);
  expect(screeTransforms('29_29', positions, 128, splat, 64, excluded, [], true)).toHaveLength(0);
});

it('removes gravel over an open bore without disturbing the surface above a buried tunnel', async () => {
  const { screeTransforms } = await import('@/models/terrain/Scree');
  const positions = new Float32Array(128 * 128 * 3);
  for (let i = 0; i < 128 * 128; i++) positions.set([i % 128, 0, Math.floor(i / 128)], i * 3);
  const splat = new Uint8Array(64 * 64 * 4);
  const surface = screeTransforms('29_29', positions, 128, splat, 64);
  const x = surface[12],
    z = surface[14];
  const bore = (y: number) =>
    screeTransforms('29_29', positions, 128, splat, 64, [
      {
        x,
        z,
        radius: 4.55,
        cut: { id: 'portal', center: { x, y, z }, radius: 2.55, axis: { x: 0, y: 0, z: 2 } },
      },
    ]);
  expect(bore(-6)).toEqual(surface);
  const open = bore(1);
  expect(open.length).toBeLessThan(surface.length);
  expect(open.length).toBeGreaterThan(0);
  for (let i = 0; i < open.length; i += 16)
    expect(Math.hypot(open[i + 12] - x, open[i + 14] - z)).toBeGreaterThan(2);
});
