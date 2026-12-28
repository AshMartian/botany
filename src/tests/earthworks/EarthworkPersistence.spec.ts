import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { openDB } from 'idb';
import { persistEarthworkTerrain, hasEarthworkTerrain } from '@/services/EarthworkPersistence';
import { restoreEarthworkLedger, type EarthworkReceipt } from '@/models/machines/EarthworkLedger';
import type { TerrainChunkData } from '@/stores/terrainStore';
const record = (id: string, height: number): TerrainChunkData => ({
  chunkId: id,
  width: 128,
  height: 128,
  baseGrid: new Float32Array(128 ** 2).fill(0.5),
  vertexData: [
    { x: 4, y: 4, height, moisture: 0.5 },
    { x: 6, y: 6, height: 8 },
  ],
  resourceNodes: [
    { nodeId: 'water', type: 'water', quantity: 9, x: 1, y: 1, z: 1, mined: true, loose: false },
  ],
  splatOverrides: [{ idx: 3, r: 120, g: 10 }],
  defaultVertexData: {} as any,
  updatedAt: 'old',
});
function receipt(): EarthworkReceipt {
  return {
    id: 'test-receipt',
    playerId: 'p',
    phase: 'prepared',
    request: {
      points: [
        { x: 1, z: 1 },
        { x: 4, z: 1 },
        { x: 4, z: 4 },
        { x: 1, z: 4 },
      ],
      mode: 'lower',
      delta: 1,
      player: { x: 2, z: 2 },
      useStorage: false,
    },
    needed: 0,
    yielded: 1,
    carryBefore: 0,
    carryAfter: 4 * (128 / 127) ** 2 - 4,
    cutVolume: 4 * (128 / 127) ** 2,
    fillVolume: 0,
    chunks: ['0_0', '1_0'].map((id, i) => ({
      id,
      resolution: 128,
      baseGrid: Array.from(new Float32Array(128 ** 2).fill(0.5)),
      template: {
        chunkId: id,
        width: 128,
        height: 128,
        resourceNodes: record(id, 5 + i).resourceNodes,
        defaultVertexData: {} as any,
        updatedAt: 'old',
      },
      vertices: [{ x: 4, z: 4, before: 5 + i, after: 3 + i, savedBefore: 5 + i }],
    })),
  };
}
async function database() {
  return openDB('game-terrain', 1, {
    upgrade(db) {
      db.createObjectStore('terrain-chunks');
    },
  });
}
beforeEach(async () => {
  const db = await database();
  await db.clear('terrain-chunks');
  await db.put('terrain-chunks', record('0_0', 5), '0_0');
  await db.put('terrain-chunks', record('1_0', 6), '1_0');
  db.close();
});
it('atomically saves all targets and preserves unrelated heights, paints and finite resources', async () => {
  const updated = await persistEarthworkTerrain(receipt());
  expect(updated['0_0'].vertexData[0]).toMatchObject({ height: 3, moisture: 0.5 });
  expect(updated['0_0'].vertexData[1].height).toBe(8);
  expect(updated['0_0'].resourceNodes[0]).toMatchObject({ quantity: 9, mined: true });
  expect(updated['0_0'].splatOverrides).toEqual([{ idx: 3, r: 120, g: 10 }]);
  expect(await hasEarthworkTerrain('test-receipt')).toBe(true);
});
it('aborts every chunk if even the final source copy changed', async () => {
  const db = await database();
  await db.put('terrain-chunks', record('1_0', 7), '1_0');
  db.close();
  await expect(persistEarthworkTerrain(receipt())).rejects.toThrow('edited after');
  const read = await database();
  expect((await read.get('terrain-chunks', '0_0')).vertexData[0].height).toBe(5);
  read.close();
  expect(await hasEarthworkTerrain('test-receipt')).toBe(false);
});
it('marker retry returns CURRENT durable heights rather than replaying old targets', async () => {
  await persistEarthworkTerrain(receipt());
  const db = await database(),
    later = await db.get('terrain-chunks', '0_0');
  later.vertexData[0].height = 2.5;
  await db.put('terrain-chunks', later, '0_0');
  db.close();
  const current = await persistEarthworkTerrain(receipt());
  expect(current['0_0'].vertexData[0].height).toBe(2.5);
});
it('rejects corrupt nonfinite and unbalanced receipts', () => {
  const valid = { version: 1, carry: { p: 0 }, pending: receipt() };
  expect(restoreEarthworkLedger(valid).pending?.id).toBe('test-receipt');
  expect(() => restoreEarthworkLedger({ ...valid, carry: { p: 4 } })).toThrow();
  expect(() => restoreEarthworkLedger({ ...valid, pending: { ...receipt(), yielded: 2 } })).toThrow(
    'balance'
  );
  const bad = receipt();
  bad.chunks[0].baseGrid[0] = NaN;
  expect(() => restoreEarthworkLedger({ ...valid, pending: bad })).toThrow();
});
