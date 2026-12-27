import { expect, it } from 'vitest';
import { miniMapView } from '@/models/terrain/MiniMapView';

it('keeps the polar edge tile under the marker instead of shifting to chunk1', () => {
  const view = miniMapView({ x: 30, z: 30 }, 200);
  expect(view.chunkX).toBe(0);
  expect(view.chunkZ).toBe(0);
  expect(view.tiles[4]).toMatchObject({ row: 1, col: 1, x: 0, z: 0, valid: true });
  expect(view.tiles.filter((t) => t.valid)).toHaveLength(4);
  expect(view.tiles[0].valid).toBe(false);
  expect(view.left).toBeCloseTo(-17.7083333333);
  expect(view.top).toBeCloseTo(-17.7083333333);
});
it('retains the actual final tile at the opposite world edge', () => {
  const view = miniMapView({ x: 144 * 128 - 1, z: 72 * 128 - 1 }, 72);
  expect(view.tiles[4]).toMatchObject({ x: 143, z: 71, valid: true });
  expect(view.tiles.filter((t) => t.valid)).toHaveLength(4);
  expect(view.tiles[8].valid).toBe(false);
  expect(view.left).toBeCloseTo(11.8125);
  expect(view.top).toBeCloseTo(11.8125);
});
it('crosses a chunk boundary without clamping marker fractions or changing neighbour order', () => {
  const before = miniMapView({ x: 127.9, z: 128 }, 200),
    after = miniMapView({ x: 128.1, z: 128 }, 200);
  expect(before.tiles[4].x).toBe(0);
  expect(after.tiles[4].x).toBe(1);
  expect(after.tiles.map((t) => [t.x, t.z])).toEqual([
    [0, 0],
    [1, 0],
    [2, 0],
    [0, 1],
    [1, 1],
    [2, 1],
    [0, 2],
    [1, 2],
    [2, 2],
  ]);
  expect(before.left).toBeGreaterThan(33);
  expect(after.left).toBeLessThan(-33);
});
