import { expect, it } from 'vitest';
import { beginLiveMapOverview, applyLiveMapOverviewBatch } from '@/models/navigation/LiveMapOverviewAccumulator';
import { LiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import type { LiveMapEditPatch, LiveMapJob, LiveMapSource } from '@/models/navigation/LiveMapTypes';
const yieldNow = async () => {};
const base = { width: 64, height: 32, values: new Uint16Array(2048).fill(16384) };
const job: LiveMapJob = { key: 'overview-independent', chart: 'raster', x: 0, z: 0, lod: 8,
  width: 288, height: 144, bounds: { x: 0, z: 0, width: 18432, height: 9216 }, revision: 1,
  geographic: true, paint: true, native: [], edits: [] };
function patch(x: number, height: number): LiveMapEditPatch {
  return { chart: 'raster', x, z: 30, resolution: 2,
    vertices: [{ x: 0, z: 0, height }, { x: 1, z: 0, height }, { x: 0, z: 1, height }, { x: 1, z: 1, height }],
    splats: Array.from({ length: 4096 }, (_, idx) => ({ idx, r: 200, g: 0 })) };
}
const flush = async () => { for (let i = 0; i < 500; i++) await Promise.resolve(); };
function gate() { let resolve!: () => void; const promise = new Promise<void>((r) => { resolve = r; }); return { promise, resolve }; }

it('retains earlier batch height and paint exactly when later adjacent patches arrive', async () => {
  const a = patch(3, 200), b = patch(4, 300), before = JSON.stringify([a, b]);
  const separate = await beginLiveMapOverview(job, base, yieldNow);
  await applyLiveMapOverviewBatch(separate, [a], base, yieldNow);
  const firstHeight = separate.tile.heights[60 * 288 + 6];
  await applyLiveMapOverviewBatch(separate, [b], base, yieldNow);
  const combined = await beginLiveMapOverview(job, base, yieldNow);
  await applyLiveMapOverviewBatch(combined, [a, b], base, yieldNow);
  expect(firstHeight).toBe(200);
  expect(separate.tile.heights[60 * 288 + 6]).toBe(200);
  expect(separate.tile.heights[60 * 288 + 8]).toBe(300);
  expect(separate.tile.heights).toEqual(combined.tile.heights);
  expect(separate.tile.rgba).toEqual(combined.tile.rgba);
  expect(separate.moss).toHaveLength(job.width * job.height);
  expect(separate.dug).toHaveLength(job.width * job.height);
  expect(separate.job.edits).toHaveLength(0);
  expect(JSON.stringify([a, b])).toBe(before);
});

it('rejects a cancelled global stream without publishing an intermediate overview', async () => {
  const hold = gate(); let waiting = false;
  const source: LiveMapSource = { overview: async () => base, native: async () => null, edits: async () => [],
    async *editBatches(signal) { yield [patch(3, 200)]; waiting = true; await hold.promise; if (signal.aborted) throw new DOMException('cancelled', 'AbortError'); yield [patch(4, 300)]; } };
  const adapter = new LiveMapTileAdapter({ source, useWorker: false, yieldControl: yieldNow });
  const controller = new AbortController(), pending = adapter.overview({ width: 288, height: 144 }, controller.signal).catch((e) => e);
  try {
    await flush(); expect(waiting).toBe(true);
    expect(adapter.diagnostics().rendered).toBe(0); expect(adapter.diagnostics().cacheEntries).toBe(0);
    controller.abort(); hold.resolve();
    expect(await pending).toMatchObject({ name: 'AbortError' });
    expect(adapter.diagnostics().cacheEntries).toBe(0);
  } finally { hold.resolve(); adapter.dispose(); }
});

it('rejects oversized source batches explicitly instead of truncating a complete saved patch', async () => {
  const source: LiveMapSource = { overview: async () => base, native: async () => null, edits: async () => [], async *editBatches() { yield [patch(3, 200)]; } };
  const adapter = new LiveMapTileAdapter({ source, useWorker: false, maxSourceBytes: 2048, yieldControl: yieldNow });
  try { await expect(adapter.overview({ width: 64, height: 32 })).rejects.toThrow(/batch.*budget/i); expect(adapter.diagnostics().rendered).toBe(0); }
  finally { adapter.dispose(); }
});

it('allows a spatial request awaiting edits to finish when only a distant region changes', async () => {
  const hold = gate(); let started = false;
  const source: LiveMapSource = { overview: async () => base, native: async () => null,
    edits: async () => { started = true; await hold.promise; return []; } };
  const adapter = new LiveMapTileAdapter({ source, useWorker: false, yieldControl: yieldNow });
  const pending = adapter.request({ chart: 'raster', x: 3, z: 30, lod: 0, pixels: 64 }).then(tile => ({ tile }), error => ({ error }));
  try {
    await flush(); expect(started).toBe(true);
    adapter.invalidate('raster', { x: 12000, z: 6000, width: 1, height: 1 });
    hold.resolve(); const result = await pending;
    expect('error' in result ? result.error : undefined, 'Unrelated dirty rectangles must not abort an otherwise-current local request').toBeUndefined();
  } finally { hold.resolve(); adapter.dispose(); }
});

it('updates an existing overview from the dirty query instead of streaming every world record again', async () => {
  let globalReads = 0, localReads = 0; let current = patch(3, 200);
  const source: LiveMapSource = { overview: async () => base, native: async () => null,
    edits: async (_signal, query) => { localReads++; expect(query?.bounds.width).toBeLessThan(18432); return [current]; },
    async *editBatches() { globalReads++; yield [current]; } };
  const adapter = new LiveMapTileAdapter({ source, useWorker: false, yieldControl: yieldNow });
  try {
    const first = await adapter.overview({ width: 288, height: 144 });
    current = patch(3, 250); adapter.invalidate('raster', { x: 384, z: 3840, width: 128, height: 128 });
    const second = await adapter.overview({ width: 288, height: 144 });
    expect(globalReads, 'A local brush update must not restart the all-world initial stream').toBe(1);
    expect(localReads).toBeGreaterThan(0);
    expect(second.heights[60 * 288 + 6]).toBe(250);
    expect(first.heights[60 * 288 + 6], 'Published prior snapshots remain immutable').toBe(200);
  } finally { adapter.dispose(); }
});
