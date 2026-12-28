import { expect, it, vi } from 'vitest';
import { renderLiveMap } from '@/models/navigation/LiveMapRaster';
import type { LiveMapJob } from '@/models/navigation/LiveMapTypes';
it('filters only real saved paint as3D does and never changes height, stock, or authority buffers', async () => {
  const x = (8.5 * 128) / 63,
    z = (16.25 * 128) / 63,
    positions = new Float32Array([0, 50, 0, 128, 50, 0, 0, 50, 128, 128, 50, 128]);
  const job: LiveMapJob = {
    key: 'style',
    chart: 'raster',
    x: 0,
    z: 24,
    lod: 0,
    width: 1,
    height: 1,
    bounds: { x: x - 0.5, z: 3072 + z - 0.5, width: 1, height: 1 },
    revision: 3,
    paint: true,
    geographic: true,
    native: [{ chart: 'raster', x: 0, z: 24, resolution: 2, positions, source: 'live' }],
    edits: [
      {
        chart: 'raster',
        x: 0,
        z: 24,
        resolution: 2,
        vertices: [{ x: 0, z: 0, height: 999 }],
        splats: [
          { idx: 16 * 64 + 8, r: 0, g: 255 },
          { idx: 16 * 64 + 9, r: 255, g: 0 },
          { idx: 17 * 64 + 8, r: 128, g: 255 },
          { idx: 17 * 64 + 9, r: 64, g: 128 },
        ],
      },
    ],
    polarSpent: { 'polar-v1:water_ice:0:0': 7 },
  };
  const before = JSON.stringify(job),
    capture = { moss: new Float32Array(1), dug: new Float32Array(1) };
  const actual = await renderLiveMap(
    job,
    null,
    async () => undefined,
    () => false,
    capture
  );
  expect(capture.moss[0]).toBeCloseTo((255 * 0.375 + 128 * 0.125 + 64 * 0.125) / 255, 6);
  expect(capture.dug[0]).toBeCloseTo((255 * 0.375 + 255 * 0.125 + 128 * 0.125) / 255, 6);
  expect([...actual.heights]).toEqual([50]);
  expect(actual.waterMode).toBe('none');
  const unpainted = { moss: new Float32Array(1), dug: new Float32Array(1) };
  const plain = await renderLiveMap(
    { ...job, paint: false },
    null,
    async () => undefined,
    () => false,
    unpainted
  );
  expect([...unpainted.moss, ...unpainted.dug]).toEqual([0, 0]);
  expect([...plain.heights]).toEqual([50]);
  expect([...actual.rgba]).not.toEqual([...plain.rgba]);
  const preview = await renderLiveMap({ ...job, seaLevel: 51 }, null, async () => undefined);
  expect(preview.waterMode).toBe('sea-preview');
  expect([...preview.heights]).toEqual([50]);
  expect(JSON.stringify(job)).toBe(before);
});

it('paints coarse8m pixels without starting a grain bake, with strict cancellation', async () => {
  vi.resetModules();
  const raster = await import('@/models/navigation/LiveMapRaster');
  const style = await import('@/models/terrain/TerrainSurfaceStyle');
  const job: LiveMapJob = {
    key: 'coarse',
    chart: 'raster',
    x: 0,
    z: 24,
    lod: 2,
    width: 8,
    height: 8,
    bounds: { x: 0, z: 3072, width: 64, height: 64 },
    revision: 0,
    paint: false,
    geographic: true,
    native: [],
    edits: [],
  };
  const overview = { width: 2, height: 2, values: new Uint16Array(4).fill(20000) };
  let yields = 0;
  const tile = await raster.renderLiveMap(job, overview, async () => {
    yields++;
  });
  expect(tile.coverage.overview).toBe(64);
  expect(yields).toBe(1);
  expect(style.terrainStyleDiagnostics()).toMatchObject({
    styleCacheBytes: 0,
    styleScratchBytes: 0,
    styleGenerations: 0,
  });
  await expect(
    raster.renderLiveMap(
      job,
      overview,
      async () => undefined,
      () => true
    )
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(style.terrainStyleDiagnostics().styleGenerations).toBe(0);
});
