import 'fake-indexeddb/auto';
import { createPinia, setActivePinia } from 'pinia';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useTerrainStore } from '@/stores/terrainStore';
import { buildTerrainMeshBuffers, parseRaw16BitHeightmap } from '@/models/terrain/HeightmapParser';
import { sampleGridHeightBilinear } from '@/models/terrain/TerrainHeightSampler';
import { newProduction } from '@/models/machines/Production';
import { quarryTerrainChecks } from '@/models/machines/QuarrySurvey';
import {
  pinRemoteTerrain,
  remoteGrid,
  remoteHeight,
  remoteObstacles,
  warmRemoteTerrain,
} from '@/services/RemoteTerrain';

const n = 128;
const step = n / (n - 1);
function patch(seed = 28000) {
  return Uint16Array.from({ length: n * n }, (_, i) => seed + i);
}
beforeEach(() => {
  setActivePinia(createPinia());
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(patch()))
  );
});
afterEach(() => vi.unstubAllGlobals());

it('waits for one native grid and matches streamed bilinear heights and sector indices', async () => {
  const x = 72 * n,
    z = 38 * n;
  expect(remoteHeight(x + 14, z + 11)).toBeNull();
  expect(remoteGrid(72, 38)).toBeNull();
  await warmRemoteTerrain(x + 14, z + 11);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(
    'https://ashmartian.com/mars/patch_38_72.raw',
    expect.anything()
  );
  const { positions } = buildTerrainMeshBuffers({
    heightmapData: parseRaw16BitHeightmap(patch().buffer).data,
    chunkX: 72,
    chunkY: 38,
    chunkSize: n,
    resolution: n,
    heightScale: 512,
  });
  const grid = remoteGrid(72, 38);
  if (!grid) throw Error('Grid missing after load');
  expect(grid.resolution).toBe(n);
  expect(grid.heights.every((h, i) => h === positions[i * 3 + 1])).toBe(true);
  expect(remoteHeight(x + 17.375, z + 29.125)).toBe(
    sampleGridHeightBilinear(positions, n, n, 17.375, 29.125)
  );
  await pinRemoteTerrain(x + 17, z + 29);
  setActivePinia(createPinia());
  const saved = await useTerrainStore().loadPersistedChunk('72_38');
  expect(saved?.baseGrid?.[1]).toBe(parseRaw16BitHeightmap(patch().buffer).data[1]);
  expect(saved?.resourcesPending).toBe(true);
  expect(saved?.vertexData).toHaveLength(0);
});

it('restores graded terrain from the save and invalidates changed heights in memory', async () => {
  const x = 4 * n,
    z = 6 * n;
  await useTerrainStore().updateVerticesBatch(
    '4_6',
    [
      { x: 10, y: 11, properties: { height: -14.25 } },
      { x: 11, y: 11, properties: { height: 0 } },
    ],
    new Float32Array(n * n).fill(0.45)
  );
  setActivePinia(createPinia());
  await warmRemoteTerrain(x + 10, z + 11);
  expect(fetch).not.toHaveBeenCalled();
  expect(remoteHeight(x + 10.5 * step, z + 11 * step)).toBeCloseTo(-7.125, 8);
  const store = useTerrainStore();
  await store.updateVerticesBatch('4_6', [{ x: 10, y: 11, properties: { height: 123 } }]);
  expect(remoteHeight(x + 10 * step, z + 11 * step)).toBeCloseTo(123, 8);
  await store.updateVertexData('4_6', 10, 11, { height: 99 });
  expect(remoteGrid(4, 6)?.heights[11 * n + 10]).toBe(99);
});

it('pins the live base for an approved site through travel, reload and resource initialization', async () => {
  const x = 70 * n + 30,
    z = 39 * n + 30;
  const source = new Float32Array(n * n).fill(0.32);
  vi.stubGlobal('terrainManager', {
    loadedChunks: new Map([['70_39', { getBaseGrid: () => source }]]),
  });
  const pin = pinRemoteTerrain(x, z, 6);
  vi.stubGlobal('terrainManager', undefined);
  await pin;
  const height = remoteHeight(x, z);
  setActivePinia(createPinia());
  await warmRemoteTerrain(x, z);
  expect(height).toBeGreaterThan(163);
  expect(remoteHeight(x, z)).toBe(height);
  expect(fetch).not.toHaveBeenCalled();
  const store = useTerrainStore();
  const saved = await store.loadPersistedChunk('70_39');
  if (!saved) throw Error('Site not saved');
  const deposit = {
    nodeId: 'iron_70_39_0',
    type: 'iron',
    x: 30,
    y: 30,
    z: 1,
    mined: false,
    loose: false,
    quantity: 60,
  };
  const create = vi.spyOn(store, 'generateNewChunk').mockResolvedValue({
    ...saved,
    resourceNodes: [deposit, { ...deposit, loose: true }, { ...deposit, mined: true }],
  });
  await store.getOrCreateChunk(70, 39);
  await store.getOrCreateChunk(70, 39);
  expect(create).toHaveBeenCalledOnce();
  expect(remoteHeight(x, z)).toBe(height);
  expect(remoteObstacles()).toMatchObject([{ x, z, y: height, id: 'resource_iron_70_39_0' }]);
  await store.mineResourceNode('70_39', deposit.nodeId);
  expect(remoteObstacles()).toHaveLength(0);
});

it('keeps the approved live source over an older speculative read and retries a failed save', async () => {
  const x = 11 * n + 18,
    z = 19 * n + 20;
  await warmRemoteTerrain(x, z);
  const old = remoteHeight(x, z);
  const source = new Float32Array(n * n).fill(0.28);
  vi.stubGlobal('terrainManager', {
    loadedChunks: new Map([['11_19', { getBaseGrid: () => source }]]),
  });
  const write = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementationOnce(() => {
    throw new Error('Storage full');
  });
  await expect(pinRemoteTerrain(x, z)).rejects.toThrow('Storage full');
  expect(await useTerrainStore().loadPersistedChunk('11_19')).toBeNull();
  await pinRemoteTerrain(x, z);
  write.mockRestore();
  const live = remoteHeight(x, z);
  expect(live).not.toBe(old);
  vi.stubGlobal('terrainManager', undefined);
  setActivePinia(createPinia());
  await warmRemoteTerrain(x, z);
  expect(remoteHeight(x, z)).toBe(live);
});

it('excludes future boulders and vents from scouting before first visit, then honors mining', async () => {
  const x = n + 64,
    z = 38 * n + 64;
  await warmRemoteTerrain(x, z);
  const preview = remoteObstacles();
  // Original seeded field for this chunk contains four loose pieces and three solid nodes.
  expect(preview).toMatchObject([
    { id: 'resource_iron_1_38_3', x: n + 17.764656762592494, z: 38 * n + 59.47735444456339 },
    { id: 'resource_water_1_38_0', x: n + 71.74182144505903, z: 38 * n + 84.00050725461915 },
    { id: 'resource_water_1_38_1', x: n + 54.82895180396736, z: 38 * n + 81.08463608520105 },
  ]);
  const survey = () =>
    quarryTerrainChecks([], newProduction(), {
      engineOrigin: { x: 15000, z: 6500 },
      ground: { sample: (p) => remoteHeight(p.x, p.z), obstacles: remoteObstacles() },
    });
  const checks = survey();
  for (const node of preview) expect(checks.clear(node, 2)).toBe(false);
  expect(await useTerrainStore().loadPersistedChunk('1_38')).toBeNull();
  await pinRemoteTerrain(x, z);
  setActivePinia(createPinia());
  await warmRemoteTerrain(x, z);
  expect(remoteObstacles()).toEqual(preview);
  const store = useTerrainStore();
  const visited = await store.getOrCreateChunk(1, 38);
  expect(visited.defaultVertexData.moisture).toBe(1);
  expect(visited.resourceNodes.map((node) => node.quantity)).toEqual([1, 1, 1, 59, 1, 427, 352]);
  expect(remoteObstacles()).toEqual(preview);
  await store.mineResourceNode('1_38', 'iron_1_38_3');
  expect(survey().clear(preview[0], 2)).toBe(true);
  setActivePinia(createPinia());
  await warmRemoteTerrain(x, z);
  expect(remoteObstacles()).toEqual(preview.slice(1));
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('keeps legacy water vents hidden on the polar surface even before visiting', async () => {
  await warmRemoteTerrain(7 * n + 64, n + 64);
  expect(remoteObstacles()).toHaveLength(0);
  const visited = await useTerrainStore().getOrCreateChunk(7, 1);
  expect(visited.resourceNodes.some((node) => node.type === 'water')).toBe(true);
  expect(remoteObstacles()).toHaveLength(0);
});

it('pins the deterministic offline surface and recovers it without replacing it on reconnect', async () => {
  const x = 34 * n + 23,
    z = 32 * n + 26;
  vi.mocked(fetch).mockRejectedValueOnce(new Error('offline'));
  await pinRemoteTerrain(x, z);
  const a = remoteHeight(x, z),
    b = remoteHeight(x + 20, z + 20);
  expect(a).toBeGreaterThan(0);
  expect(a).not.toBe(b);
  setActivePinia(createPinia());
  await warmRemoteTerrain(x, z);
  expect(remoteHeight(x, z)).toBe(a);
  expect(remoteHeight(x + 20, z + 20)).toBe(b);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('stitches neighboring native elevations without averaging an edge twice after edits', async () => {
  const x = 60 * n,
    z = 40 * n + 23 * step;
  const store = useTerrainStore();
  await store.updateVerticesBatch('59_40', [{ x: 127, y: 23, properties: { height: 220 } }]);
  await store.updateVerticesBatch('60_40', [{ x: 0, y: 23, properties: { height: 222 } }]);
  await warmRemoteTerrain(x, z);
  expect(remoteHeight(x, z)).toBeCloseTo(221, 8);
  await store.updateVerticesBatch('59_40', [{ x: 127, y: 23, properties: { height: 218 } }]);
  expect(remoteHeight(x, z)).toBeCloseTo(220, 8);
  expect(remoteHeight(x - 1e-8, z)).toBeCloseTo(220, 5);
});

it('bounds speculative terrain, ignores invalid addresses and evicts unused grids', async () => {
  for (const point of [NaN, Infinity, -1, Number.MAX_VALUE]) {
    expect(remoteHeight(point, 10)).toBeNull();
    await warmRemoteTerrain(point, 10, 50);
  }
  expect(fetch).not.toHaveBeenCalled();
  const z = 12 * n + 64;
  for (let i = 0; i < 65; i++) await warmRemoteTerrain(n * i + 64, z);
  expect(fetch).toHaveBeenCalledTimes(65);
  expect(Object.keys(useTerrainStore().chunks)).toHaveLength(0);
  expect(remoteHeight(64 * n + 64, z)).toBeGreaterThan(0);
  expect(remoteHeight(64, z)).toBeNull();
  await warmRemoteTerrain(64, z);
  expect(fetch).toHaveBeenCalledTimes(66);
});
