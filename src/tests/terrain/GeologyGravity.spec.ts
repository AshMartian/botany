// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, afterEach, it, expect } from 'vitest';
import {
  initVolumeKernel,
  clearVolumeKernelCache,
  buildVolumePatch,
  previewVolumeCut,
  settleVolumePatches,
  measureCutColumns,
} from '@/models/terrain/VolumeKernel';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import { newExcavation, type SavedVolumePatch } from '@/models/terrain/ExcavationState';
import type { VolumeVoid } from '@/models/terrain/VolumeTypes';
beforeAll(() =>
  initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')))
);
afterEach(clearVolumeKernelCache);
it.each(['north', 'south'] as const)(
  'settles a %s native island released through old raster air without erasing its landing or refilling the source',
  (frame) => {
    const source: SavedVolumePatch = {
      key: 'old-raster',
      frame: 'raster',
      origin: { x: 0, y: -10, z: 0 },
      width: 8,
      depth: 8,
      nx: 9,
      nz: 9,
      heights: Array(81).fill(0),
      cuts: [],
      chunkX: 0,
      chunkZ: 0,
      gridX: 0,
      gridZ: 0,
      resolution: 9,
    };
    for (const [i, dx, dz] of [
      [0, -2, 0],
      [1, 2, 0],
      [2, 0, -2],
      [3, 0, 2],
    ])
      source.cuts.push({
        id: `paid-trench-${i}`,
        center: { x: 4 + dx, y: -1, z: 4 + dz },
        radius: 1.5,
        axis: { x: 0, y: 2, z: 0 },
      });
    const native = { ...source, key: `${frame}-native`, frame, cuts: [] };
    const saved = JSON.stringify(source),
      voids: VolumeVoid[] = [
        { patch: source, origin: source.origin, angle: 0, targetHeights: source.heights },
      ];
    const undercut = { id: 'fresh-undercut', center: { x: 4, y: -2.5, z: 4 }, radius: 1.5 };
    const raw = previewVolumeCut(native, undercut, voids);
    const result = applyExcavation(newExcavation(), [native], undercut, false, [], () => voids);
    const next = result.state.patches[native.key];
    expect(next.settlements?.length).toBeGreaterThan(0);
    expect(buildVolumePatch(next, voids).volume).toBeCloseTo(raw.volume, 3);
    expect(result.removedVolume).toBeCloseTo(raw.removedVolume, 6);
    expect(result.regolith).toBe(0);
    expect(result.state.manualRemainder).toBe(0);
    expect(JSON.stringify(source)).toBe(saved);
    clearVolumeKernelCache();
    const restored = JSON.parse(JSON.stringify(next));
    expect(buildVolumePatch(restored, voids).volume).toBeCloseTo(raw.volume, 3);
    expect(settleVolumePatches([restored], 'repeat', () => voids)[0].settlements).toEqual(
      next.settlements
    );
  }
);

it('does not debit biology roots for already empty registered cave air', () => {
  const native: SavedVolumePatch = {
    key: 'native',
    frame: 'north',
    origin: { x: 0, y: -10, z: 0 },
    width: 8,
    depth: 8,
    nx: 9,
    nz: 9,
    heights: Array(81).fill(0),
    cuts: [],
    chunkX: 0,
    chunkZ: 0,
    gridX: 0,
    gridZ: 0,
    resolution: 9,
  };
  const brush = { id: 'old-air', center: { x: 4, y: -2, z: 4 }, radius: 1 };
  const source = { ...native, key: 'old', frame: 'raster' as const, cuts: [brush] };
  const columns = [{ id: 'roots', x: 4, z: 4, radius: 2, top: 0, bottom: -5 }];
  expect(measureCutColumns(native, brush, columns)[0]).toBeGreaterThan(1);
  expect(
    measureCutColumns(native, brush, columns, [
      {
        patch: source,
        origin: source.origin,
        angle: 0,
        targetHeights: native.heights,
      },
    ])[0]
  ).toBeLessThan(1e-6);
});
