import { describe, expect, it, vi } from 'vitest';
import { renderLiveMap } from '@/models/navigation/LiveMapRaster';
import { LiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import type {
  LiveMapJob,
  LiveMapSource,
  LiveMapNativeTile,
} from '@/models/navigation/LiveMapTypes';
import type { LiveMapEditPatch } from '@/models/navigation/LiveMapTypes';

const grid = (heights = [10, 30, 50, 90]) =>
  new Float32Array([
    0,
    heights[0],
    0,
    128,
    heights[1],
    0,
    0,
    heights[2],
    128,
    128,
    heights[3],
    128,
  ]);
const tile = (): LiveMapNativeTile => ({
  chart: 'raster',
  x: 0,
  z: 24,
  resolution: 2,
  positions: grid(),
  source: 'live',
});
const job = (): LiveMapJob => ({
  key: 'test',
  chart: 'raster',
  x: 0,
  z: 24,
  lod: 0,
  width: 2,
  height: 2,
  bounds: { x: 0, z: 3072, width: 128, height: 128 },
  revision: 0,
  paint: true,
  geographic: true,
  native: [tile()],
  edits: [],
});
const overview = () => ({ width: 4, height: 2, values: new Uint16Array(8).fill(16384) });
const source = (): LiveMapSource => ({
  overview: vi.fn(async () => overview()),
  native: vi.fn(async () => tile()),
  edits: vi.fn(async () => []),
});
const options = { useWorker: false, yieldControl: async () => {} };

describe('live map core', () => {
  it('samples the actual diagonal triangle planes and leaves authority arrays unchanged', async () => {
    const input = job(),
      original = input.native[0].positions!.slice();
    const result = await renderLiveMap(input, null, async () => {});
    expect([...result.heights]).toEqual([30, 40, 50, 70]);
    expect(input.native[0].positions).toEqual(original);
    expect(result.coverage).toEqual({ native: 4, overview: 0, missing: 0 });
    expect(result.waterMode).toBe('none');
  });
  it('does not apply older saved geometry over a stitched live snapshot', async () => {
    const input = job();
    input.edits = [
      {
        chart: 'raster',
        x: 0,
        z: 24,
        resolution: 2,
        vertices: [{ x: 0, z: 0, height: 200 }],
        splats: [],
      },
    ];
    const result = await renderLiveMap(input, null, async () => {});
    expect(result.heights[0]).toBe(30);
    input.native[0].source = 'raw';
    const saved = await renderLiveMap(input, null, async () => {});
    expect(saved.heights[0]).toBe(172.5);
  });
  it('leaves unavailable terrain transparent and marks all missing pixels', async () => {
    const input = job();
    input.native = [];
    const result = await renderLiveMap(input, null, async () => {});
    expect(result.coverage.missing).toBe(4);
    expect([...result.heights].every(Number.isNaN)).toBe(true);
    expect([...result.rgba].every((n) => n === 0)).toBe(true);
  });
  it('only applies threshold water when explicitly requested as a planning preview', async () => {
    const dry = await renderLiveMap(job(), null, async () => {});
    const wet = await renderLiveMap({ ...job(), seaLevel: 100 }, null, async () => {});
    expect(wet.heights).toEqual(dry.heights);
    expect(wet.rgba).not.toEqual(dry.rgba);
    expect(wet.waterMode).toBe('sea-preview');
  });
  it('deduplicates subscribers and lets one cancel without aborting the other', async () => {
    const input = source(),
      adapter = new LiveMapTileAdapter({ ...options, source: input });
    const abort = new AbortController();
    const a = adapter.request({ chart: 'raster', x: 0, z: 24, lod: 0, pixels: 64 }, abort.signal);
    const b = adapter.request({ chart: 'raster', x: 0, z: 24, lod: 0, pixels: 64 });
    const rejected = expect(a).rejects.toMatchObject({ name: 'AbortError' });
    abort.abort();
    const result = await b;
    await rejected;
    expect(result.coverage.native).toBe(4096);
    expect(input.native).toHaveBeenCalledTimes(1);
    expect(adapter.diagnostics().rendered).toBe(1);
    adapter.dispose();
  });
  it('coarse-first requests use the real overview without triggering raw tile requests', async () => {
    const input = source(),
      adapter = new LiveMapTileAdapter({ ...options, source: input });
    const result = await adapter.request({ chart: 'raster', x: 0, z: 6, lod: 2, pixels: 64 });
    expect(result.coverage.overview).toBe(4096);
    expect(input.native).not.toHaveBeenCalled();
    adapter.dispose();
  });
  it('invalidates native ancestors while retaining unrelated cache entries', async () => {
    const adapter = new LiveMapTileAdapter({ ...options, source: source() });
    const a = { chart: 'raster' as const, x: 0, z: 6, lod: 2, pixels: 64 as const };
    const b = { ...a, x: 3 };
    const first = await adapter.request(a),
      other = await adapter.request(b);
    adapter.invalidate('raster', { x: 20, z: 3100, width: 1, height: 1 });
    expect(await adapter.request(b)).toBe(other);
    const next = await adapter.request(a);
    expect(next).not.toBe(first);
    expect(next.revision).toBe(1);
    adapter.dispose();
  });
  it('bounds output residency, rejects invalid sizes, and exposes fallback work', async () => {
    const adapter = new LiveMapTileAdapter({ ...options, source: source(), maxBytes: 32768 });
    await adapter.request({ chart: 'raster', x: 0, z: 6, lod: 2, pixels: 64 });
    await adapter.request({ chart: 'raster', x: 1, z: 6, lod: 2, pixels: 64 });
    expect(adapter.diagnostics()).toMatchObject({
      residentBytes: 32768,
      cacheEntries: 1,
      active: 0,
      queued: 0,
      workerPath: 'fallback',
      fallbackJobs: 2,
    });
    await expect(adapter.request({ chart: 'raster', x: 0.5, z: 0, lod: 0 })).rejects.toThrow();
    adapter.dispose();
  });
  it('yields and cancels raster work before producing a partial tile', async () => {
    let cancelled = false,
      yields = 0;
    await expect(
      renderLiveMap(
        { ...job(), width: 64, height: 64 },
        overview(),
        async () => {
          if (++yields === 2) cancelled = true;
        },
        () => cancelled
      )
    ).rejects.toMatchObject({ name: 'AbortError' });
    expect(yields).toBe(2);
  });
  it('retains the global bake, reads only changed patches, preserves old snapshots, and clears removed edits', async () => {
    const patch = (x: number, height: number): LiveMapEditPatch => ({
      chart: 'raster',
      x,
      z: 30,
      resolution: 2,
      vertices: [
        { x: 0, z: 0, height },
        { x: 1, z: 0, height },
        { x: 0, z: 1, height },
        { x: 1, z: 1, height },
      ],
      splats: [],
    });
    let current = patch(2, 300);
    const distant = patch(20, 450);
    const read = vi.fn<LiveMapSource['edits']>(async () => (current ? [current] : []));
    const full = vi.fn(async function* () {
      yield [current];
      yield [distant];
    });
    const adapter = new LiveMapTileAdapter({
      ...options,
      source: { ...source(), edits: read, editBatches: full },
    });
    const first = await adapter.overview({ width: 144, height: 72 });
    const before = first.heights.slice();
    expect(first.heights[30 * 144 + 2]).toBe(300);
    expect(first.heights[30 * 144 + 20]).toBe(450);
    current = patch(2, 350);
    adapter.invalidate('raster', { x: 266, z: 3850, width: 1, height: 1 });
    const next = await adapter.overview({ width: 144, height: 72 });
    expect(next.heights[30 * 144 + 2]).toBe(350);
    expect(next.heights[30 * 144 + 20]).toBe(450);
    expect(first.heights).toEqual(before);
    expect(full).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read.mock.calls[0][1]).toMatchObject({
      chart: 'raster',
      geographic: false,
      bounds: { x: 256, z: 3840, width: 128, height: 128 },
    });
    read.mockImplementation(async () => []);
    adapter.invalidate('raster', { x: 266, z: 3850, width: 1, height: 1 });
    const cleared = await adapter.overview({ width: 144, height: 72 });
    expect(cleared.heights[30 * 144 + 2]).toBeCloseTo((16384 / 65535) * 512, 4);
    expect(cleared.heights[30 * 144 + 20]).toBe(450);
    expect(full).toHaveBeenCalledTimes(1);
    adapter.dispose();
  });
});
