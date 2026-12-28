import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useTerrainStore, type TerrainChunkData } from '@/stores/terrainStore';
beforeEach(async () => {
  setActivePinia(createPinia());
  const db = await openDB('game-terrain', 1, {
    upgrade(d) {
      d.createObjectStore('terrain-chunks');
    },
  });
  await db.clear('terrain-chunks');
  const data: TerrainChunkData = {
    chunkId: '0_0',
    width: 128,
    height: 128,
    defaultVertexData: {
      height: 0,
      moisture: 0,
      nitrates: 0.1,
      nutrients: 0.1,
      phosphates: 0.1,
      perchlorates: 0.1,
      fungusGrowth: 0,
      fertilizationStatus: 0,
    },
    vertexData: [],
    resourceNodes: [],
    updatedAt: 'start',
  };
  await db.put('terrain-chunks', data, '0_0');
  db.close();
  useTerrainStore().chunks['0_0'] = data;
});
it('merges soil fields without inventing a zero-height target from defaults', async () => {
  const store = useTerrainStore();
  await store.updateVertexData('0_0', 1, 1, { moisture: 0.5 });
  const db = await openDB('game-terrain');
  const data = await db.get('terrain-chunks', '0_0');
  db.close();
  expect(data.vertexData[0]).toMatchObject({ moisture: 0.5, nitrates: 0.1 });
  expect(data.vertexData[0].height).toBeUndefined();
});
it('retains deliberate absolute zero through later soil and paint intents', async () => {
  const store = useTerrainStore();
  await store.updateVerticesBatch(
    '0_0',
    [{ x: 1, y: 1, properties: { height: 0 } }],
    new Float32Array(128 ** 2).fill(0.25)
  );
  await store.updateVertexData('0_0', 1, 1, { moisture: 0.7 });
  await store.updateSplatBatch('0_0', [{ idx: 3, r: 200, g: 0 }]);
  const db = await openDB('game-terrain'),
    data = await db.get('terrain-chunks', '0_0');
  db.close();
  expect(data.vertexData[0]).toMatchObject({ height: 0, moisture: 0.7 });
  expect(data.baseGrid.length).toBe(128 ** 2);
  expect(data.splatOverrides).toEqual([{ idx: 3, r: 200, g: 0 }]);
});
