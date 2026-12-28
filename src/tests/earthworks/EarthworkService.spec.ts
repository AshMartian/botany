import 'fake-indexeddb/auto';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, Mesh, Vector3, VertexBuffer } from '@babylonjs/core';
import { openDB } from 'idb';
import { EarthworkService, getEarthworkService } from '@/services/EarthworkService';
import { computed } from 'vue';
import * as terrainPublication from '@/services/EarthworkTerrain';
import * as persistence from '@/services/EarthworkPersistence';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useTerrainStore, type TerrainChunkData } from '@/stores/terrainStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { newProduction, productionItem } from '@/models/machines/Production';
import { EARTHWORK_LEDGER_KEY } from '@/models/machines/EarthworkLedger';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import WorldManager from '@/models/terrain/WorldManager';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
let engine: NullEngine,
  scene: Scene,
  mesh: Mesh,
  positions: Float32Array,
  service: EarthworkService;
const id = 'earthwork-service-test';
const request = () => ({
  points: [
    { x: 28, z: 28 },
    { x: 36, z: 28 },
    { x: 36, z: 36 },
    { x: 28, z: 36 },
  ],
  mode: 'lower' as const,
  delta: 0.25,
  player: { x: 32, z: 32 },
  useStorage: false,
});
const qty = () =>
  useInventoryStore()
    .items.filter((i) => i.id === 'regolith')
    .reduce((n, i) => n + i.quantity, 0);
async function database(name: string, store: string) {
  return openDB(name, name === 'game-inventory' ? 3 : 1, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
      if (name === 'game-inventory' && !db.objectStoreNames.contains('polar-deposits'))
        db.createObjectStore('polar-deposits');
    },
  });
}
beforeEach(async () => {
  setActivePinia(createPinia());
  engine = new NullEngine();
  scene = new Scene(engine);
  globalThis.scene = scene;
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
  const foot = new Mesh('playerFoot_' + id, scene);
  foot.position.set(32, 130, 32);
  usePlayerStore().selfPlayerId = id;
  const base = new Float32Array(128 ** 2).fill(0.25),
    buffers = buildTerrainMeshBuffers({
      heightmapData: base,
      chunkX: 0,
      chunkY: 0,
      chunkSize: 128,
      resolution: 128,
      heightScale: 512,
      skirtDepth: 0,
    });
  mesh = new Mesh('terrain_chunk_0_0', scene);
  positions = buffers.positions;
  mesh.setVerticesData(VertexBuffer.PositionKind, positions, true);
  mesh.setIndices(buffers.indices);
  const chunk = {
    getMesh: () => mesh,
    getMutablePositions: () => mesh.getVerticesData(VertexBuffer.PositionKind) as Float32Array,
    getBaseGrid: () => base,
    getResolution: () => 128,
    isFullyReady: () => true,
    commitStitchedPositions: (p: Float32Array) =>
      mesh.updateVerticesData(VertexBuffer.PositionKind, p),
  };
  window.terrainManager = {
    loadedChunks: new Map([['0_0', chunk]]),
    syncChunkNormals: () => undefined,
  } as any;
  const manager = TerrainModificationManager.getInstance();
  Object.assign(manager, {
    pendingUpdates: new Map(),
    updateTimers: new Map(),
    modificationLocks: new Map(),
    isProcessing: false,
  });
  manager.setScene(scene);
  const record: TerrainChunkData = {
    chunkId: '0_0',
    width: 128,
    height: 128,
    baseGrid: base,
    defaultVertexData: {
      nitrates: 0,
      nutrients: 0,
      moisture: 0,
      phosphates: 0,
      perchlorates: 0,
      fungusGrowth: 0,
      fertilizationStatus: 0,
      height: 0,
    },
    vertexData: [],
    resourceNodes: [],
    updatedAt: 'original',
  };
  const td = await database('game-terrain', 'terrain-chunks');
  await td.clear('terrain-chunks');
  await td.put('terrain-chunks', record, '0_0');
  td.close();
  useTerrainStore().chunks['0_0'] = record;
  const invdb = await database('game-inventory', 'player-inventories');
  await invdb.clear('player-inventories');
  invdb.close();
  await useInventoryStore().initializeInventory(id);
  useProductionStore().data = newProduction();
  useProductionStore().ready = true;
  useBuildingStore().placedBuildings = [];
  service = new EarthworkService();
});
afterEach(() => {
  vi.restoreAllMocks();
  scene.dispose();
  engine.dispose();
  window.terrainManager = undefined;
});
it('commits the reviewed plan once and settles exact volume with durable fractional carry', async () => {
  const preview = await service.preview(request());
  expect(preview.ok, preview.message).toBe(true);
  const result = await service.commit(preview.quote!);
  expect(result.ok, result.message).toBe(true);
  const ledger = await useInventoryStore().readEarthworks();
  expect(qty()).toBe(preview.regolithYield);
  expect(ledger.pending).toBeNull();
  expect(qty() * 4 + (ledger.carry[id] ?? 0)).toBeCloseTo(
    preview.cutVolume - preview.fillVolume,
    8
  );
  expect((await service.commit(preview.quote!)).ok).toBe(false);
  expect((await new EarthworkService().recover(id)).recovered).toBe(0);
  expect(qty()).toBe(preview.regolithYield);
});
it('ignores caller-mutated presentation metrics and points under the same token', async () => {
  const p = await service.preview(request()),
    expected = p.regolithYield;
  p.quote!.regolithYield = 99999;
  (p.quote!.request.points as { x: number; z: number }[])[0].x = 9999;
  const result = await service.commit(p.quote!);
  expect(result.ok, result.message).toBe(true);
  expect(qty()).toBe(expected);
});
it('binds the current scene before locking a fresh session without prior shovel or building use', async () => {
  const manager = TerrainModificationManager.getInstance();
  (manager as unknown as { scene?: Scene }).scene = undefined;
  const preview = await service.preview(request());
  expect(preview.ok, preview.message).toBe(true);
  const result = await service.commit(preview.quote!);
  expect(result.ok, result.message).toBe(true);
  expect((await useInventoryStore().readEarthworks()).pending).toBeNull();
});
it('rejects changed loaded vertices before material or terrain persistence', async () => {
  const p = await service.preview(request());
  const data = mesh.getVerticesData(VertexBuffer.PositionKind)!;
  data[(32 * 128 + 32) * 3 + 1] += 0.5;
  mesh.updateVerticesData(VertexBuffer.PositionKind, data);
  const result = await service.commit(p.quote!);
  expect(result.ok).toBe(false);
  expect(qty()).toBe(0);
  expect((await useInventoryStore().readEarthworks()).pending).toBeNull();
});
it('keeps yield pending after mesh failure, then hydrates CURRENT durable terrain and grants once', async () => {
  const p = await service.preview(request());
  vi.spyOn(terrainPublication, 'applyEarthworkMeshes').mockImplementationOnce(() => {
    throw Error('Injected mesh failure');
  });
  const result = await service.commit(p.quote!);
  expect(result.pending).toBe(true);
  expect(qty()).toBe(0);
  const receipt = (await useInventoryStore().readEarthworks()).pending!,
    v = receipt.chunks[0].vertices[0];
  await useTerrainStore().updateVerticesBatch('0_0', [
    { x: v.x, y: v.z, properties: { height: v.after - 0.125 } },
  ]);
  const fresh = new EarthworkService(),
    recovered = await fresh.recover(id);
  expect(recovered.ok, recovered.message).toBe(true);
  expect(qty()).toBe(p.regolithYield);
  expect(mesh.getVerticesData(VertexBuffer.PositionKind)![(v.z * 128 + v.x) * 3 + 1]).toBe(
    v.after - 0.125
  );
  expect((await fresh.recover(id)).recovered).toBe(0);
});
it('blocks same-page recovery while old mesh updates are pending', async () => {
  const p = await service.preview(request());
  vi.spyOn(terrainPublication, 'applyEarthworkMeshes').mockImplementationOnce(() => {
    throw Error('Injected mesh failure');
  });
  await service.commit(p.quote!);
  const manager = TerrainModificationManager.getInstance(),
    pending = new Map([['0_0', new Map([[1, [1, 1, -1]]])]]);
  Object.assign(manager, { pendingUpdates: pending });
  const result = await service.recover(id);
  expect(result.ok).toBe(false);
  expect(qty()).toBe(0);
  Object.assign(manager, { pendingUpdates: new Map() });
  expect((await service.recover(id)).ok).toBe(true);
});
it('recovers once after terrain and marker persist but the applied-phase inventory commit fails', async () => {
  const inv = useInventoryStore(),
    original = inv.commitProductionDraft.bind(inv);
  let injected = false;
  vi.spyOn(inv, 'commitProductionDraft').mockImplementation(
    (player, operation, construction, earthworks) =>
      original(
        player,
        (draft) => {
          const text = operation(draft);
          if (!injected && draft.earthworks?.pending?.phase === 'applied') {
            injected = true;
            throw Error('Injected applied-phase failure');
          }
          return text;
        },
        construction,
        earthworks
      )
  );
  const p = await service.preview(request()),
    result = await service.commit(p.quote!);
  expect(result.pending).toBe(true);
  expect(qty()).toBe(0);
  expect((await inv.readEarthworks()).pending?.phase).toBe('prepared');
  const recovered = await new EarthworkService().recover(id);
  expect(recovered.ok, recovered.message).toBe(true);
  expect(qty()).toBe(p.regolithYield);
  expect((await new EarthworkService().recover(id)).recovered).toBe(0);
});
it('retains unspendable cut escrow when another context fills capacity, then settles after room returns', async () => {
  const original = persistence.persistEarthworkTerrain;
  vi.spyOn(persistence, 'persistEarthworkTerrain').mockImplementationOnce(async (receipt) => {
    const changed = await original(receipt),
      inv = useInventoryStore(),
      db = await database('game-inventory', 'player-inventories');
    await db.put(
      'player-inventories',
      planInventoryAddition([], productionItem('iron', 1_000_000), inv.maxInventorySize).items,
      id
    );
    db.close();
    return changed;
  });
  const p = await service.preview(request()),
    result = await service.commit(p.quote!);
  expect(result.pending, result.message).toBe(true);
  expect(qty()).toBe(0);
  const db = await database('game-inventory', 'player-inventories'),
    journal = await db.get('player-inventories', EARTHWORK_LEDGER_KEY);
  expect(journal.pending.phase).toBe('applied');
  expect(journal.carry[id] ?? 0).toBe(0);
  db.close();
  await useInventoryStore().commitItems(id, []);
  const recovered = await service.recover(id);
  expect(recovered.ok, recovered.message).toBe(true);
  expect(qty()).toBe(p.regolithYield);
  expect((await useInventoryStore().readEarthworks()).pending).toBeNull();
});
it('rejects protected surfaces and insufficient fill before reserving any material', async () => {
  const fill = await service.preview({ ...request(), mode: 'raise' });
  expect(fill.ok).toBe(false);
  expect(fill.regolithNeeded).toBeGreaterThan(0);
  expect((await useInventoryStore().readEarthworks()).pending).toBeNull();
  useBuildingStore().placedBuildings = [
    {
      id: 'protected',
      blueprintId: 'unknown',
      position: { x: 32, y: 130, z: 32 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    },
  ] as any;
  const protectedArea = await service.preview(request());
  expect(protectedArea.ok).toBe(false);
  expect(protectedArea.message).toContain('protected');
  expect(qty()).toBe(0);
  useBuildingStore().placedBuildings = [
    {
      id: 'global-protected',
      blueprintId: 'unknown',
      position: { x: 1000, y: 130, z: 1000 },
      globalPosition: { x: 32, y: 130, z: 32 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    },
  ] as any;
  const globalProtected = await service.preview(request());
  expect(globalProtected.ok).toBe(false);
  expect(globalProtected.message).toContain('protected');
});
it('creates a fresh loaded-site metadata snapshot through the existing terrain store path', async () => {
  const terrain = useTerrainStore(),
    record = terrain.chunks['0_0'];
  delete terrain.chunks['0_0'];
  const db = await database('game-terrain', 'terrain-chunks');
  await db.delete('terrain-chunks', '0_0');
  db.close();
  const create = vi.spyOn(terrain, 'getOrCreateChunk').mockImplementation(async () => {
    terrain.chunks['0_0'] = record;
    return record;
  });
  const p = await service.preview(request());
  expect(p.ok, p.message).toBe(true);
  expect(create).toHaveBeenCalledWith(0, 0);
  expect((await service.commit(p.quote!)).ok).toBe(true);
});
it('refunds reserved fill exactly once if the actor moves after the reserve commit', async () => {
  const inv = useInventoryStore();
  await inv.commitItems(
    id,
    planInventoryAddition([], productionItem('regolith', 100), inv.maxInventorySize).items
  );
  const before = qty();
  const p = await service.preview({ ...request(), mode: 'raise' });
  expect(p.ok, p.message).toBe(true);
  const original = inv.commitProductionDraft.bind(inv);
  let moved = false;
  vi.spyOn(inv, 'commitProductionDraft').mockImplementation(
    async (player, op, construction, earthworks) => {
      const result = await original(player, op, construction, earthworks);
      if (!moved && result.success && (await inv.readEarthworks()).pending?.phase === 'prepared') {
        moved = true;
        scene.getMeshByName('playerFoot_' + id)!.position.x = 100;
      }
      return result;
    }
  );
  const result = await service.commit(p.quote!);
  expect(result.ok).toBe(false);
  expect(result.pending).toBe(false);
  expect(qty()).toBe(before);
  expect((await inv.readEarthworks()).pending).toBeNull();
  expect((await service.recover(id)).recovered).toBe(0);
});
it('publishes reactive recovery status without wrapping the private Babylon quote objects', async () => {
  const singleton = getEarthworkService(),
    pending = computed(() => singleton.recoveryStatus().pending);
  expect(pending.value).toBe(false);
  const p = await singleton.preview(request());
  expect(p.ok, p.message).toBe(true);
  vi.spyOn(terrainPublication, 'applyEarthworkMeshes').mockImplementationOnce(() => {
    throw Error('Injected mesh failure');
  });
  expect((await singleton.commit(p.quote!)).pending).toBe(true);
  expect(pending.value).toBe(true);
  expect((await singleton.recover(id)).ok).toBe(true);
  expect(pending.value).toBe(false);
});
