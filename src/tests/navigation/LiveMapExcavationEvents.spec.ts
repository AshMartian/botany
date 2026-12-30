import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { Observable } from '@babylonjs/core/Misc/observable';
const fixture = vi.hoisted(() => ({ terrain: null as any, inventory: null as any }));
vi.mock('@/stores/terrainStore', () => ({ useTerrainStore: () => fixture.terrain }));
vi.mock('@/stores/inventoryStore', () => ({ useInventoryStore: () => fixture.inventory }));
import { LiveMapBrowserSource } from '@/models/navigation/LiveMapBrowserSource';
import WorldManager from '@/models/terrain/WorldManager';
const originalManager = window.terrainManager;
const sources: LiveMapBrowserSource[] = [];
beforeEach(() => {
  fixture.terrain = reactive({
    chunks: {},
    lastUpdated: 'unchanged',
    $onAction: () => () => undefined,
  });
  fixture.inventory = reactive({ polarSpent: {} });
  vi.spyOn(WorldManager, 'getGlobalPlayerPosition').mockReturnValue({ x: 0, z: 0 } as any);
});
afterEach(() => {
  sources.splice(0).forEach((source) => source.dispose());
  window.terrainManager = originalManager;
  vi.restoreAllMocks();
});
function setup(masked = true, registered = false) {
  const metadata: any = { terrainNormalRevision: 1 };
  if (masked) metadata.volumeFaceMap = new Int32Array([0, -1]);
  const scene: any = {
    metadata: registered ? { excavationSurfaces: [] } : {},
    meshes: [],
    onNewMeshAddedObservable: new Observable<any>(),
    onMeshRemovedObservable: new Observable<any>(),
    onAfterRenderObservable: new Observable<any>(),
  };
  const base: any = { metadata, getScene: () => scene };
  scene.meshes.push(base);
  window.terrainManager = { loadedChunks: new Map([['0_0', { getMesh: () => base }]]) } as any;
  const source = new LiveMapBrowserSource();
  sources.push(source);
  const changes: any[] = [];
  source.subscribe((chart, rect) => changes.push({ chart, rect }));
  return { source, scene, base, changes };
}
function addCavity(scene: any, id: number) {
  const mesh: any = {
    name: `volumetric-terrain:${id}`,
    uniqueId: id,
    position: { x: 16, y: 4, z: 24 },
    isDisposed: () => false,
  };
  scene.meshes.push(mesh);
  scene.onNewMeshAddedObservable.notifyObservers(mesh);
  // Exactly like Mesh construction followed by the service's metadata setup.
  mesh.metadata = { volumetricTerrain: true, volumeWidth: 8, volumeDepth: 8 };
  if (scene.metadata.excavationSurfaces) scene.metadata.excavationSurfaces.push(mesh);
  return mesh;
}
async function flush() {
  await Promise.resolve();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
}

it('observes the first cut on a stationary map despite metadata being assigned after the add event', async () => {
  const { source, scene, base, changes } = setup(false);
  const sync = vi.spyOn(source, 'sync');
  addCavity(scene, 11);
  base.metadata.volumeFaceMap = new Int32Array([0, -1]);
  expect(changes).toEqual([]);
  await flush();
  expect(sync).toHaveBeenCalledOnce();
  expect(changes).toEqual([{ chart: 'raster', rect: { x: 0, z: 0, width: 128, height: 128 } }]);
  expect(fixture.terrain.lastUpdated).toBe('unchanged');
});

it('coalesces replacement add/remove events and invalidates a later cut with unchanged grid metadata', async () => {
  const { source, scene, base, changes } = setup();
  const old = addCavity(scene, 11);
  await flush();
  changes.length = 0;
  const faces = base.metadata.volumeFaceMap;
  const sync = vi.spyOn(source, 'sync');
  addCavity(scene, 12);
  scene.meshes.splice(scene.meshes.indexOf(old), 1);
  scene.onMeshRemovedObservable.notifyObservers(old);
  await flush();
  expect(sync).toHaveBeenCalledOnce();
  expect(changes).toEqual([{ chart: 'raster', rect: { x: 0, z: 0, width: 128, height: 128 } }]);
  expect(base.metadata.volumeFaceMap).toBe(faces);
  source.sync();
  expect(changes).toHaveLength(1);
});

it('does not repeatedly filter scene meshes or queue sync for unrelated mesh creation', async () => {
  const { source, scene, changes } = setup();
  const cavity = addCavity(scene, 11);
  await flush();
  changes.length = 0;
  const readMetadata = vi.fn(() => ({ volumetricTerrain: true, volumeWidth: 8, volumeDepth: 8 }));
  Object.defineProperty(cavity, 'metadata', { get: readMetadata });
  for (let i = 0; i < 8; i++) source.sync();
  // Candidate filtering reads metadata once; stamp generation reads width/depth.
  // A cached list therefore requires exactly the two extent reads per sync.
  expect(readMetadata).toHaveBeenCalledTimes(16);
  const sync = vi.spyOn(source, 'sync');
  const unrelated = { name: 'cargo-piece', metadata: {} };
  scene.meshes.push(unrelated);
  scene.onNewMeshAddedObservable.notifyObservers(unrelated);
  await flush();
  expect(sync).not.toHaveBeenCalled();
  expect(changes).toEqual([]);
});

it('uses the terrain service registry without reading the complete scene mesh list', async () => {
  const { source, scene, changes } = setup(true, true);
  addCavity(scene, 11);
  Object.defineProperty(scene, 'meshes', {
    get: () => {
      throw Error('Full scene scan');
    },
  });
  await flush();
  expect(changes).toHaveLength(1);
  source.sync();
  expect(changes).toHaveLength(1);
});

it('detaches lifecycle observers and suppresses an already queued sync on disposal', async () => {
  const { source, scene, changes } = setup();
  const sync = vi.spyOn(source, 'sync');
  addCavity(scene, 11);
  source.dispose();
  await flush();
  expect(scene.onNewMeshAddedObservable.observers).toHaveLength(0);
  expect(scene.onMeshRemovedObservable.observers).toHaveLength(0);
  expect(scene.onAfterRenderObservable.observers).toHaveLength(0);
  expect(sync).not.toHaveBeenCalled();
  expect(changes).toEqual([]);
});

it('rebinds observers when the active scene changes and leaves the old scene untouched', async () => {
  const { source, scene } = setup();
  const nextScene: any = {
    metadata: {},
    meshes: [],
    onNewMeshAddedObservable: new Observable<any>(),
    onMeshRemovedObservable: new Observable<any>(),
    onAfterRenderObservable: new Observable<any>(),
  };
  const nextBase = {
    metadata: { volumeFaceMap: new Int32Array([0, -1]) },
    getScene: () => nextScene,
  };
  nextScene.meshes.push(nextBase);
  window.terrainManager = { loadedChunks: new Map([['0_0', { getMesh: () => nextBase }]]) } as any;
  source.sync();
  await flush();
  expect(scene.onNewMeshAddedObservable.observers).toHaveLength(0);
  expect(scene.onMeshRemovedObservable.observers).toHaveLength(0);
  expect(scene.onAfterRenderObservable.observers).toHaveLength(0);
  expect(nextScene.onNewMeshAddedObservable.observers).toHaveLength(1);
  expect(nextScene.onMeshRemovedObservable.observers).toHaveLength(1);
  expect(nextScene.onAfterRenderObservable.observers).toHaveLength(1);
  const sync = vi.spyOn(source, 'sync');
  addCavity(scene, 12);
  await flush();
  expect(sync).not.toHaveBeenCalled();
});

it.each(['faces', 'indices'] as const)(
  'refreshes deferred shader-ready %s ownership on an unmoving map without another mesh event',
  async (pointer) => {
    const { source, scene, base, changes } = setup(false);
    const cavity = addCavity(scene, 11);
    await flush();
    expect(changes).toEqual([]);
    const sync = vi.spyOn(source, 'sync');
    const readCavityMetadata = vi.fn(() => ({
      volumetricTerrain: true,
      volumeWidth: 8,
      volumeDepth: 8,
    }));
    Object.defineProperty(cavity, 'metadata', { get: readCavityMetadata });
    // Warming completed after the add-event microtask. The same replacement mesh
    // now takes native top ownership; no scene mesh was added or removed.
    if (pointer === 'faces') base.metadata.volumeFaceMap = new Int32Array([0, -1]);
    else base.metadata.volumeSourceIndices = [0, 1, 3, 0, 3, 2];
    scene.onAfterRenderObservable.notifyObservers(scene);
    scene.onAfterRenderObservable.notifyObservers(scene);
    expect(sync).not.toHaveBeenCalled();
    await flush();
    expect(sync).toHaveBeenCalledOnce();
    expect(changes).toEqual([{ chart: 'raster', rect: { x: 0, z: 0, width: 128, height: 128 } }]);
    expect(cavity.uniqueId).toBe(11);
    const reads = readCavityMetadata.mock.calls.length;
    for (let i = 0; i < 8; i++) scene.onAfterRenderObservable.notifyObservers(scene);
    await flush();
    expect(sync).toHaveBeenCalledOnce();
    expect(readCavityMetadata).toHaveBeenCalledTimes(reads);
    expect(fixture.terrain.lastUpdated).toBe('unchanged');
  }
);
