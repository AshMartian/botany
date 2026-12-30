import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { nextTick, reactive } from 'vue';
import type { TerrainChunkData } from '@/stores/terrainStore';
const fixture = vi.hoisted(() => ({
  terrain: null as any,
  inventory: null as any,
  actions: new Set<(context: any) => void>(),
}));
vi.mock('@/stores/terrainStore', () => ({ useTerrainStore: () => fixture.terrain }));
vi.mock('@/stores/inventoryStore', () => ({ useInventoryStore: () => fixture.inventory }));
import { LiveMapBrowserSource } from '@/models/navigation/LiveMapBrowserSource';
import WorldManager from '@/models/terrain/WorldManager';
const sources: LiveMapBrowserSource[] = [];
const manager = window.terrainManager;
function chunk(): TerrainChunkData {
  return {
    chunkId: '0_0',
    width: 128,
    height: 128,
    defaultVertexData: {} as any,
    vertexData: [{ x: 7, y: 9, height: 123 }],
    splatOverrides: [{ idx: 12, r: 200, g: 19 }],
    resourceNodes: [],
    updatedAt: 'same-ms',
  };
}
function source(maxSnapshotBytes?: number) {
  const result = new LiveMapBrowserSource({ maxSnapshotBytes });
  sources.push(result);
  const changes: any[] = [];
  result.subscribe((chart, rect) => changes.push({ chart, rect }));
  return { result, changes };
}
function action(name: string, key: string, mutate: () => void) {
  const callbacks: (() => void)[] = [];
  for (const hook of fixture.actions)
    hook({ name, args: [key], after: (callback: () => void) => callbacks.push(callback) });
  mutate();
  callbacks.forEach((callback) => callback());
}
beforeEach(() => {
  fixture.actions.clear();
  fixture.terrain = reactive({
    chunks: {} as Record<string, TerrainChunkData>,
    lastUpdated: 'same-ms',
    $onAction: (hook: (context: any) => void) => {
      fixture.actions.add(hook);
      return () => fixture.actions.delete(hook);
    },
  });
  fixture.inventory = reactive({ polarSpent: {} });
  window.terrainManager = undefined;
});
afterEach(() => {
  sources.splice(0).forEach((s) => s.dispose());
  window.terrainManager = manager;
  vi.restoreAllMocks();
});

it('does not invalidate height/paint maps for resource-only metadata or timestamp churn', async () => {
  fixture.terrain.chunks['0_0'] = chunk();
  const { result, changes } = source();
  const before = JSON.stringify(fixture.terrain.chunks['0_0'].vertexData);
  for (let i = 0; i < 5; i++) {
    fixture.terrain.chunks['0_0'].resourceNodes = [{ quantity: i, mined: !!i }];
    fixture.terrain.chunks['0_0'].updatedAt = `metadata-${i}`;
    fixture.terrain.lastUpdated = `metadata-${i}`;
    await nextTick();
    result.sync();
  }
  expect(changes).toEqual([]);
  expect(JSON.stringify(fixture.terrain.chunks['0_0'].vertexData)).toBe(before);
});
it('does not turn newly generated resource-only records into global visual invalidations', () => {
  const { result, changes } = source();
  const empty = chunk();
  empty.vertexData = [];
  empty.splatOverrides = [];
  Object.defineProperty(empty, 'resourceNodes', {
    get() {
      throw Error('Map inspected resource authority');
    },
  });
  fixture.terrain.chunks['1_0'] = empty;
  result.sync();
  expect(changes).toEqual([]);
  expect(result.invalidationDiagnostics().snapshotBytes).toBe(0);
});
it.each(['height', 'paint', 'base-replace', 'base-in-place'] as const)(
  'notifies a real %s edit with the exact same timestamp and no authority mutation',
  (kind) => {
    const row = chunk();
    row.baseGrid = new Float32Array(128 ** 2).fill(0.2);
    fixture.terrain.chunks['0_0'] = row;
    const { changes } = source();
    action(kind === 'paint' ? 'updateSplatBatch' : 'updateVerticesBatch', '0_0', () => {
      const current = fixture.terrain.chunks['0_0'];
      if (kind === 'height') current.vertexData[0].height = 123.000000000001;
      else if (kind === 'paint') current.splatOverrides[0].g++;
      else if (kind === 'base-replace') current.baseGrid = new Float32Array(128 ** 2).fill(0.3);
      else current.baseGrid[100] = 0.4;
    });
    expect(changes).toEqual([{ chart: 'raster', rect: { x: 0, z: 0, width: 128, height: 128 } }]);
    expect(fixture.terrain.chunks['0_0'].updatedAt).toBe('same-ms');
    expect(row.baseGrid?.length).toBe(128 ** 2);
  }
);
it('ignores an action that changes soil-only properties or repeats the same visual value', () => {
  fixture.terrain.chunks['0_0'] = chunk();
  const { changes } = source();
  action('updateVertexData', '0_0', () => {
    fixture.terrain.chunks['0_0'].vertexData[0].moisture = 0.75;
  });
  action('updateVerticesBatch', '0_0', () => {
    fixture.terrain.chunks['0_0'].vertexData[0].height = 123;
  });
  expect(changes).toEqual([]);
});
it('compares replacement records exactly instead of relying on object identity or timestamp', () => {
  fixture.terrain.chunks['0_0'] = chunk();
  const { result, changes } = source();
  fixture.terrain.chunks['0_0'] = chunk();
  result.sync();
  expect(changes).toEqual([]);
  const edited = chunk();
  edited.vertexData[0].height = 124;
  fixture.terrain.chunks['0_0'] = edited;
  result.sync();
  expect(changes).toHaveLength(1);
});
it('notifies cleared visual records, ignores known empty clears, and conservatively notifies unseen durable clears', () => {
  fixture.terrain.chunks['0_0'] = chunk();
  const empty = chunk();
  empty.vertexData = [];
  empty.splatOverrides = [];
  fixture.terrain.chunks['1_0'] = empty;
  const { changes } = source();
  action('clearChunkData', '0_0', () => {
    delete fixture.terrain.chunks['0_0'];
  });
  action('clearChunkData', '1_0', () => {
    delete fixture.terrain.chunks['1_0'];
  });
  action('clearChunkData', '2_0', () => {
    /* An IDB-only record need not be in the live store. */
  });
  expect(changes.map((c) => c.rect.x)).toEqual([0, 256]);
});
it('publishes loaded mesh/revision transitions before synchronous subscriber reentry', () => {
  let mesh = { metadata: { terrainNormalRevision: 1 } };
  const loadedChunks = new Map([['0_0', { getMesh: () => mesh }]]);
  window.terrainManager = { loadedChunks } as any;
  const { result, changes } = source();
  result.subscribe(() => result.sync());
  mesh.metadata.terrainNormalRevision++;
  result.sync();
  expect(changes).toHaveLength(1);
  mesh = { metadata: { terrainNormalRevision: 2 } };
  result.sync();
  expect(changes).toHaveLength(2);
  loadedChunks.clear();
  result.sync();
  expect(changes).toHaveLength(3);
});
it('invalidates top-face removal/restoration without requiring a position or normal revision change', () => {
  const mesh: any = { metadata: { terrainNormalRevision: 1, volumeFaceMap: new Int32Array([0, 1]), volumeSourceIndices: [0, 1, 3, 0, 3, 2] } };
  window.terrainManager = { loadedChunks: new Map([['0_0', { getMesh: () => mesh }]]) } as any;
  const { result, changes } = source(); result.subscribe(() => result.sync());
  mesh.metadata.volumeFaceMap = new Int32Array([0, -1]); result.sync();
  expect(changes).toHaveLength(1);
  mesh.metadata.volumeSourceIndices = [...mesh.metadata.volumeSourceIndices]; result.sync();
  expect(changes).toHaveLength(2);
  delete mesh.metadata.volumeFaceMap; delete mesh.metadata.volumeSourceIndices; result.sync();
  expect(changes).toHaveLength(3);
  expect(mesh.metadata.terrainNormalRevision).toBe(1);
});
it('prioritizes a loaded record under a small budget without repeated unretained-grid churn', () => {
  fixture.terrain.chunks['0_0'] = chunk();
  fixture.terrain.chunks['1_0'] = chunk();
  const mesh = { metadata: { terrainNormalRevision: 1 } };
  window.terrainManager = { loadedChunks: new Map([['1_0', { getMesh: () => mesh }]]) } as any;
  const { result, changes } = source(200);
  expect(result.invalidationDiagnostics()).toMatchObject({
    snapshotEntries: 1,
    maxSnapshotBytes: 200,
  });
  expect(result.invalidationDiagnostics().snapshotBytes).toBeLessThanOrEqual(200);
  for (let i = 0; i < 25; i++) result.sync();
  expect(changes).toEqual([]);
  fixture.terrain.chunks['1_0'].updatedAt = 'metadata';
  result.sync();
  expect(changes).toEqual([]);
  action('updateVerticesBatch', '0_0', () => {
    fixture.terrain.chunks['0_0'].vertexData[0].height = 999;
  });
  expect(changes).toHaveLength(1);
  expect(result.invalidationDiagnostics().snapshotBytes).toBeLessThanOrEqual(200);
});
it('accounts base-grid residency exactly, refuses over-budget copies, and releases snapshots on dispose', () => {
  const row = chunk(),
    baseGrid = new Float32Array(128 ** 2).fill(0.2);
  row.baseGrid = baseGrid;
  fixture.terrain.chunks['0_0'] = row;
  const { result } = source();
  expect(result.invalidationDiagnostics().snapshotBytes).toBe(
    128 + '0_0'.length * 2 + 48 + baseGrid.byteLength
  );
  const slice = vi.spyOn(baseGrid, 'slice'),
    tiny = source(1);
  expect(slice).not.toHaveBeenCalled();
  expect(tiny.result.invalidationDiagnostics()).toMatchObject({
    snapshotBytes: 0,
    snapshotFallbacks: 1,
  });
  action('updateVerticesBatch', '0_0', () => {
    fixture.terrain.chunks['0_0'].baseGrid[5] = 0.7;
  });
  expect(tiny.changes).toHaveLength(1);
  result.dispose();
  expect(result.invalidationDiagnostics().snapshotBytes).toBe(0);
});


it('invalidates a replacement scene cavity with the exact same top-face map and source indices', () => {
  vi.spyOn(WorldManager, 'getGlobalPlayerPosition').mockReturnValue({ x: 384, z: 3840 } as any);
  const faces = new Int32Array([0, -1]), indices = [0, 1, 3, 0, 3, 2];
  const scene: any = { meshes: [] };
  const mesh: any = { metadata: { terrainNormalRevision: 1, volumeFaceMap: faces, volumeSourceIndices: indices }, getScene: () => scene };
  const cavity: any = { uniqueId: 11, position: { x: 16, y: 6, z: 24 }, metadata: { volumetricTerrain: true, volumeWidth: 8, volumeDepth: 8 }, isDisposed: () => false };
  const farCavity: any = { ...cavity, uniqueId: 50, position: { x: 800, y: 6, z: 24 } };
  scene.meshes.push(mesh, cavity, farCavity);
  window.terrainManager = { loadedChunks: new Map([['3_30', { getMesh: () => mesh }]]) } as any;
  const { result, changes } = source();
  result.subscribe(() => result.sync());
  result.sync();
  expect(changes).toEqual([]);
  // CSG replacement can retain every grid/top-mask identity while changing its
  // lower terrain geometry. The cavity identity is therefore a visual revision.
  scene.meshes[1] = { ...cavity, uniqueId: 12 };
  result.sync();
  expect(changes).toEqual([{ chart: 'raster', rect: { x: 384, z: 3840, width: 128, height: 128 } }]);
  result.sync();
  expect(changes).toHaveLength(1);
  scene.meshes[2] = { ...farCavity, uniqueId: 51 };
  result.sync();
  expect(changes).toHaveLength(1);
  scene.meshes[1] = { ...cavity, uniqueId: 12, isDisposed: () => true };
  result.sync();
  expect(changes).toHaveLength(2);
  expect(mesh.metadata.volumeFaceMap).toBe(faces);
  expect(mesh.metadata.volumeSourceIndices).toBe(indices);
  expect(faces).toEqual(new Int32Array([0, -1]));
  expect(indices).toEqual([0, 1, 3, 0, 3, 2]);
  expect(mesh.metadata.terrainNormalRevision).toBe(1);
  expect(cavity.position).toEqual({ x: 16, y: 6, z: 24 });
});
