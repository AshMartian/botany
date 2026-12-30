import { expect, it, vi } from 'vitest';
import {
  buildExcavationSurface,
  EXCAVATION_SURFACE_MAX_BYTES,
  EXCAVATION_SURFACE_MAX_BIN_TRIANGLES,
  EXCAVATION_SURFACE_MAX_REFERENCES,
} from '@/models/navigation/LiveMapExcavationSurface';
const immediately = () => Promise.resolve();
const build = (values: number[]) => buildExcavationSurface(new Float32Array(values), immediately);
const triangle = (y: number) => [0, y, 0, 128, y, 0, 0, y, 128];
const square = (x: number, z: number, size: number, y: number) => [
  x,
  y,
  z,
  x + size,
  y,
  z,
  x,
  y,
  z + size,
  x + size,
  y,
  z,
  x + size,
  y,
  z + size,
  x,
  y,
  z + size,
];

it('renders an exposed pit floor and affine slope without filling unrepresented ground', async () => {
  const surface = await build([
    ...square(20, 20, 8, 30),
    28,
    30,
    20,
    36,
    50,
    20,
    28,
    30,
    28,
    36,
    50,
    20,
    36,
    50,
    28,
    28,
    30,
    28,
  ]);
  expect(surface.sample(24, 24)).toBe(30);
  expect(surface.sample(30, 24)).toBeCloseTo(35, 12);
  expect(surface.sample(34, 24)).toBeCloseTo(45, 12);
  expect(surface.sample(19.9, 24)).toBeNull();
  expect(surface.sample(37, 24)).toBeNull();
  expect(surface.triangleCount).toBe(4);
});

it('chooses the roof rather than revealing a closed subterranean cavity', async () => {
  const surface = await build([...triangle(10), ...triangle(90)]);
  expect(surface.sample(16, 16)).toBe(90);
  expect(surface.sample(120, 120)).toBeNull();
});

it('samples both windings and exact vertices, bin borders, diagonals and tile borders', async () => {
  const soup = square(0, 0, 128, 42);
  // Reverse the second triangle independently.
  const reversed = [
    ...soup.slice(0, 9),
    ...soup.slice(15, 18),
    ...soup.slice(12, 15),
    ...soup.slice(9, 12),
  ];
  const surface = await build(reversed);
  for (const [x, z] of [
    [0, 0],
    [2, 2],
    [64, 64],
    [128, 128],
    [0, 128],
    [128, 0],
    [127.99, 2],
  ])
    expect(surface.sample(x, z)).toBeCloseTo(42, 12);
  for (const [x, z] of [
    [-0.001, 0],
    [0, -0.001],
    [128.001, 0],
    [0, 128.001],
    [NaN, 0],
    [0, Infinity],
  ])
    expect(surface.sample(x, z)).toBeNull();
});

it('ignores vertical, degenerate and wholly off-tile faces', async () => {
  const surface = await build([
    5, 0, 5, 5, 100, 5, 5, 0, 10, 1, 2, 1, 2, 3, 2, 3, 4, 3, -10, 10, -10, -1, 10, -10, -10, 10, -1,
  ]);
  expect(surface.triangleCount).toBe(0);
  expect(surface.referenceCount).toBe(0);
  expect(surface.sample(5, 5)).toBeNull();
});

it('clips indexing to the tile but intersects the original unmodified crossing triangle', async () => {
  const input = new Float32Array([-10, 1, -10, 140, 151, -10, -10, 151, 140]);
  const before = input.slice();
  const surface = await buildExcavationSurface(input, immediately);
  expect(surface.sample(0, 0)).toBeCloseTo(21, 12);
  expect(surface.sample(64, 64)).toBeCloseTo(149, 12);
  expect(input).toEqual(before);
});

it('rejects non-finite/truncated snapshots atomically instead of inventing a fallback', async () => {
  await expect(build([1, 2])).rejects.toThrow(/truncated/);
  await expect(build([0, 0, 0, 1, NaN, 0, 0, 0, 1])).rejects.toThrow(/non-finite/);
  await expect(build([0, 0, 0, 1, 0, Infinity, 0, 0, 1])).rejects.toThrow(/non-finite/);
});

it('bounds input storage before allocating spatial indices', async () => {
  await expect(
    buildExcavationSurface(new Float32Array(EXCAVATION_SURFACE_MAX_BYTES / 4 + 9), immediately)
  ).rejects.toThrow(/snapshot budget/);
});

it('bounds broad spatial overlap instead of permitting unbounded index expansion', async () => {
  const count = Math.floor(EXCAVATION_SURFACE_MAX_REFERENCES / (64 * 64)) + 1;
  await expect(build(Array.from({ length: count }, () => triangle(1)).flat())).rejects.toThrow(
    /spatial-reference budget/
  );
});

it('bounds worst-case per-pixel intersection work for highly concentrated geometry', async () => {
  const small = [0, 1, 0, 1, 1, 0, 0, 1, 1];
  await expect(
    build(Array.from({ length: EXCAVATION_SURFACE_MAX_BIN_TRIANGLES + 1 }, () => small).flat())
  ).rejects.toThrow(/per-bin query budget/);
});

it('yields during both index passes and reports bounded retained storage', async () => {
  const yieldControl = vi.fn(immediately);
  const soup = new Float32Array(
    Array.from({ length: 128 }, (_, i) => {
      const x = (i % 32) * 4,
        z = Math.floor(i / 32) * 4;
      return [x, 1, z, x + 1, 1, z, x, 1, z + 1];
    }).flat()
  );
  const surface = await buildExcavationSurface(soup, yieldControl);
  expect(yieldControl).toHaveBeenCalledTimes(2);
  expect(surface.triangleCount).toBe(128);
  expect(surface.referenceCount).toBe(128);
  expect(surface.bytes).toBe(soup.byteLength + (64 * 64 + 1) * 4 + 128 * 4);
});

it('cancels before work and after a yielded batch without publishing partial geometry', async () => {
  await expect(
    buildExcavationSurface(new Float32Array(), immediately, () => true)
  ).rejects.toMatchObject({ name: 'AbortError' });
  let cancelled = false;
  const soup = new Float32Array(
    Array.from({ length: 128 }, (_, i) => {
      const x = (i % 32) * 4,
        z = Math.floor(i / 32) * 4;
      return [x, 1, z, x + 1, 1, z, x, 1, z + 1];
    }).flat()
  );
  await expect(
    buildExcavationSurface(
      soup,
      async () => {
        cancelled = true;
      },
      () => cancelled
    )
  ).rejects.toMatchObject({ name: 'AbortError' });
});
