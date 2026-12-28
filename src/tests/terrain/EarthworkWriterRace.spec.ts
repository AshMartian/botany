import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useTerrainStore, type TerrainChunkData } from '@/stores/terrainStore';
import type { EarthworkReceipt } from '@/models/machines/EarthworkLedger';
import { hasEarthworkTerrain, persistEarthworkTerrain } from '@/services/EarthworkPersistence';

const id = '4_4';
let initial: TerrainChunkData;
let receipt: EarthworkReceipt;
beforeEach(async () => {
  setActivePinia(createPinia());
  const terrain = useTerrainStore();
  initial = {
    chunkId: id,
    width: 128,
    height: 128,
    defaultVertexData: terrain.generateDefaultVertexProperties('earthwork-writer-race'),
    vertexData: [
      { x: 12, y: 12, height: 5, moisture: 0.2 },
      { x: 30, y: 30, height: 9 },
    ],
    resourceNodes: [
      {
        nodeId: 'retained-mined-node',
        type: 'basalt',
        quantity: 1,
        x: 4,
        y: 5,
        z: 4,
        mined: true,
        loose: false,
      },
    ],
    splatOverrides: [
      { idx: 5, r: 90, g: 0 },
      { idx: 8, r: 120, g: 4 },
    ],
    updatedAt: new Date(0).toISOString(),
  };
  const { vertexData, baseGrid, ...template } = initial;
  void vertexData;
  void baseGrid;
  receipt = {
    id: 'writer-race-receipt',
    playerId: 'writer-race-player',
    phase: 'prepared',
    request: {
      points: [
        { x: 520, z: 520 },
        { x: 528, z: 520 },
        { x: 528, z: 528 },
        { x: 520, z: 528 },
      ],
      mode: 'lower',
      delta: 2,
      player: { x: 524, z: 524 },
      useStorage: false,
    },
    chunks: [
      {
        id,
        resolution: 128,
        baseGrid: Array(128 ** 2).fill(0.25),
        template,
        vertices: [{ x: 12, z: 12, before: 5, after: 3, savedBefore: 5 }],
      },
    ],
    needed: 0,
    yielded: 2,
    carryBefore: 0,
    carryAfter: 0,
    cutVolume: 8,
    fillVolume: 0,
  };
  const db = await openDB('game-terrain', 1, {
    upgrade(database) {
      database.createObjectStore('terrain-chunks');
    },
  });
  await db.clear('terrain-chunks');
  await db.put('terrain-chunks', structuredClone(initial), id);
  db.close();
  terrain.chunks[id] = structuredClone(initial);
});
afterEach(() => vi.restoreAllMocks());

it('a real stale paint writer started during bulk CAS cannot restore old heights or remove its pinned base grid', async () => {
  const terrain = useTerrainStore();
  const events: string[] = [];
  let painting: Promise<void> | undefined;
  let started = false;
  const get = IDBObjectStore.prototype.get;
  vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange
  ) {
    const request = get.call(this, key);
    if (key === '__earthwork_receipt:' + receipt.id && !started) {
      started = true;
      request.addEventListener(
        'success',
        () => {
          events.push('paint-started-inside-bulk-transaction');
          // The action captures its original cached chunk before the bulk transaction publishes.
          painting = terrain.updateSplatBatch(id, [{ idx: 5, r: 200, g: 90 }]);
        },
        { once: true }
      );
    }
    return request;
  });
  const changed = await persistEarthworkTerrain(receipt);
  events.push('bulk-published');
  // Match EarthworkService's normal publication after the durable CAS.
  terrain.chunks[id] = changed[id];
  expect(painting).toBeDefined();
  await painting;
  events.push('paint-finished');
  expect(events).toEqual([
    'paint-started-inside-bulk-transaction',
    'bulk-published',
    'paint-finished',
  ]);
  const db = await openDB('game-terrain', 1);
  try {
    const saved = (await db.get('terrain-chunks', id)) as TerrainChunkData;
    expect(saved.vertexData.find((v) => v.x === 12 && v.y === 12)).toMatchObject({
      height: 3,
      moisture: 0.2,
    });
    expect(saved.vertexData.find((v) => v.x === 30 && v.y === 30)?.height).toBe(9);
    expect(Object.prototype.toString.call(saved.baseGrid)).toBe('[object Float32Array]');
    expect(saved.baseGrid && Array.from(saved.baseGrid)).toEqual(Array(128 ** 2).fill(0.25));
    expect(saved.splatOverrides).toEqual([
      { idx: 5, r: 200, g: 90 },
      { idx: 8, r: 120, g: 4 },
    ]);
    expect(saved.resourceNodes).toEqual(initial.resourceNodes);
    expect(await hasEarthworkTerrain(receipt.id)).toBe(true);
  } finally {
    db.close();
  }
});

it('paint from a stale cache preserves a bulk terrain commit made by another connection', async () => {
  const terrain = useTerrainStore();
  await persistEarthworkTerrain(receipt);
  // Deliberately leave this tab's memory at the pre-earthwork snapshot.
  expect(terrain.chunks[id].vertexData[0].height).toBe(5);
  await terrain.updateSplatBatch(id, [{ idx: 8, r: 180, g: 25 }]);
  const db = await openDB('game-terrain', 1);
  try {
    const saved = (await db.get('terrain-chunks', id)) as TerrainChunkData;
    expect(saved.vertexData.find((v) => v.x === 12 && v.y === 12)?.height).toBe(3);
    expect(Object.prototype.toString.call(saved.baseGrid)).toBe('[object Float32Array]');
    expect(saved.baseGrid && Array.from(saved.baseGrid)).toEqual(Array(128 ** 2).fill(0.25));
    expect(saved.splatOverrides).toEqual([
      { idx: 5, r: 90, g: 0 },
      { idx: 8, r: 180, g: 25 },
    ]);
    expect(saved.resourceNodes).toEqual(initial.resourceNodes);
    expect(await hasEarthworkTerrain(receipt.id)).toBe(true);
  } finally {
    db.close();
  }
});
