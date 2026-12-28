import { expect, it, vi } from 'vitest';
import { renderLiveMap } from '@/models/navigation/LiveMapRaster';
import { LiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import { buildSurveyPositions, sampleSurvey } from '@/models/navigation/SurveyTile';
import { getMapRuntimeFrame } from '@/models/navigation/MapRuntimeFrame';
import {
  beginLiveMapOverview,
  applyLiveMapOverviewBatch,
} from '@/models/navigation/LiveMapOverviewAccumulator';
import type { LiveMapJob } from '@/models/navigation/LiveMapTypes';
import type { TerrainChunkData } from '@/stores/terrainStore';
const immediate = async () => {};
const positions = new Float32Array([0, 10, 0, 128, 30, 0, 0, 50, 128, 128, 90, 128]);
const job = (): LiveMapJob => ({
  key: 'main',
  chart: 'raster',
  x: 0,
  z: 0,
  lod: 0,
  width: 2,
  height: 2,
  bounds: { x: 0, z: 0, width: 128, height: 128 },
  revision: 1,
  paint: true,
  geographic: true,
  nativeCaps: false,
  interpolation: 'bilinear',
  native: [{ chart: 'raster', x: 0, z: 0, resolution: 2, positions, source: 'live' }],
  edits: [],
});
it('uses current raster bilinear gameplay even at polar latitudes', async () => {
  const input = job();
  input.native.push({
    chart: 'north',
    x: 0,
    z: 0,
    resolution: 2,
    positions: new Float32Array([0, 400, 0, 128, 400, 0, 0, 400, 128, 128, 400, 128]),
    source: 'live',
  });
  const output = await renderLiveMap(input, null, immediate);
  expect([...output.heights]).toEqual([26.25, 38.75, 48.75, 66.25]);
  expect(output.coverage.native).toBe(4);
});
it('keeps explicit charted triangle fixtures independent from current main policy', async () => {
  const input = job();
  input.bounds.z = 3072;
  input.native[0].z = 24;
  input.nativeCaps = true;
  input.interpolation = 'triangle';
  expect([...(await renderLiveMap(input, null, immediate)).heights]).toEqual([30, 40, 50, 70]);
});
it('restores durable normalized baseGrid before contradictory remote RAW without mutating authority', async () => {
  const baseGrid = new Float32Array(4).fill(0.25),
    before = baseGrid.slice();
  const record = {
    chunkId: '0_24',
    width: 2,
    height: 2,
    baseGrid,
    vertexData: [],
    resourceNodes: [],
    defaultVertexData: {},
    updatedAt: 'fixed',
  } as unknown as TerrainChunkData;
  const rebuilt = buildSurveyPositions(new Uint16Array(4).fill(65535).buffer, 0, 24, record),
    p = rebuilt.positions;
  expect(p[1]).toBeGreaterThan(115);
  expect(p[1]).toBeLessThan(140);
  expect(
    sampleSurvey({ x: 0, z: 24, positions: p, resolution: 2, source: 'heightmap' }, 32, 3104)
  ).toBeCloseTo(p[1] * 0.5625 + p[4] * 0.1875 + p[7] * 0.1875 + p[10] * 0.0625, 6);
  const input = job();
  input.bounds.z = 3072;
  input.native = [];
  input.edits = [
    { chart: 'raster', x: 0, z: 24, resolution: 2, baseGrid, vertices: [], splats: [] },
  ];
  const output = await renderLiveMap(input, null, immediate);
  expect([...output.heights].every((h) => h > 115 && h < 140)).toBe(true);
  expect(output.coverage.native).toBe(4);
  expect(baseGrid).toEqual(before);
  expect(output.heights[0]).toBe(
    Math.fround(
      sampleSurvey({ x: 0, z: 24, positions: p, resolution: 2, source: 'heightmap' }, 32, 3104)!
    )
  );
});
it('streams a saved base into a missing overview and clears its provenance when removed', async () => {
  const input = job();
  input.width = 144;
  input.height = 72;
  input.bounds = { x: 0, z: 0, width: 18432, height: 9216 };
  input.native = [];
  const acc = await beginLiveMapOverview(input, null, immediate);
  const patch = {
    chart: 'raster' as const,
    x: 0,
    z: 24,
    resolution: 2,
    baseGrid: new Float32Array(4).fill(0.25),
    vertices: [],
    splats: [],
  };
  await applyLiveMapOverviewBatch(acc, [patch], null, immediate);
  expect(acc.tile.coverage).toEqual({ native: 1, overview: 0, missing: 144 * 72 - 1 });
  expect(acc.tile.heights[24 * 144]).toBeGreaterThan(115);
  await applyLiveMapOverviewBatch(acc, [{ ...patch, baseGrid: undefined }], null, immediate);
  expect(acc.tile.coverage).toEqual({ native: 0, overview: 0, missing: 144 * 72 });
  expect(acc.tile.rgba[24 * 144 * 4 + 3]).toBe(0);
});
it('injects the browser raster/bilinear policy into tile jobs', async () => {
  const native = vi.fn(async () => ({
    chart: 'raster' as const,
    x: 0,
    z: 0,
    resolution: 2,
    positions,
    source: 'live' as const,
  }));
  const adapter = new LiveMapTileAdapter({
    useWorker: false,
    yieldControl: immediate,
    source: {
      runtime: () => ({ nativeCaps: false, interpolation: 'bilinear' }),
      overview: async () => null,
      edits: async () => [],
      native,
    },
  });
  const output = await adapter.request({ chart: 'raster', x: 0, z: 0, lod: 0, pixels: 64 });
  expect(native).toHaveBeenCalledTimes(1);
  await expect(adapter.request({ chart: 'north', x: 0, z: 0, lod: 0, pixels: 64 })).rejects.toThrow(
    'unavailable'
  );
  expect(output.heights[0]).toBeCloseTo(10 + 20 / 128 + 40 / 128 + 20 / 128 ** 2, 5);
  adapter.dispose();
});
it('exposes snapshot-only origin conversions without changing terrain mode', () => {
  const frame = getMapRuntimeFrame();
  expect(frame).toMatchObject({ chart: 'raster', nativeCaps: false, interpolation: 'bilinear' });
  const point = { x: 15, z: -7 },
    geo = frame.engineToGeographic(point);
  expect(frame.geographicToEngine(geo)).toEqual(point);
  expect(frame.projectGeographic(geo)).toEqual(geo);
});
it('accepts a complete densely graded and painted main patch including its durable base within a bounded batch', async () => {
  const patch = {
    chart: 'raster' as const,
    x: 0,
    z: 24,
    resolution: 128,
    baseGrid: new Float32Array(128 ** 2).fill(0.25),
    vertices: Array.from({ length: 128 ** 2 }, (_, i) => ({
      x: i % 128,
      z: Math.floor(i / 128),
      height: 200,
    })),
    splats: Array.from({ length: 4096 }, (_, idx) => ({ idx, r: 128, g: 128 })),
  };
  const adapter = new LiveMapTileAdapter({
    useWorker: false,
    yieldControl: immediate,
    source: {
      runtime: () => ({ nativeCaps: false, interpolation: 'bilinear' }),
      overview: async () => null,
      edits: async () => [],
      native: async () => null,
      editBatches: async function* () {
        yield [patch];
      },
    },
  });
  const result = await adapter.overview({ width: 144, height: 72 });
  expect(result.heights[24 * 144]).toBe(200);
  const diagnostics = adapter.diagnostics();
  expect(diagnostics.peakBatchBytes).toBeGreaterThan(512 * 1024);
  expect(diagnostics.peakBatchBytes).toBeLessThanOrEqual(diagnostics.maxBatchBytes);
  adapter.dispose();
});
