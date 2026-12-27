// @vitest-environment node
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  buildVolumePatch,
  clearVolumeKernelCache,
  initVolumeKernel,
  previewVolumeCut,
} from '@/models/terrain/VolumeKernel';
import type { VolumeBrush, VolumeMeshData, VolumePatch } from '@/models/terrain/VolumeTypes';

const flat = (x = 0): VolumePatch => ({
  key: `test-${x}`,
  origin: { x, y: -10, z: 0 },
  width: 8,
  depth: 8,
  nx: 9,
  nz: 9,
  heights: Array(81).fill(0),
  cuts: [],
});
const brush = (x = 4, y = -4, z = 4, radius = 2): VolumeBrush => ({
  id: `${x}-${y}-${z}`,
  center: { x, y, z },
  radius,
});

/** Triangle intersection heights along a vertical ray, without a rendering engine. */
function verticalHits(mesh: VolumeMeshData, x: number, z: number): number[] {
  const hits: number[] = [];
  const p = mesh.positions;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const a = mesh.indices[i] * 3,
      b = mesh.indices[i + 1] * 3,
      c = mesh.indices[i + 2] * 3;
    const denominator =
      (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
    if (Math.abs(denominator) < 1e-10) continue;
    const u = ((p[b + 2] - p[c + 2]) * (x - p[c]) + (p[c] - p[b]) * (z - p[c + 2])) / denominator;
    const v = ((p[c + 2] - p[a + 2]) * (x - p[c]) + (p[a] - p[c]) * (z - p[c + 2])) / denominator;
    if (u >= -1e-6 && v >= -1e-6 && u + v <= 1 + 1e-6)
      hits.push(u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1]);
  }
  return [...new Set(hits.map((h) => Number(h.toFixed(5))))].sort((a, b) => a - b);
}

describe('VolumeKernel real WASM geometry', () => {
  afterEach(clearVolumeKernelCache);
  beforeAll(async () => {
    await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
  });

  it('builds a closed flat terrain sector with exact volume and local bounds', () => {
    const mesh = buildVolumePatch(flat(100000));
    expect(mesh.volume).toBeCloseTo(640, 5);
    expect(verticalHits(mesh, 3.2, 4.3)).toEqual([0, 10]);
    let signedVolume = 0;
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const a = mesh.indices[i] * 3,
        b = mesh.indices[i + 1] * 3,
        c = mesh.indices[i + 2] * 3;
      const p = mesh.positions;
      signedVolume +=
        (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) +
          p[a + 1] * (p[b + 2] * p[c] - p[b] * p[c + 2]) +
          p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) /
        6;
    }
    // The adapter can use these directly in Babylon's left-handed scene.
    expect(signedVolume).toBeCloseTo(-640, 5);
    for (let i = 0; i < mesh.positions.length; i += 3) {
      expect(mesh.positions[i]).toBeGreaterThanOrEqual(0);
      expect(mesh.positions[i]).toBeLessThanOrEqual(8);
      expect(mesh.positions[i + 1]).toBeGreaterThanOrEqual(0);
      expect(mesh.positions[i + 1]).toBeLessThanOrEqual(10);
      expect(mesh.positions[i + 2]).toBeGreaterThanOrEqual(0);
      expect(mesh.positions[i + 2]).toBeLessThanOrEqual(8);
    }
  });

  it('removes an enclosed cave while retaining its ceiling, floor and top surface', () => {
    const result = previewVolumeCut(flat(), brush());
    // A 32-segment faceted sphere approximates the smooth sphere within 3%.
    expect(result.removedVolume).toBeGreaterThan((4 / 3) * Math.PI * 8 * 0.97);
    expect(result.removedVolume).toBeLessThan((4 / 3) * Math.PI * 8);
    expect(verticalHits(result, 4, 4)).toEqual([0, 4, 8, 10]);
    expect(flat().cuts).toHaveLength(0);
    expect(result.updatedPatch.cuts).toHaveLength(1);
    expect(buildVolumePatch(result.updatedPatch).volume).toBeCloseTo(result.volume, 6);
  });

  it('keeps misses unchanged and does not pay twice for overlapping excavations', () => {
    const patch = flat();
    const miss = previewVolumeCut(patch, brush(100));
    expect(miss.removedVolume).toBe(0);
    expect(miss.updatedPatch).toBe(patch);
    const first = previewVolumeCut(patch, brush());
    const repeat = previewVolumeCut(first.updatedPatch, brush());
    expect(repeat.removedVolume).toBeCloseTo(0, 6);
    expect(repeat.updatedPatch).toBe(first.updatedPatch);
    const overlap = previewVolumeCut(first.updatedPatch, brush(5));
    expect(overlap.removedVolume).toBeGreaterThan(0);
    expect(overlap.removedVolume).toBeLessThan(first.removedVolume);
  });

  it('opens a shaft through the top and connects arbitrary angled sphere tunnels', () => {
    let patch = flat();
    for (const cut of [brush(2, 0, 4, 1.5), brush(3, -1.5, 4, 1.5), brush(4, -3, 4, 1.5)])
      patch = previewVolumeCut(patch, cut).updatedPatch;
    const hits = verticalHits(buildVolumePatch(patch), 2, 4);
    expect(hits).not.toContain(10);
    expect(hits[0]).toBe(0);
    expect(hits.at(-1)).toBeLessThan(9);
  });

  it('preserves a vertical foundation support inside an excavated cave', () => {
    const cut = brush();
    cut.protectedColumns = [{ x: 4, z: 4, radius: 0.65, top: 1, bottom: -10 }];
    const result = previewVolumeCut(flat(), cut);
    expect(verticalHits(result, 4, 4)).toEqual([0, 10]);
    expect(verticalHits(result, 5, 4)).toHaveLength(4);
    expect(result.removedVolume).toBeLessThan(previewVolumeCut(flat(), brush()).removedVolume);
  });

  it('matches the excavation cross section across adjoining sector boundaries', () => {
    const cut = brush(8);
    const left = previewVolumeCut(flat(), cut);
    const right = previewVolumeCut(flat(8), cut);
    expect(left.removedVolume).toBeCloseTo(right.removedVolume, 5);
    expect(left.removedVolume + right.removedVolume).toBeCloseTo(
      previewVolumeCut(flat(), brush()).removedVolume,
      5
    );
    expect(verticalHits(left, 8, 4)).toEqual(verticalHits(right, 0, 4));
    expect(verticalHits(left, 8, 4)).toEqual([0, 4, 8, 10]);
  });

  it('supports sloped top grids and rejects invalid persisted inputs', () => {
    const patch = flat();
    patch.heights = patch.heights.map((_, i) => i % 9);
    expect(buildVolumePatch(patch).volume).toBeCloseTo(896, 5);
    expect(() => buildVolumePatch({ ...patch, heights: [0] })).toThrow(/Invalid terrain patch/);
    expect(() => previewVolumeCut(patch, brush(4, -4, 4, -1))).toThrow(/positive/);
  });

  it('returns identical cached and uncached geometry and never commits speculative cuts', () => {
    const patch = flat();
    const preview = previewVolumeCut(patch, brush());
    const cached = buildVolumePatch(preview.updatedPatch);
    clearVolumeKernelCache();
    const rebuilt = buildVolumePatch(preview.updatedPatch);
    expect(cached.volume).toBeCloseTo(rebuilt.volume, 8);
    expect(cached.positions).toEqual(rebuilt.positions);
    expect(cached.indices).toEqual(rebuilt.indices);
    expect(buildVolumePatch(patch).volume).toBeCloseTo(640, 8);
    expect(patch.cuts).toHaveLength(0);
  });

  it('includes topography and complete brush supports in cache identity', () => {
    const patch = flat();
    const initial = previewVolumeCut(patch, brush());
    const raised = { ...patch, heights: Array(81).fill(1) };
    expect(buildVolumePatch(raised).volume).toBeCloseTo(704, 8);
    expect(buildVolumePatch(patch).volume).toBeCloseTo(640, 8);
    const protectedCut = {
      ...brush(),
      protectedColumns: [{ x: 4, z: 4, radius: 1, top: 1, bottom: -10 }],
    };
    const supported = previewVolumeCut(patch, protectedCut);
    expect(supported.volume).toBeGreaterThan(initial.volume);
    const alteredSupport = { ...supported.updatedPatch, cuts: [brush()] };
    expect(buildVolumePatch(alteredSupport).volume).toBeCloseTo(initial.volume, 8);
  });

  it('rebuilds evicted solids and supports clearing the bounded native cache repeatedly', () => {
    const first = previewVolumeCut(flat(), brush()).updatedPatch;
    const expected = buildVolumePatch(first);
    for (let i = 1; i <= 40; i++) buildVolumePatch({ ...flat(i * 100), key: `eviction-${i}` });
    expect(buildVolumePatch(first).positions).toEqual(expected.positions);
    clearVolumeKernelCache();
    clearVolumeKernelCache();
    expect(buildVolumePatch(first).volume).toBeCloseTo(expected.volume, 8);
  });
});
