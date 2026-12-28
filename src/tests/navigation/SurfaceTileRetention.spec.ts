import { expect, it } from 'vitest';
import {
  retainedSurfacePixels,
  surfaceRetentionEvictions,
} from '@/models/navigation/SurfaceTileRetention';
it('compares world density across parent/child LODs rather than raw pixel dimensions', () => {
  expect(retainedSurfacePixels([{ lod: 0, pixels: 256, inView: true, valid: true }], -1, 256)).toBe(
    128
  );
  expect(retainedSurfacePixels([{ lod: -1, pixels: 128, inView: true, valid: true }], 0, 256)).toBe(
    256
  );
  expect(retainedSurfacePixels([{ lod: 2, pixels: 64, inView: true, valid: true }], -2, 256)).toBe(
    0
  );
});
it('keeps useful pending work but excludes dirty/offscreen data and respects mobile cap', () => {
  const row = { lod: -2, pixels: 128, pendingPixels: 256, inView: true, valid: true };
  expect(retainedSurfacePixels([row], -2, 256)).toBe(256);
  expect(retainedSurfacePixels([row], -2, 128)).toBe(128);
  expect(retainedSurfacePixels([{ ...row, valid: false }], -2, 256)).toBe(0);
  expect(retainedSurfacePixels([{ ...row, inView: false }], -2, 256)).toBe(0);
});
it('evicts offscreen prefetch before visible sharpened children at a LOD boundary within the hard bound', () => {
  const rows = Array.from({ length: 9 }, (_, i) => ({
    id: `fine${i}`,
    inView: i < 4,
    required: false,
    density: 8,
  }));
  rows.push(
    ...Array.from({ length: 9 }, (_, i) => ({
      id: `parent${i}`,
      inView: i < 4,
      required: true,
      density: 1,
    }))
  );
  const removed = surfaceRetentionEvictions(rows, 16);
  expect(removed).toHaveLength(2);
  expect(removed.every((id) => ['fine4', 'fine5'].includes(id))).toBe(true);
  expect(rows.filter((row) => !removed.includes(row.id))).toHaveLength(16);
});
