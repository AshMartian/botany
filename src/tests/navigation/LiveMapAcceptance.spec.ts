import { expect, it } from 'vitest';
import { renderLiveMap } from '@/models/navigation/LiveMapRaster';
import type { LiveMapJob, LiveMapNativeTile, LiveMapEditPatch } from '@/models/navigation/LiveMapTypes';
import type { TerrainChart } from '@/models/terrain/PlanetTopology';

// Independent analytic fixtures in game units. These are not calibrated Mars elevations.
const size = 128, resolution = 128;
const immediate = () => Promise.resolve();
function native(chart: TerrainChart, x: number, z: number, height: (x: number, z: number, gx: number, gz: number) => number): LiveMapNativeTile {
  const positions = new Float32Array(resolution * resolution * 3);
  for (let row = 0; row < resolution; row++) for (let col = 0; col < resolution; col++) {
    const i = (row * resolution + col) * 3, px = col * size / (resolution - 1), pz = row * size / (resolution - 1);
    positions[i] = px; positions[i + 1] = height(px, pz, col, row); positions[i + 2] = pz;
  }
  return { chart, x, z, resolution, positions, source: 'live' };
}
function job(tiles: LiveMapNativeTile[] = [], edits: LiveMapEditPatch[] = [], extra: Partial<LiveMapJob> = {}): LiveMapJob {
  return { key: 'independent-fixture', chart: 'raster', x: 3, z: 30, lod: 0,
    width: 64, height: 64, bounds: { x: 384, z: 3840, width: 128, height: 128 }, revision: 7,
    paint: true, geographic: true, native: tiles, edits, ...extra };
}
function fingerprint(value: LiveMapJob): string {
  return JSON.stringify({ ...value, native: value.native.map((tile) => ({ ...tile,
    positions: tile.positions ? Array.from(tile.positions) : undefined,
    raw: tile.raw ? Array.from(new Uint8Array(tile.raw)) : undefined })) });
}

it('samples the real indexed triangle surface rather than a bilinear saddle or height-picture brightness', async () => {
  const input = job([native('raster', 3, 30, (_x, _z, col, row) => Math.abs(col - row) * 2)]);
  const before = fingerprint(input), tile = await renderLiveMap(input, null, immediate);
  expect(tile.coverage).toEqual({ native: 4096, overview: 0, missing: 0 });
  // Every centre on the 00→11 mesh diagonal is exactly zero; bilinear mixing would lift it.
  for (let i = 0; i < 64; i++) expect(tile.heights[i * 64 + i]).toBeCloseTo(0, 6);
  expect(tile.heights[15 * 64 + 47]).toBeCloseTo(127, 5);
  expect(tile.heights[47 * 64 + 15]).toBeCloseTo(127, 5);
  expect(tile.revision).toBe(7);
  expect(fingerprint(input), 'Rendering does not rewrite or detach source geometry').toBe(before);
});

it('keeps unavailable height explicitly missing and transparent instead of inventing zero-elevation terrain', async () => {
  const tile = await renderLiveMap(job(), null, immediate);
  expect(tile.coverage).toEqual({ native: 0, overview: 0, missing: 4096 });
  expect(Array.from(tile.heights).every(Number.isNaN)).toBe(true);
  expect(Array.from(tile.rgba).every((value) => value === 0)).toBe(true);
  expect(tile.waterMode).toBe('none');
});

it.each<TerrainChart>(['north', 'south'])('geographic output samples the %s native chart, not the obsolete raster frame', async (chart) => {
  const north = chart === 'north', tz = north ? 0 : -1, base = north ? 100 : 200;
  const tile = await renderLiveMap(job([
    native(chart, 0, tz, (x, z) => base + x * .01 + (tz * 128 + z) * .02),
    native('raster', 0, north ? 0 : 71, () => 450),
  ], [], { bounds: { x: 0, z: north ? 0 : 9088, width: 128, height: 128 }, x: 0, z: north ? 0 : 71 }), null, immediate);
  expect(tile.coverage.native).toBe(4096);
  // Independent azimuthal formula at geographic pixel centre (1,63) or (1,9151).
  const radius = north ? 63 : 65, angle = 2 * Math.PI / 18432;
  const expected = base + radius * Math.sin(angle) * .01 + (north ? 1 : -1) * radius * Math.cos(angle) * .02;
  expect(tile.heights[31 * 64]).toBeCloseTo(expected, 4);
  expect(tile.heights[31 * 64]).toBeLessThan(300);
});

it('keeps both longitude copies continuous at the raster seam with native edge orientation intact', async () => {
  const make = (x: number) => native('raster', x, 32, (px, pz) => 100 + Math.cos((x * 128 + px) * Math.PI * 2 / 18432) * 10 + pz * .01);
  const left = await renderLiveMap(job([make(0)], [], { x: 0, z: 32, bounds: { x: 0, z: 4096, width: 128, height: 128 } }), null, immediate);
  const right = await renderLiveMap(job([make(143)], [], { x: 143, z: 32, bounds: { x: 18304, z: 4096, width: 128, height: 128 } }), null, immediate);
  for (const row of [0, 17, 63]) for (let col = 0; col < 64; col++)
    expect(left.heights[row * 64 + col]).toBeCloseTo(right.heights[row * 64 + 63 - col], 4);
});

it('round-trips actual saved vertex/paint records into the same native surface without changing those records', async () => {
  const grid = native('raster', 3, 30, (x, z) => 120 + x * .125 - z * .0625);
  const patch: LiveMapEditPatch = { chart: 'raster', x: 3, z: 30, resolution, vertices: [], splats: [] };
  for (let z = 0; z < resolution; z++) for (let x = 0; x < resolution; x++)
    patch.vertices.push({ x, z, height: grid.positions![(z * resolution + x) * 3 + 1] });
  for (let idx = 0; idx < 4096; idx++) patch.splats.push({ idx, r: idx % 2 ? 200 : 0, g: idx % 3 ? 0 : 160 });
  const liveJob = job([grid], [patch]), before = fingerprint(liveJob);
  const live = await renderLiveMap(liveJob, null, immediate);
  // A fresh renderer gets only a RAW base and JSON-restored overrides, as after a process reload.
  const bytes = new Uint8Array(128 * 128 * 2); bytes.fill(127);
  const restoredPatch = JSON.parse(JSON.stringify(patch));
  const restored = await renderLiveMap(job([{ chart: 'raster', x: 3, z: 30, resolution, raw: bytes.buffer, source: 'raw' }], [restoredPatch]), null, immediate);
  expect(restored.heights).toEqual(live.heights);
  expect(restored.rgba).toEqual(live.rgba);
  expect(restored.coverage).toEqual(live.coverage);
  expect(JSON.stringify(restoredPatch)).toBe(JSON.stringify(patch));
  expect(fingerprint(liveJob)).toBe(before);
});

it('treats persisted paint as an optional presentation overlay without altering height or source revision', async () => {
  const patch: LiveMapEditPatch = { chart: 'raster', x: 3, z: 30, resolution, vertices: [],
    splats: Array.from({ length: 4096 }, (_, idx) => ({ idx, r: 255, g: 0 })) };
  const input = job([native('raster', 3, 30, () => 120)], [patch]), before = fingerprint(input);
  const painted = await renderLiveMap(input, null, immediate);
  const unpainted = await renderLiveMap({ ...input, paint: false }, null, immediate);
  expect(painted.heights).toEqual(unpainted.heights);
  expect(painted.rgba).not.toEqual(unpainted.rgba);
  expect(painted.revision).toBe(unpainted.revision);
  expect(fingerprint(input)).toBe(before);
});

it('labels hypothetical sea threshold separately and never turns a low closed basin into claimed actual water', async () => {
  const input = job([native('raster', 3, 30, () => 10)]), before = fingerprint(input);
  const dry = await renderLiveMap(input, null, immediate);
  const preview = await renderLiveMap({ ...input, seaLevel: 50 }, null, immediate);
  expect(dry.waterMode).toBe('none');
  expect(preview.waterMode).toBe('sea-preview');
  expect(preview.heights).toEqual(dry.heights);
  expect(preview.rgba).not.toEqual(dry.rgba);
  expect(fingerprint(input)).toBe(before);
  // There is no liquid-depth/volume output: this adapter does not add hydrology authority.
  expect('depth' in preview).toBe(false); expect('volume' in preview).toBe(false);
});

it('yields bounded raster row groups and cooperatively aborts without publishing a partial tile', async () => {
  const input = job([native('raster', 3, 30, () => 100)]), before = fingerprint(input);
  let yields = 0;
  await expect(renderLiveMap(input, null, async () => { yields++; }, () => yields >= 3)).rejects.toMatchObject({ name: 'AbortError' });
  expect(yields).toBe(3);
  let completedYields = 0;
  await renderLiveMap(input, null, async () => { completedYields++; });
  expect(completedYields).toBeGreaterThanOrEqual(8);
  expect(fingerprint(input)).toBe(before);
});
