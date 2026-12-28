import { expect, it } from 'vitest';
import {
  nativeSurfaceAvailable,
  nativeSurfaceMask,
} from '@/models/navigation/LiveMapSurfaceCoverage';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
const indices = [0, 1, 3, 0, 3, 2];
it('maps original top triangle ownership without changing indices or face metadata', () => {
  const faces = new Int32Array([0, -1]),
    before = faces.slice();
  const mask = nativeSurfaceMask(2, indices, faces, 3);
  expect(mask).toEqual(new Uint8Array([1]));
  expect(nativeSurfaceAvailable(mask, 2, 100, 20)).toBe(true);
  expect(nativeSurfaceAvailable(mask, 2, 20, 100)).toBe(false);
  expect(faces).toEqual(before);
  expect(indices).toEqual([0, 1, 3, 0, 3, 2]);
});
it('allocates no mask for ordinary or fully retained native tops', () => {
  expect(nativeSurfaceMask(2)).toBeUndefined();
  expect(nativeSurfaceMask(2, indices, new Int32Array([0, 1]), 6)).toBeUndefined();
});
it('matches actual generated terrain triangle order and excludes removed skirts from top coverage', () => {
  const mesh = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(9).fill(0.2),
    chunkX: 0,
    chunkY: 0,
    chunkSize: 128,
    resolution: 3,
    heightScale: 512,
  });
  const faces = Int32Array.from({ length: mesh.indices.length / 3 }, (_, i) => i);
  faces[8] = -1;
  expect(nativeSurfaceMask(3, mesh.indices, faces)).toBeUndefined();
  faces[2] = -1;
  faces[3] = -1;
  expect(nativeSurfaceMask(3, mesh.indices, faces)).toEqual(new Uint8Array([3, 0, 3, 3]));
});
it('fails closed for missing, truncated or inconsistent top-face metadata', () => {
  expect(nativeSurfaceMask(2, indices)).toEqual(new Uint8Array([0]));
  expect(nativeSurfaceMask(2, indices.slice(0, 3), new Int32Array([0, 1]))).toEqual(
    new Uint8Array([0])
  );
  expect(nativeSurfaceMask(2, indices, new Int32Array([99, -1]), 3)).toEqual(new Uint8Array([0]));
  expect(nativeSurfaceMask(2, [0, 2, 3, 0, 3, 2], new Int32Array([0, 1]), 6)).toEqual(
    new Uint8Array([2])
  );
  expect(nativeSurfaceAvailable(new Uint8Array(0), 2, 64, 64)).toBe(false);
  expect(nativeSurfaceAvailable(new Uint8Array([255]), 2, 64, 64)).toBe(false);
});
it('keeps diagonal and outer-edge ownership bounded and rejects out-of-grid samples', () => {
  const mask = new Uint8Array([1]);
  expect(nativeSurfaceAvailable(mask, 2, 64, 64)).toBe(true);
  expect(nativeSurfaceAvailable(mask, 2, 128, 128)).toBe(true);
  expect(nativeSurfaceAvailable(mask, 2, -1, 0)).toBe(false);
  expect(nativeSurfaceAvailable(mask, 2, 128.01, 0)).toBe(false);
  expect(nativeSurfaceAvailable(mask, 2, NaN, 0)).toBe(false);
  expect(() => nativeSurfaceMask(1024, [], [])).toThrow(/coverage grid/);
});
