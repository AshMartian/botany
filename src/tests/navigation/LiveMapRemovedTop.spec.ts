import { afterEach, expect, it, vi } from 'vitest';
import { renderLiveMap } from '@/models/navigation/LiveMapRaster';
import { LiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import type { LiveMapJob } from '@/models/navigation/LiveMapTypes';
afterEach(() => vi.unstubAllGlobals());
function job(mask: number[]): LiveMapJob {
  return {
    key: 'removed-top',
    chart: 'raster',
    x: 0,
    z: 0,
    lod: 0,
    width: 64,
    height: 64,
    bounds: { x: 0, z: 0, width: 128, height: 128 },
    revision: 1,
    paint: true,
    geographic: false,
    interpolation: 'bilinear',
    native: [
      {
        chart: 'raster',
        x: 0,
        z: 0,
        resolution: 2,
        source: 'live',
        positions: new Float32Array([0, 10, 0, 128, 10, 0, 0, 10, 128, 128, 10, 128]),
        surfaceMask: new Uint8Array(mask),
      } as any,
    ],
    edits: [
      {
        chart: 'raster',
        x: 0,
        z: 0,
        resolution: 2,
        vertices: [{ x: 0, z: 0, height: 999 }],
        splats: [],
        baseGrid: new Float32Array(4).fill(0.9),
      },
    ],
  };
}
it('does not label a removed native roof as ground or fill it from saved/overview heights', async () => {
  const tile = await renderLiveMap(
    job([0]),
    { width: 2, height: 2, values: new Uint16Array(4).fill(50000) },
    async () => {
      /* bounded fixture yield */
    }
  );
  expect(tile.coverage.native).toBe(0);
  expect(tile.coverage.overview).toBe(0);
  expect(tile.coverage.missing).toBe(4096);
  expect(Array.from(tile.heights).every(Number.isNaN)).toBe(true);
  expect((tile as any).unavailable).toEqual(new Uint8Array(4096).fill(1));
  for (let i = 3; i < tile.rgba.length; i += 4) expect(tile.rgba[i]).toBe(255);
});
it('keeps the surviving native triangle while marking only the removed half unavailable', async () => {
  const tile = await renderLiveMap(
    job([1]),
    { width: 2, height: 2, values: new Uint16Array(4).fill(50000) },
    async () => {
      /* bounded fixture yield */
    }
  );
  expect(tile.heights[10 * 64 + 50]).toBe(10);
  expect(Number.isNaN(tile.heights[50 * 64 + 10])).toBe(true);
  expect(tile.coverage.native).toBe(2080);
  expect(tile.coverage.missing).toBe(2016);
});
it.each([{ mask: [] }, { mask: [255] }])(
  'does not fall back to a saved roof when native coverage metadata is malformed: $mask',
  async ({ mask }) => {
    const tile = await renderLiveMap(
      job(mask),
      { width: 2, height: 2, values: new Uint16Array(4).fill(50000) },
      async () => {
        /* fixture yield */
      }
    );
    expect(tile.coverage.native).toBe(0);
    expect(tile.coverage.overview).toBe(0);
    expect(Array.from(tile.heights).every(Number.isNaN)).toBe(true);
  }
);
it('keeps explicit removal unavailable even if live positions are absent and saved base heights exist', async () => {
  const input = job([0]);
  delete input.native[0].positions;
  const tile = await renderLiveMap(
    input,
    { width: 2, height: 2, values: new Uint16Array(4).fill(50000) },
    async () => {
      /* fixture yield */
    }
  );
  expect(tile.coverage).toEqual({ native: 0, overview: 0, missing: 4096 });
});
it('charges native and output masks to the existing source/cache byte budgets', async () => {
  const input = job([0]),
    native = input.native[0];
  const adapter = new LiveMapTileAdapter({
    source: {
      runtime: () => ({ nativeCaps: false, interpolation: 'bilinear' }),
      native: async () => native,
      edits: async () => [],
      overview: async () => null,
    },
    useWorker: false,
    maxBytes: 65536,
    maxSourceBytes: 1024,
    yieldControl: async () => {
      /* fixture yield */
    },
  });
  try {
    const tile = await adapter.request({ chart: 'raster', x: 0, z: 0, lod: 0, pixels: 64 });
    expect(adapter.diagnostics().sourceBytes).toBe((native.positions?.byteLength ?? 0) + 1 + 128);
    expect(adapter.diagnostics().residentBytes).toBe(
      tile.rgba.byteLength + tile.heights.byteLength + 4096
    );
    expect(adapter.diagnostics().residentBytes).toBeLessThanOrEqual(adapter.diagnostics().maxBytes);
  } finally {
    adapter.dispose();
  }
});
it('bounds empty spatial edit-query entries and requeries evicted regions without dropping live edits', async () => {
  const edits = vi.fn(async () => []);
  const adapter = new LiveMapTileAdapter({
    source: {
      edits,
      native: async () => null,
      overview: async () => ({ width: 2, height: 2, values: new Uint16Array(4).fill(10000) }),
    },
    useWorker: false,
    maxBytes: 1024,
    maxSourceBytes: 1024,
    yieldControl: async () => {
      /* fixture yield */
    },
  });
  const request = (i: number) =>
    adapter.request({ chart: 'raster', x: i % 20, z: Math.floor(i / 20), lod: 2, pixels: 64 });
  try {
    for (let i = 0; i < 40; i++) await request(i);
    expect(adapter.diagnostics().editEntries).toBeLessThanOrEqual(
      adapter.diagnostics().maxEditEntries
    );
    expect(adapter.diagnostics().editEntries).toBe(32);
    expect(adapter.diagnostics().editBytes).toBe(0);
    const calls = edits.mock.calls.length;
    await request(0);
    expect(edits.mock.calls.length).toBe(calls + 1);
    await request(39);
    expect(edits.mock.calls.length).toBe(calls + 1);
  } finally {
    adapter.dispose();
  }
});
it('includes the unavailable mask in the owned worker reply transfer list', async () => {
  const messages: { value: any; transfer?: Transferable[] }[] = [];
  const scope = {
    onmessage: null as null | ((event: any) => void),
    postMessage: (value: any, transfer?: Transferable[]) => {
      messages.push({ value, transfer });
    },
  };
  vi.stubGlobal('self', scope);
  await import('@/models/navigation/LiveMap.worker');
  scope.onmessage?.({ data: { kind: 'render', id: 77, job: job([0]) } });
  await vi.waitFor(() =>
    expect(messages.some((row) => row.value.id === 77 && row.value.tile)).toBe(true)
  );
  const reply = messages.find((row) => row.value.id === 77 && row.value.tile);
  expect(reply?.transfer).toContain(reply?.value.tile.unavailable.buffer);
  expect(reply?.value.tile.coverage.missing).toBe(4096);
});
