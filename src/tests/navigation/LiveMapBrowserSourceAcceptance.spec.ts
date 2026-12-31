import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { reactive, nextTick } from 'vue';
import type { TerrainChunkData } from '@/stores/terrainStore';

const fixture = vi.hoisted(() => ({ terrain: null as any, inventory: null as any, records: new Map<string, any>(),
  reads: [] as string[], modes: [] as string[], closed: 0 }));
vi.mock('@/stores/inventoryStore', () => ({ useInventoryStore: () => fixture.inventory }));
vi.mock('@/stores/terrainStore', () => ({ useTerrainStore: () => fixture.terrain }));
vi.mock('idb', () => ({ openDB: async () => ({
  objectStoreNames: { contains: (name: string) => name === 'terrain-chunks' },
  transaction: (_name: string, mode: string) => {
    fixture.modes.push(mode);
    if (mode !== 'readonly') throw new Error('Map source attempted an authority write');
    const keys = [...fixture.records.keys()].sort();
    const cursor = (index: number): any => index >= keys.length ? null : ({ key: keys[index], continue: async () => cursor(index + 1) });
    return { store: {
      openKeyCursor: async () => cursor(0),
      get: async (key: string) => { fixture.reads.push(key); return fixture.records.get(key); },
      put: () => { throw new Error('Map source attempted a write'); },
    } };
  },
  close: () => { fixture.closed++; },
}) }));
import { LiveMapBrowserSource } from '@/models/navigation/LiveMapBrowserSource';
import { getMapRuntimeFrame } from '@/models/navigation/MapRuntimeFrame';
import WorldManager from '@/models/terrain/WorldManager';

const sources: LiveMapBrowserSource[] = [];
const originalManager = window.terrainManager;
function create() { const source = new LiveMapBrowserSource(); sources.push(source); return source; }
function record(key: string, height = 123): TerrainChunkData {
  return { chunkId: key, width: 128, height: 128, vertexData: [{ x: 7, y: 9, height }],
    splatOverrides: [{ idx: 12, r: 220, g: 19 }], resourceNodes: [], defaultVertexData: {} as any, updatedAt: 'fixture-1' };
}
beforeEach(() => {
  fixture.records.clear(); fixture.reads = []; fixture.modes = []; fixture.closed = 0;
  fixture.inventory = reactive({ polarRevision: 0, polarSpent: {} as Record<string, number> });
  fixture.terrain = reactive({ chunks: {}, lastUpdated: 'fixture-1', $onAction: vi.fn(() => vi.fn()) });
  window.terrainManager = undefined;
});
afterEach(() => { for (const source of sources.splice(0)) source.dispose(); window.terrainManager = originalManager; });
const query = { chart: 'raster' as const, bounds: { x: 384, z: 3840, width: 128, height: 128 }, geographic: false, maxBytes: 4096 };

it('filters persisted spatial keys before deserializing unrelated save records and uses readonly transactions', async () => {
  fixture.records.set('3_30', record('3_30'));
  fixture.records.set('99_10', { get width() { throw new Error('Far record was materialized'); } });
  fixture.records.set('cap-aeqd-v1:north:0_0', { get width() { throw new Error('Wrong chart was materialized'); } });
  const source = create(), patches = await source.edits(new AbortController().signal, query);
  expect(fixture.reads).toEqual(['3_30']);
  expect(fixture.modes).toEqual(['readonly']); expect(fixture.closed).toBe(1);
  expect(patches).toEqual([{ chart: 'raster', x: 3, z: 30, resolution: 128,
    vertices: [{ x: 7, z: 9, height: 123 }], splats: [{ idx: 12, r: 220, g: 19 }] }]);
});

it('uses newer in-memory records without rewriting their persisted predecessor or materializing a duplicate', async () => {
  fixture.records.set('3_30', record('3_30', 100));
  fixture.terrain.chunks['3_30'] = record('3_30', 150);
  const before = JSON.stringify({ memory: fixture.terrain.chunks, persisted: [...fixture.records] });
  const patches = await create().edits(new AbortController().signal, query);
  expect(patches).toHaveLength(1); expect(patches[0].vertices[0].height).toBe(150);
  expect(fixture.reads).toEqual([]);
  expect(JSON.stringify({ memory: fixture.terrain.chunks, persisted: [...fixture.records] })).toBe(before);
});

it('keeps native cap records separate from old raster and opposite-cap keys at identical grid addresses', async () => {
  for (const key of ['0_0', 'cap-aeqd-v1:north:0_0', 'cap-aeqd-v1:south:0_0']) fixture.records.set(key, record(key));
  const patches = await create().edits(new AbortController().signal, {
    chart: 'north', bounds: { x: 0, z: 0, width: 128, height: 128 }, geographic: false, maxBytes: 4096,
  });
  expect(fixture.reads).toEqual(['cap-aeqd-v1:north:0_0']);
  expect(patches).toHaveLength(1); expect(patches[0].chart).toBe('north');
  expect(fixture.records.size).toBe(3);
});

it('rejects an oversized selected edit record before copying its vertex objects and closes the readonly database', async () => {
  const chunk = record('3_30');
  chunk.vertexData = new Proxy(Array.from({ length: 10 }, (_, x) => ({ x, y: 0, height: 100 })), {
    get(target, property, receiver) {
      if (property === 'filter' || property === 'map' || property === Symbol.iterator)
        throw new Error('Vertex objects copied before budget validation');
      return Reflect.get(target, property, receiver);
    },
  });
  fixture.records.set('3_30', chunk);
  await expect(create().edits(new AbortController().signal, { ...query, maxBytes: 200 })).rejects.toThrow(/edit.*budget/i);
  expect(fixture.modes).toEqual(['readonly']); expect(fixture.closed).toBe(1);
  expect(fixture.records.get('3_30')).toBe(chunk);
});

it('returns a detached presentation snapshot of the live grid without allowing callers to mutate authority geometry', async () => {
  const authority = new Float32Array(128 * 128 * 3).fill(42);
  window.terrainManager = { loadedChunks: new Map([['3_30', {
    getMutablePositions: () => authority, getResolution: () => 128, isFullyReady: () => true,
    getMesh: () => ({ metadata: { terrainNormalRevision: 1 } }),
  }]]) } as any;
  const snapshot = await create().native(getMapRuntimeFrame().chart, 3, 30, new AbortController().signal);
  expect(snapshot?.source).toBe('live'); expect(snapshot?.positions).not.toBe(authority);
  snapshot!.positions![1] = -999;
  expect(authority[1]).toBe(42); expect(authority.byteLength).toBe(128 * 128 * 3 * 4);
  expect(fixture.modes).toEqual([]);
});
it('copies removed-top coverage alongside the live grid without changing or detaching authority metadata', async () => {
  const positions = new Float32Array([0, 10, 0, 128, 10, 0, 0, 10, 128, 128, 10, 128]);
  const faces = new Int32Array([0, -1]), indices = [0, 1, 3, 0, 3, 2];
  const mesh = { metadata: { volumeFaceMap: faces, volumeSourceIndices: indices }, getTotalIndices: () => 3 };
  window.terrainManager = { loadedChunks: new Map([['0_0', { getMutablePositions: () => positions, getResolution: () => 2, isFullyReady: () => true, getMesh: () => mesh }]]) } as any;
  const tile = await create().native('raster', 0, 0, new AbortController().signal);
  expect(tile?.surfaceMask).toEqual(new Uint8Array([1]));
  if (!tile?.surfaceMask || !tile.positions) throw Error('Expected detached native coverage');
  tile.surfaceMask[0] = 0; tile.positions[1] = 999;
  expect(faces).toEqual(new Int32Array([0, -1])); expect(indices).toEqual([0, 1, 3, 0, 3, 2]); expect(positions[1]).toBe(10);
});


it.each([0, 575])('invalidates the full canonical pole stock row%s in geographic and native cap views without changing stocks', async (row) => {
  const source = create(), changes: any[] = []; source.subscribe((chart, rect) => changes.push({ chart, rect }));
  const key = `polar-v1:water_ice:0:${row}`; fixture.inventory.polarSpent[key] = 17;
  fixture.inventory.polarChanges = [key]; fixture.inventory.polarRevision++;
  await nextTick();
  expect(changes).toContainEqual({ chart: 'raster', rect: { x: 0, z: row * 16, width: 18432, height: 16 } });
  expect(changes).toContainEqual({ chart: row === 0 ? 'north' : 'south', rect: { x: -16, z: -16, width: 32, height: 32 } });
  expect(fixture.inventory.polarSpent).toEqual({ [key]: 17 });
  source.dispose(); const count = changes.length; fixture.inventory.polarSpent[key] = 18; fixture.inventory.polarRevision++; await nextTick(); expect(changes).toHaveLength(count);
});

it('bounds a copied finite-stock snapshot without allowing caller mutation or silent ledger truncation', () => {
  fixture.inventory.polarSpent['polar-v1:water_ice:0:0'] = 17;
  const source = create(), copied = source.polarSpent(4096);
  expect(copied).toEqual({ 'polar-v1:water_ice:0:0': 17 });
  expect(copied).not.toBe(fixture.inventory.polarSpent);
  expect(() => source.polarSpent(1)).toThrow(/budget/i);
  expect(fixture.inventory.polarSpent).toEqual({ 'polar-v1:water_ice:0:0': 17 });
});


it('copies scene excavation triangles into native tile coordinates including mesh Y without mutating authority', async () => {
  const origin = vi.spyOn(WorldManager, 'getTerrainOrigin').mockReturnValue({ x: 384, z: 3840 } as any);
  const positions = new Float32Array([0, 10, 0, 128, 10, 0, 0, 10, 128, 128, 10, 128]);
  const cavityPositions = new Float32Array([0, -4, 0, 8, -2, 0, 0, -1, 6]);
  const cavityIndices = new Uint16Array([2, 0, 1]);
  const faces = new Int32Array([0, -1]), sourceIndices = [0, 1, 3, 0, 3, 2];
  const scene: any = { meshes: [] };
  const cavity: any = {
    uniqueId: 17, position: { x: 12, y: 7, z: 18 },
    metadata: { volumetricTerrain: true, volumeWidth: 8, volumeDepth: 6 },
    isDisposed: () => false, getVerticesData: () => cavityPositions, getIndices: () => cavityIndices,
  };
  const mesh: any = {
    metadata: { volumeFaceMap: faces, volumeSourceIndices: sourceIndices },
    getTotalIndices: () => 3, getScene: () => scene,
  };
  // Off-tile, disposed and ordinary meshes must never have their geometry read.
  const unreadable = () => { throw Error('Unrelated scene geometry was read'); };
  scene.meshes.push(mesh, cavity,
    { ...cavity, uniqueId: 18, position: { x: 900, y: 0, z: 18 }, getVerticesData: unreadable },
    { ...cavity, uniqueId: 19, isDisposed: () => true, getVerticesData: unreadable },
    { ...cavity, uniqueId: 20, metadata: {}, getVerticesData: unreadable });
  window.terrainManager = { loadedChunks: new Map([['3_30', {
    getMutablePositions: () => positions, getResolution: () => 2, isFullyReady: () => true, getMesh: () => mesh,
  }]]) } as any;
  const before = { positions: [...positions], cavity: [...cavityPositions], indices: [...cavityIndices], metadata: JSON.stringify(mesh.metadata), cavityMetadata: JSON.stringify(cavity.metadata) };
  try {
    const tile = await create().native('raster', 3, 30, new AbortController().signal);
    expect(tile?.source).toBe('live');
    expect(tile?.surfaceMask).toEqual(new Uint8Array([1]));
    expect(tile?.excavationTriangles).toEqual(new Float32Array([12, 6, 24, 12, 3, 18, 20, 5, 18]));
    if (!tile?.excavationTriangles || !tile.positions || !tile.surfaceMask) throw Error('Expected detached cavity, grid and coverage');
    tile.excavationTriangles.fill(-999); tile.positions.fill(-999); tile.surfaceMask.fill(0);
    expect([...positions]).toEqual(before.positions);
    expect([...cavityPositions]).toEqual(before.cavity);
    expect([...cavityIndices]).toEqual(before.indices);
    expect(JSON.stringify(mesh.metadata)).toBe(before.metadata);
    expect(JSON.stringify(cavity.metadata)).toBe(before.cavityMetadata);
    expect(fixture.modes).toEqual([]);
  } finally { origin.mockRestore(); }
});

it('keeps a detached excavation surface when CSG no longer exposes a mutable height grid', async () => {
  const origin = vi.spyOn(WorldManager, 'getTerrainOrigin').mockReturnValue({ x: 0, z: 0 } as any);
  const positions = new Float32Array([0, -3, 0, 4, -3, 0, 0, -3, 4]);
  const scene: any = { meshes: [] };
  const mesh: any = { metadata: { volumeFaceMap: new Int32Array([-1, -1]), volumeSourceIndices: [0, 1, 3, 0, 3, 2] }, getScene: () => scene };
  const cavity: any = { uniqueId: 25, position: { x: 2, y: 10, z: 5 }, metadata: { volumetricTerrain: true, volumeWidth: 4, volumeDepth: 4 }, isDisposed: () => false, getVerticesData: () => positions, getIndices: () => [0, 1, 2] };
  scene.meshes.push(mesh, cavity);
  window.terrainManager = { loadedChunks: new Map([['0_0', { getMutablePositions: () => undefined, getResolution: () => 2, isFullyReady: () => true, getMesh: () => mesh }]]) } as any;
  try {
    const tile = await create().native('raster', 0, 0, new AbortController().signal);
    expect(tile?.positions).toBeUndefined();
    expect(tile?.surfaceMask).toEqual(new Uint8Array([0]));
    expect(tile?.excavationTriangles).toEqual(new Float32Array([2, 7, 5, 6, 7, 5, 2, 7, 9]));
    tile!.excavationTriangles![1] = 999;
    expect([...positions]).toEqual([0, -3, 0, 4, -3, 0, 0, -3, 4]);
    expect(mesh.metadata.volumeFaceMap).toEqual(new Int32Array([-1, -1]));
    expect(fixture.modes).toEqual([]);
  } finally { origin.mockRestore(); }
});


it.each(['north', 'south'] as const)(
  'copies %s cave geometry in the native chart rather than treating longitude and latitude as metres',
  async (chart) => {
    const nativeOrigin = vi.spyOn(WorldManager, 'getTerrainOrigin').mockReturnValue({ x: 0, z: 0 });
    const activeChart = vi.spyOn(WorldManager, 'terrainChart', 'get').mockReturnValue(chart);
    const geographicOrigin = vi
      .spyOn(WorldManager, 'getGlobalPlayerPosition')
      .mockImplementation(() => {
        throw Error('Geographic coordinates cannot offset native cave geometry');
      });
    const positions = new Float32Array([0, -3, 0, 4, -3, 0, 0, -3, 4]);
    const cavity: any = {
      uniqueId: 30,
      position: { x: 2, y: 10, z: 5 },
      metadata: { volumetricTerrain: true, volumeWidth: 4, volumeDepth: 4 },
      isDisposed: () => false,
      getVerticesData: () => positions,
      getIndices: () => [0, 1, 2],
    };
    const scene: any = { metadata: { excavationSurfaces: [cavity] } };
    const mesh: any = {
      metadata: {
        volumeFaceMap: new Int32Array([-1, -1]),
        volumeSourceIndices: [0, 1, 3, 0, 3, 2],
      },
      getScene: () => scene,
    };
    window.terrainManager = {
      loadedChunks: new Map([
        [
          '0_0',
          {
            getMutablePositions: () => undefined,
            getResolution: () => 2,
            isFullyReady: () => true,
            getMesh: () => mesh,
          },
        ],
      ]),
    } as any;
    try {
      const tile = await create().native(chart, 0, 0, new AbortController().signal);
      expect(tile?.chart).toBe(chart);
      expect(tile?.excavationTriangles).toEqual(new Float32Array([2, 7, 5, 6, 7, 5, 2, 7, 9]));
      tile!.excavationTriangles!.fill(999);
      expect([...positions]).toEqual([0, -3, 0, 4, -3, 0, 0, -3, 4]);
      expect(fixture.modes).toEqual([]);
    } finally {
      nativeOrigin.mockRestore();
      activeChart.mockRestore();
      geographicOrigin.mockRestore();
    }
  }
);
