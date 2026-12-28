import { expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { generateRegolith, generateRegolithAsync } from '@/models/terrain/Regolith';
import { buildPolarMask, filteredDustMantle } from '@/models/terrain/PolarBiome';
import {
  prepareTerrainStyle,
  sampleRegolithGrain,
  terrainBiomeWeights,
  terrainStyleDiagnostics,
  TERRAIN_BIOME_GLSL,
} from '@/models/terrain/TerrainSurfaceStyle';
const hash = (bytes: Uint8Array | string) => createHash('sha256').update(bytes).digest('hex');
const expectedRegolith = '22ab95819b6bf506db346d64b072961d05c14573ce01c78860d22be3e522e45e';
it('retains the existing3D regolith texture and original shader-weight bytes', () => {
  expect(hash(generateRegolith())).toBe(expectedRegolith);
  expect(hash(TERRAIN_BIOME_GLSL)).toBe(
    'da3e657768854b4e3edd292d54548cdcf94a5a7ebc662d91f5d048e7e6381dd7'
  );
});
it('yields the identical seeded packedRGBA bake in bounded batches and can cancel during generation', async () => {
  const pause = vi.fn(async () => undefined);
  expect(hash(await generateRegolithAsync(pause))).toBe(expectedRegolith);
  expect(pause.mock.calls.length).toBeGreaterThan(100);
  let yields = 0;
  await expect(
    generateRegolithAsync(
      async () => {
        yields++;
      },
      () => yields >= 3
    )
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(yields).toBe(3);
});
it('uses actual drift/grit weights rather than selecting gravel solely by elevation', () => {
  expect(Array.from(terrainBiomeWeights(200, 0, -0.4, 0.5))).toEqual([0.9, 0.1, 0, 0, 0]);
  const dusty = terrainBiomeWeights(200, 0, 0.4, 0.5);
  expect(dusty[1]).toBeCloseTo(0.92, 12);
  expect(Array.from(terrainBiomeWeights(200, 0.7, 0, 0.5))).toEqual([0, 0, 0, 1, 0]);
  expect(Array.from(terrainBiomeWeights(500, 0, 0.4, 0.5))).toEqual([0, 0, 0, 0, 1]);
});
it('matches quantized bilinear3D dust-mask sampling and both sides of native chunk/world seams', () => {
  const origin = { x: 1280, z: 3072 },
    mask = buildPolarMask(origin, 128);
  const x = 17.3,
    z = 25.8,
    gx = x / 2,
    gz = z / 2,
    ix = Math.floor(gx),
    iz = Math.floor(gz),
    u = gx - ix,
    v = gz - iz;
  const at = (a: number, b: number) => mask[(b * 65 + a) * 4 + 3] / 255;
  const expected =
    (at(ix, iz) * (1 - u) + at(ix + 1, iz) * u) * (1 - v) +
    (at(ix, iz + 1) * (1 - u) + at(ix + 1, iz + 1) * u) * v;
  expect(filteredDustMantle({ x: origin.x + x, z: origin.z + z }, 1)).toBeCloseTo(expected, 12);
  const left = buildPolarMask(origin, 128),
    right = buildPolarMask({ x: origin.x + 128, z: origin.z }, 128);
  for (let row = 0; row < 65; row++)
    expect(left[(row * 65 + 64) * 4 + 3]).toBe(right[row * 65 * 4 + 3]);
  expect(filteredDustMantle({ x: 18432, z: 4096 }, 1)).toBe(
    filteredDustMantle({ x: 0, z: 4096 }, 1)
  );
});
it('filters both dust octaves at coarse footprints rather than aliasing native9m detail', () => {
  const fine = Array.from({ length: 64 }, (_, i) =>
    filteredDustMantle({ x: i * 19, z: 4010 + i * 7 }, 1)
  );
  const coarse = Array.from({ length: 64 }, (_, i) =>
    filteredDustMantle({ x: i * 19, z: 4010 + i * 7 }, 16)
  );
  const variance = (values: number[]) => {
    const mean = values.reduce((a, b) => a + b) / values.length;
    return values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  };
  expect(variance(coarse)).toBeLessThan(variance(fine));
  for (let i = 0; i < 64; i++)
    expect(filteredDustMantle({ x: i * 19, z: 4010 + i * 7 }, 64)).toBe(0.5);
});
it('keeps a bounded shared grain mip cache, periodicworld anchors and no unresolved coarse pebbles', async () => {
  await prepareTerrainStyle(async () => undefined);
  expect(terrainStyleDiagnostics()).toMatchObject({
    styleCacheBytes: 87381,
    styleCacheMaxBytes: 87381,
    styleScratchBytes: 0,
    styleGenerating: false,
    styleGrainMeanByte: 142,
  });
  const point = { x: 127.8, z: 3098.4 };
  expect(sampleRegolithGrain(point, 0.5, 0.12)).toBeCloseTo(
    sampleRegolithGrain({ x: point.x + 128, z: point.z + 128 }, 0.5, 0.12),
    12
  );
  expect(sampleRegolithGrain({ x: 0, z: 4096 }, 1)).toBe(
    sampleRegolithGrain({ x: 18432, z: 4096 }, 1)
  );
  const coarse = sampleRegolithGrain(point, 16);
  expect(coarse).toMatchInlineSnapshot(`0.5568627450980392`);
  for (let i = 0; i < 16; i++)
    expect(sampleRegolithGrain({ x: i * 1.7, z: i * 2.3 }, 16)).toBe(coarse);
  const pause = vi.fn(async () => undefined);
  await prepareTerrainStyle(pause);
  expect(pause).not.toHaveBeenCalled();
});
it('cancels scratch initialization cleanly and permits a later consumer to restart', async () => {
  vi.resetModules();
  const fresh = await import('@/models/terrain/TerrainSurfaceStyle');
  let yields = 0;
  await expect(
    fresh.prepareTerrainStyle(
      async () => {
        yields++;
        expect(fresh.terrainStyleDiagnostics().styleScratchBytes).toBeLessThanOrEqual(589824);
      },
      () => yields >= 3
    )
  ).rejects.toMatchObject({ name: 'AbortError' });
  expect(fresh.terrainStyleDiagnostics()).toMatchObject({
    styleCacheBytes: 0,
    styleScratchBytes: 0,
    styleGenerating: false,
  });
  await fresh.prepareTerrainStyle(async () => undefined);
  expect(fresh.terrainStyleDiagnostics().styleCacheBytes).toBe(87381);
});

it('a cancelled first initializer does not cancel an independent waiting map consumer', async () => {
  vi.resetModules();
  const fresh = await import('@/models/terrain/TerrainSurfaceStyle');
  let yields = 0;
  const first = fresh.prepareTerrainStyle(
    async () => {
      yields++;
    },
    () => yields >= 3
  );
  const other = fresh.prepareTerrainStyle(async () => undefined);
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  await other;
  expect(fresh.terrainStyleDiagnostics()).toMatchObject({
    styleCacheBytes: 87381,
    styleScratchBytes: 0,
    styleGenerating: false,
    styleGenerations: 2,
  });
});
