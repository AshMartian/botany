import { expect, it } from 'vitest';
import { gridHeight, prepareMask } from '@/models/terrain/ExcavationView';

it('samples the native triangle diagonal, vertical offset and adjacent chunk in engine space', () => {
  const left = {
    origin: { x: -2, y: 4, z: 1 },
    resolution: 2,
    size: 2,
    positions: new Float32Array([0, 0, 0, 2, 0, 0, 0, 0, 2, 2, 8, 2]),
  };
  const right = { ...left, origin: { x: 0, y: 20, z: 1 } };
  const grids = [left, right];
  expect(gridHeight(grids, -1, 2)).toBe(8);
  expect(gridHeight(grids, 0, 2)).toBe(20);
  expect(gridHeight(grids, -1, 3)).toBeUndefined();
  expect(gridHeight(grids, 4, 1)).toBeUndefined();
});

it('removes the crossing skirt but keeps sealed native tops, exact face IDs and source indices', () => {
  const original = Uint32Array.from([0, 3, 2, 0, 1, 3, 0, 1, 4, 1, 4, 5]);
  const mask = (sealed: boolean) =>
    prepareMask({
      id: 1,
      original,
      patches: [{ gridX: 0, gridZ: 0, nx: 2, nz: 2, resolution: 2, sealed }],
    });
  expect([...mask(false).faceMap]).toEqual([-1, -1, -1, -1]);
  expect([...mask(true).faceMap]).toEqual([0, 1, -1, -1]);
  expect([...mask(true).indices]).toEqual([0, 3, 2, 0, 1, 3]);
  expect([...original]).toEqual([0, 3, 2, 0, 1, 3, 0, 1, 4, 1, 4, 5]);
});
