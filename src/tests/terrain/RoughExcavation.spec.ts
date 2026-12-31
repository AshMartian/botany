// @vitest-environment node
import { readFileSync } from 'node:fs';
import { beforeAll, afterEach, expect, it } from 'vitest';
import {
  initVolumeKernel,
  clearVolumeKernelCache,
  previewVolumeCut,
  buildVolumePatch,
} from '@/models/terrain/VolumeKernel';
import {
  newExcavation,
  isVolumeBrush,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import { computeExcavation } from '@/models/terrain/ExcavationCompute';
import { roughBrushScale } from '@/models/terrain/RoughBrush';
import type { VolumeBrush } from '@/models/terrain/VolumeTypes';
const patch = (x = 0, width = 8): SavedVolumePatch => ({
  key: String(x),
  chunkX: 0,
  chunkZ: 0,
  resolution: 9,
  gridX: 0,
  gridZ: 0,
  origin: { x, y: -10, z: 0 },
  width,
  depth: 8,
  nx: 9,
  nz: 9,
  heights: Array(81).fill(0),
  cuts: [],
});
const cut: VolumeBrush = {
  id: 'persisted',
  center: { x: 4, y: -2, z: 4 },
  radius: 2,
  profile: 'rough-v1',
};
beforeAll(() =>
  initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')))
);
afterEach(clearVolumeKernelCache);
it('makes the actual negative solid irregular, with a bounded overlapping core', () => {
  const samples = Array.from({ length: 1000 }, (_, i) =>
    roughBrushScale('fixture', Math.sin(i), Math.cos(i), Math.sin(i * 0.7))
  );
  expect(Math.min(...samples)).toBeGreaterThanOrEqual(0.82);
  expect(Math.max(...samples)).toBeLessThanOrEqual(1);
  expect(Math.max(...samples) - Math.min(...samples)).toBeGreaterThan(0.04);
  const legacy = previewVolumeCut(patch(), { ...cut, profile: undefined });
  const noisy = previewVolumeCut(patch(), cut);
  expect(noisy.removedVolume).toBeLessThan(legacy.removedVolume * 0.99);
  expect(noisy.removedVolume).toBeGreaterThan(legacy.removedVolume * 0.82 ** 3);
  const radii: number[] = [];
  for (let i = 0; i < noisy.positions.length; i += 3) {
    const x = noisy.positions[i] - 4,
      y = noisy.positions[i + 1] - 8,
      z = noisy.positions[i + 2] - 4;
    const r = Math.hypot(x, y, z);
    if (r < 2.01) radii.push(r);
  }
  expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(0.04);
});
it('replays the saved shape exactly and a repeated bore never chips infinite material from new action IDs', () => {
  const first = previewVolumeCut(patch(), cut);
  const same = previewVolumeCut(first.updatedPatch, { ...cut, id: 'another-action' });
  expect(same.removedVolume).toBe(0);
  clearVolumeKernelCache();
  const restored = buildVolumePatch(JSON.parse(JSON.stringify(first.updatedPatch)));
  expect(restored.volume).toBeCloseTo(first.volume, 7);
  expect(Array.from(restored.positions)).toEqual(Array.from(first.positions));
  expect(Array.from(restored.indices)).toEqual(Array.from(first.indices));
});
it('subtracts the identical negative shape on both sides of a sector boundary', () => {
  const whole = previewVolumeCut(patch(), cut);
  const left = previewVolumeCut(patch(0, 4), cut),
    right = previewVolumeCut(patch(4, 4), cut);
  expect(left.removedVolume + right.removedVolume).toBeCloseTo(whole.removedVolume, 5);
});
it('keeps legacy primitives and malformed future profiles distinct', () => {
  expect(isVolumeBrush(cut)).toBe(true);
  expect(isVolumeBrush({ ...cut, profile: 'rough-v2' })).toBe(false);
  const old = { ...cut, profile: undefined };
  const first = previewVolumeCut(patch(), old);
  clearVolumeKernelCache();
  expect(previewVolumeCut(patch(), JSON.parse(JSON.stringify(old))).volume).toBe(first.volume);
});
it('worker calculation includes exact root/ore measurements without any direct grant or state mutation', () => {
  const state = newExcavation(),
    original = JSON.stringify(state),
    p = patch();
  const result = computeExcavation({
    kind: 'cut',
    state,
    patches: [p],
    brush: cut,
    manual: true,
    regions: [{ id: 'ore', center: cut.center, radius: 0.5 }],
    voids: {},
    columns: [{ id: 'root', x: 4, z: 4, radius: 2, top: 0, bottom: -5 }],
  });
  expect(JSON.stringify(state)).toBe(original);
  expect(result.removedRegions.ore).toBeGreaterThan(0);
  expect(result.rootVolumes?.root).toBeCloseTo(result.removedVolume, 5);
  expect(result.state.manualRemainder).toBeGreaterThanOrEqual(0);
});

it('ignores JSON property insertion order when restoring a saved rough primitive', () => {
  const original = previewVolumeCut(patch(), cut);
  clearVolumeKernelCache();
  const reordered: VolumeBrush = {
    ...cut,
    center: { z: cut.center.z, y: cut.center.y, x: cut.center.x },
  };
  const again = previewVolumeCut(patch(), reordered);
  expect(again.volume).toBe(original.volume);
  expect(Array.from(again.positions)).toEqual(Array.from(original.positions));
});
