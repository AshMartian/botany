import { expect, it, vi } from 'vitest';
import { LiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import type { LiveMapSource } from '@/models/navigation/LiveMapTypes';
const yieldControl = async () => {
  /* deterministic unit fixture */
};
function source(): LiveMapSource {
  return {
    runtime: () => ({ nativeCaps: false, interpolation: 'bilinear' }),
    overview: async () => null,
    edits: async () => [],
    native: vi.fn(async (chart: 'raster' | 'north' | 'south', x: number, z: number) => ({
      chart,
      x,
      z,
      resolution: 2,
      source: 'live' as const,
      positions: new Float32Array([0, 10, 0, 128, 42, 0, 0, 26, 128, 128, 58, 128]),
    })),
  };
}
it.each([-4, -3, -2, -1])(
  'samples LOD%s subtiles in world coordinates while loading the original128-unit source chunk',
  async (lod) => {
    const input = source(),
      adapter = new LiveMapTileAdapter({ source: input, useWorker: false, yieldControl });
    const size = 128 * 2 ** lod,
      x = (3 * 128) / size + 1,
      z = (30 * 128) / size;
    try {
      const tile = await adapter.request({ chart: 'raster', x, z, lod, pixels: 64 });
      expect(tile.bounds).toEqual({ x: x * size, z: z * size, width: size, height: size });
      expect(input.native).toHaveBeenCalledExactlyOnceWith(
        'raster',
        3,
        30,
        expect.any(AbortSignal)
      );
      expect(tile.coverage).toEqual({ native: 4096, overview: 0, missing: 0 });
      for (const [col, row] of [
        [0, 0],
        [31, 43],
        [63, 63],
      ]) {
        const localX = tile.bounds.x + ((col + 0.5) * size) / 64 - 384,
          localZ = tile.bounds.z + ((row + 0.5) * size) / 64 - 3840;
        expect(tile.heights[row * 64 + col]).toBeCloseTo(10 + localX * 0.25 + localZ * 0.125, 5);
      }
    } finally {
      adapter.dispose();
    }
  }
);
it('wraps fine raster addresses and rejects unsafe bounds or unsupported cap subtiles', async () => {
  const input = source(),
    adapter = new LiveMapTileAdapter({ source: input, useWorker: false, yieldControl });
  try {
    const request = { chart: 'raster' as const, x: -1, z: 480, lod: -4, pixels: 64 as const };
    const seam = await adapter.request(request);
    expect(seam.bounds).toEqual({ x: 18424, z: 3840, width: 8, height: 8 });
    expect(input.native).toHaveBeenCalledWith('raster', 143, 30, expect.any(AbortSignal));
    expect(await adapter.request({ ...request, x: 2303 })).toBe(seam);
    expect(adapter.peek(request)).toBe(seam);
    const huge = await adapter.request({ ...request, x: Number.MAX_SAFE_INTEGER });
    expect(huge.bounds.x).toBe((Number.MAX_SAFE_INTEGER % 2304) * 8);
    for (const bad of [
      { ...request, z: Number.MAX_SAFE_INTEGER },
      { ...request, z: Math.floor(Number.MAX_SAFE_INTEGER / 8) },
      { ...request, lod: -5 },
      { ...request, chart: 'north' as const },
    ]) {
      await expect(adapter.request(bad)).rejects.toBeInstanceOf(RangeError);
      expect(adapter.peek(bad)).toBeUndefined();
    }
  } finally {
    adapter.dispose();
  }
});
it('reuses untouched128x128 RAW data for fine subtiles without resizing or detaching source data', async () => {
  const raw = new Uint16Array(128 ** 2).fill(16000).buffer,
    bytes = new Uint8Array(raw).slice();
  const native = vi.fn(async (chart: 'raster' | 'north' | 'south', x: number, z: number) => ({
    chart,
    x,
    z,
    resolution: 128,
    raw,
    source: 'raw' as const,
  }));
  const input = { ...source(), native },
    adapter = new LiveMapTileAdapter({ source: input, useWorker: false, yieldControl });
  try {
    for (let i = 0; i < 4; i++) {
      const tile = await adapter.request({
        chart: 'raster',
        x: 48 + i,
        z: 480,
        lod: -4,
        pixels: 64,
      });
      expect(tile.coverage.native).toBe(4096);
      expect(tile.bounds.width).toBe(8);
    }
    expect(native).toHaveBeenCalledExactlyOnceWith('raster', 3, 30, expect.any(AbortSignal));
    expect(new Uint8Array(raw)).toEqual(bytes);
    expect(raw.byteLength).toBe(32768);
  } finally {
    adapter.dispose();
  }
});
it('retains removed native-top coverage inside a close subtile rather than restoring the old roof', async () => {
  const input = source(),
    native = input.native;
  input.native = async (...args) => {
    const tile = await native(...args);
    if (!tile) throw Error('Expected the owned native-grid fixture');
    return { ...tile, surfaceMask: new Uint8Array([0]) };
  };
  const adapter = new LiveMapTileAdapter({ source: input, useWorker: false, yieldControl });
  try {
    const tile = await adapter.request({ chart: 'raster', x: 52, z: 484, lod: -4, pixels: 64 });
    expect(tile.coverage).toEqual({ native: 0, overview: 0, missing: 4096 });
    expect(tile.unavailable).toEqual(new Uint8Array(4096).fill(1));
    expect(Array.from(tile.heights).every(Number.isNaN)).toBe(true);
  } finally {
    adapter.dispose();
  }
});
it('propagates saved height/paint edits into subtiles and exactly rebuilds registered output', async () => {
  const saved = {
    baseGrid: new Float32Array([0.1, 0.2, 0.3, 0.4]),
    vertices: [] as { x: number; z: number; height: number }[],
    splats: [] as { idx: number; r: number; g: number }[],
  };
  const input = (): LiveMapSource => ({
    ...source(),
    native: async (chart, x, z) => ({
      chart,
      x,
      z,
      resolution: 2,
      baseGrid: saved.baseGrid.slice(),
      source: 'saved',
    }),
    edits: async () => [
      {
        chart: 'raster',
        x: 3,
        z: 30,
        resolution: 2,
        vertices: saved.vertices.map((v) => ({ ...v })),
        splats: saved.splats.map((s) => ({ ...s })),
      },
    ],
  });
  let adapter = new LiveMapTileAdapter({ source: input(), useWorker: false, yieldControl });
  const request = { chart: 'raster' as const, x: 52, z: 484, lod: -4, pixels: 64 as const };
  try {
    const before = await adapter.request(request),
      far = await adapter.request({ ...request, x: 100 });
    saved.vertices = [{ x: 0, z: 0, height: 190 }];
    saved.splats = Array.from({ length: 4096 }, (_, idx) => ({ idx, r: 220, g: 0 }));
    const authority = JSON.stringify({ ...saved, baseGrid: Array.from(saved.baseGrid) });
    adapter.invalidate('raster', { x: 384, z: 3840, width: 128, height: 128 });
    const edited = await adapter.request(request),
      unpainted = await adapter.request({ ...request, paint: false });
    expect(edited.bounds).toEqual(before.bounds);
    expect(edited.heights).not.toEqual(before.heights);
    expect(unpainted.heights).toEqual(edited.heights);
    expect(unpainted.rgba).not.toEqual(edited.rgba);
    expect(await adapter.request({ ...request, x: 100 })).toBe(far);
    adapter.dispose();
    adapter = new LiveMapTileAdapter({ source: input(), useWorker: false, yieldControl });
    const rebuilt = await adapter.request(request);
    expect(rebuilt.bounds).toEqual(edited.bounds);
    expect(rebuilt.heights).toEqual(edited.heights);
    expect(rebuilt.rgba).toEqual(edited.rgba);
    expect(JSON.stringify({ ...saved, baseGrid: Array.from(saved.baseGrid) })).toBe(authority);
    expect(adapter.diagnostics().sourceBytes).toBeLessThanOrEqual(
      adapter.diagnostics().maxSourceBytes
    );
    expect(adapter.diagnostics().residentBytes).toBeLessThanOrEqual(adapter.diagnostics().maxBytes);
  } finally {
    adapter.dispose();
  }
});
