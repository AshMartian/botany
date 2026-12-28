import { afterEach, expect, it } from 'vitest';
import { LiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import type { LiveMapEditPatch, LiveMapRect, LiveMapSource, LiveMapNativeTile } from '@/models/navigation/LiveMapTypes';
import type { TerrainChart } from '@/models/terrain/PlanetTopology';

const adapters: LiveMapTileAdapter[] = [];
afterEach(() => { for (const adapter of adapters.splice(0)) adapter.dispose(); });
const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
function deferred() { let resolve!: () => void; const promise = new Promise<void>((done) => { resolve = done; }); return { promise, resolve }; }
function grid(chart: TerrainChart, x: number, z: number, offset = 0): LiveMapNativeTile {
  const positions = new Float32Array(128 * 128 * 3);
  for (let row = 0; row < 128; row++) for (let col = 0; col < 128; col++) {
    const i = (row * 128 + col) * 3;
    positions[i] = col * 128 / 127; positions[i + 1] = 100 + col / 8 + row / 16 + offset; positions[i + 2] = row * 128 / 127;
  }
  return { chart, x, z, resolution: 128, positions, source: 'live' };
}
function fixture() {
  const state = { edits: [] as LiveMapEditPatch[], offset: 0, nativeCalls: 0, disposed: 0,
    listener: null as ((chart: TerrainChart, rect: LiveMapRect) => void) | null };
  const source: LiveMapSource = {
    overview: async () => ({ width: 64, height: 32, values: new Uint16Array(64 * 32).fill(16384) }),
    native: async (chart, x, z) => { state.nativeCalls++; return grid(chart, x, z, state.offset); },
    edits: async () => state.edits,
    subscribe: (listener) => { state.listener = listener; return () => { state.listener = null; }; },
    dispose: () => { state.disposed++; },
  };
  return { source, state };
}
function create(source: LiveMapSource, options = {}) {
  const adapter = new LiveMapTileAdapter({ source, useWorker: false, yieldControl: async () => { /* Unit jobs yield deterministically. */ }, ...options });
  adapters.push(adapter); return adapter;
}
const request = { chart: 'raster' as const, x: 3, z: 30, lod: 0, pixels: 64 as const };

it('propagates dirty height/paint revisions to native parents and overview while retaining unrelated cached output', async () => {
  const { source, state } = fixture(), adapter = create(source);
  const parent = { ...request, x: 1, z: 15, lod: 1 }, coarse = { ...request, x: 0, z: 7, lod: 2 }, distant = { ...request, x: 12, z: 34 };
  const before = await adapter.request(request), beforeParent = await adapter.request(parent), beforeCoarse = await adapter.request(coarse);
  const beforeOverview = await adapter.overview({ width: 64, height: 32 }), untouched = await adapter.request(distant);
  const changes: unknown[] = [], unsubscribe = adapter.subscribe((change) => changes.push(change));
  state.edits = [{ chart: 'raster', x: 3, z: 30, resolution: 128, vertices: [],
    splats: Array.from({ length: 4096 }, (_, idx) => ({ idx, r: 255, g: 0 })) }];
  // Full native tile paint change; all intersecting ancestor tiles need a new presentation.
  state.listener!('raster', { x: 384, z: 3840, width: 128, height: 128 });
  const after = await adapter.request(request), afterParent = await adapter.request(parent), afterCoarse = await adapter.request(coarse);
  const afterOverview = await adapter.overview({ width: 64, height: 32 });
  expect(after.revision).toBeGreaterThan(before.revision);
  expect(afterParent.revision).toBeGreaterThan(beforeParent.revision);
  expect(afterCoarse.revision).toBeGreaterThan(beforeCoarse.revision);
  expect(afterOverview.revision).toBeGreaterThan(beforeOverview.revision);
  expect(after.rgba).not.toEqual(before.rgba);
  expect(afterCoarse.rgba).not.toEqual(beforeCoarse.rgba);
  expect(after.heights).toEqual(before.heights);
  expect(await adapter.request(distant)).toBe(untouched);
  expect(changes).toEqual([{ chart: 'raster', rect: { x: 384, z: 3840, width: 128, height: 128 }, revision: after.revision }]);
  unsubscribe();
});

it('invalidates geographic cap-dependent output and the correct native chart without touching the other cap', async () => {
  const { source } = fixture(), adapter = create(source);
  const north = { ...request, chart: 'north' as const, x: 0, z: 0 }, south = { ...request, chart: 'south' as const, x: 0, z: -1 };
  const n = await adapter.request(north), s = await adapter.request(south), geographic = await adapter.overview({ width: 64, height: 32 });
  adapter.invalidate('north', { x: 10, z: 10, width: 2, height: 2 });
  expect((await adapter.request(north)).revision).toBeGreaterThan(n.revision);
  expect((await adapter.overview({ width: 64, height: 32 })).revision).toBeGreaterThan(geographic.revision);
  expect(await adapter.request(south)).toBe(s);
});

it('deduplicates identical pending work while one consumer may abort without cancelling its remaining consumer', async () => {
  const { source, state } = fixture(), gate = deferred();
  source.native = async (chart, x, z) => { state.nativeCalls++; await gate.promise; return grid(chart, x, z); };
  const adapter = create(source), controller = new AbortController();
  const a = adapter.request(request, controller.signal), aFailure = a.catch((error) => error);
  const b = adapter.request(request);
  await flush(); expect(state.nativeCalls).toBe(1); expect(adapter.diagnostics().active).toBe(1);
  controller.abort(); expect(await aFailure).toMatchObject({ name: 'AbortError' });
  gate.resolve(); expect((await b).coverage.native).toBe(4096);
  expect(adapter.diagnostics().rendered).toBe(1);
  expect(await adapter.request(request)).toBe(await b);
});

it('bounds persistent caches, queued requests and native work under a deterministic blocked-source burst', async () => {
  const { source, state } = fixture(), gate = deferred(); let active = 0, peak = 0;
  source.native = async (chart, x, z) => {
    state.nativeCalls++; active++; peak = Math.max(peak, active);
    await gate.promise; active--; return grid(chart, x, z);
  };
  const adapter = create(source, { maxBytes: 65536, maxSourceBytes: 65536, maxQueued: 2, maxNativeTiles: 1 });
  const first = adapter.request(request); await flush();
  const second = adapter.request({ ...request, x: 4 }), third = adapter.request({ ...request, x: 5 });
  await expect(adapter.request({ ...request, x: 6 })).rejects.toThrow(/queue.*full/i);
  const blocked = adapter.diagnostics();
  expect(blocked.active).toBe(1); expect(blocked.queued).toBe(2); expect(blocked.pending).toBe(3);
  gate.resolve(); await Promise.all([first, second, third]); await flush();
  const done = adapter.diagnostics();
  expect(peak).toBe(1); expect(state.nativeCalls).toBe(3);
  expect(done.residentBytes).toBeLessThanOrEqual(done.maxBytes);
  expect(done.sourceBytes).toBeLessThanOrEqual(done.maxSourceBytes);
  expect(done.cacheEntries).toBeLessThanOrEqual(2);
  expect(done.pending).toBe(0); expect(done.queued).toBe(0); expect(done.active).toBe(0);
});

it('rejects a superseded reply and rebuilds the latest source instead of caching stale height', async () => {
  const { source, state } = fixture(), gate = deferred(); let first = true;
  source.native = async (chart, x, z) => {
    state.nativeCalls++; const snapshot = grid(chart, x, z, state.offset);
    if (first) { first = false; await gate.promise; } // Deliberately ignore abort to simulate a late network response.
    return snapshot;
  };
  const adapter = create(source), obsolete = adapter.request(request), rejected = obsolete.catch((error) => error);
  await flush(); state.offset = 20;
  adapter.invalidate('raster', { x: 384, z: 3840, width: 128, height: 128 });
  gate.resolve(); expect(await rejected).toMatchObject({ name: 'AbortError' }); await flush();
  expect(adapter.diagnostics().cacheEntries).toBe(0); expect(adapter.diagnostics().rendered).toBe(0);
  const latest = await adapter.request(request);
  expect(latest.heights[0]).toBeGreaterThan(120);
  expect(latest.revision).toBe(1); expect(adapter.diagnostics().rendered).toBe(1);
});

it('releases a failed source slot, allows a real retry, and never silently discards oversized saved edits', async () => {
  const { source, state } = fixture(); let failing = true;
  source.native = async (chart, x, z) => { if (failing) throw new Error('fixture source failure'); return grid(chart, x, z); };
  const adapter = create(source);
  await expect(adapter.request(request)).rejects.toThrow('fixture source failure'); await flush();
  expect(adapter.diagnostics().pending).toBe(0); expect(adapter.diagnostics().cacheEntries).toBe(0);
  failing = false; expect((await adapter.request(request)).coverage.native).toBe(4096);
  const limited = create(source, { maxSourceBytes: 2048 });
  state.edits = [{ chart: 'raster', x: 3, z: 30, resolution: 128,
    vertices: Array.from({ length: 100 }, (_, x) => ({ x, z: 0, height: 99 })), splats: [] }];
  const before = JSON.stringify(state.edits);
  await expect(limited.request(request)).rejects.toThrow(/edit.*budget/i);
  expect(JSON.stringify(state.edits)).toBe(before);
  expect(limited.diagnostics().cacheEntries).toBe(0);
});

it('disposal rejects owned work, prevents a late result from repopulating cache and disconnects the source once', async () => {
  const { source, state } = fixture(), gate = deferred();
  source.native = async (chart, x, z) => { await gate.promise; return grid(chart, x, z); };
  const adapter = create(source), pending = adapter.request(request), failure = pending.catch((error) => error);
  await flush(); adapter.dispose(); adapter.dispose();
  expect(await failure).toMatchObject({ name: 'AbortError' });
  expect(state.listener).toBeNull(); expect(state.disposed).toBe(1);
  gate.resolve(); await flush();
  expect(adapter.diagnostics()).toMatchObject({ disposed: true, residentBytes: 0, sourceBytes: 0, pending: 0, cacheEntries: 0 });
  await expect(adapter.request(request)).rejects.toMatchObject({ name: 'AbortError' });
});

it('rejects malformed coordinates and budgets before loading terrain or allocating output', async () => {
  const { source, state } = fixture(), adapter = create(source);
  for (const input of [{ ...request, lod: -5 }, { ...request, x: NaN }, { ...request, seaLevel: Infinity }, { ...request, pixels: 4096 }])
    await expect(adapter.request(input as typeof request)).rejects.toBeInstanceOf(RangeError);
  await expect(adapter.overview({ width: 1, height: 1 })).rejects.toBeInstanceOf(RangeError);
  expect(() => create(source, { maxBytes: NaN })).toThrow(RangeError);
  expect(state.nativeCalls).toBe(0); expect(adapter.diagnostics().pending).toBe(0);
});
