import { TestSavePort } from '@/tests/persistence/testTransport';
import { SaveClient } from '@/services/saves';
import { gameValidators } from '@/services/saves/gameValidators';
import { setGameSaveClient } from '@/services/GameSaves';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

import { freshStorage } from '@/tests/persistence/gameStorage';
import { openDB } from 'idb';
freshStorage();

import { useTerrainStore } from '@/stores/terrainStore';

describe('TerrainPersistence', () => {
  beforeEach(() => {
    setActivePinia(createPinia());
  });

  it('creates and persists vertex height overrides even when chunk was not pre-created', async () => {
    const store = useTerrainStore();
    expect(store.hasChunk('0_0')).toBe(false);

    await store.updateVerticesBatch('0_0', [
      { x: 10, y: 12, properties: { height: 42.5 } },
      { x: 11, y: 12, properties: { height: 39.25 } },
    ]);

    expect(store.hasChunk('0_0')).toBe(true);
    const db = await openDB('game-terrain');
    expect(await db.get('terrain-chunks', '0_0')).toBeDefined();
    db.close();

    // Update one existing vertex and add a new one to verify reactive proxy stripping on re-save
    await store.updateVerticesBatch('0_0', [
      { x: 10, y: 12, properties: { height: 35.0 } },
      { x: 15, y: 20, properties: { height: 50.75 } },
    ]);

    const chunk = store.getChunkById('0_0');
    expect(chunk?.vertexData).toHaveLength(3);
    expect(chunk?.vertexData.find((v) => v.x === 10 && v.y === 12)?.height).toBe(35.0);
    expect(chunk?.vertexData.find((v) => v.x === 11 && v.y === 12)?.height).toBe(39.25);
    expect(chunk?.vertexData.find((v) => v.x === 15 && v.y === 20)?.height).toBe(50.75);
  });

  it('restores exact sculpted vertex heights on a fresh Pinia terrainStore instance', async () => {
    const firstSessionStore = useTerrainStore();
    await firstSessionStore.updateVerticesBatch('0_0', [
      { x: 5, y: 8, properties: { height: 123.45 } },
      { x: 64, y: 64, properties: { height: -14.25 } },
    ]);

    // Simulate page reload with a brand-new Pinia instance
    setActivePinia(createPinia());
    const reloadedStore = useTerrainStore();
    expect(reloadedStore.hasChunk('0_0')).toBe(false);

    const persisted = await reloadedStore.loadPersistedChunk('0_0');
    expect(persisted).not.toBeNull();
    expect(reloadedStore.hasChunk('0_0')).toBe(true);
    expect(persisted?.vertexData).toHaveLength(2);
    expect(persisted?.vertexData.find((v) => v.x === 5 && v.y === 8)?.height).toBe(123.45);
    expect(persisted?.vertexData.find((v) => v.x === 64 && v.y === 64)?.height).toBe(-14.25);

    // Unpersisted chunk returns null without creating a record
    const missing = await reloadedStore.loadPersistedChunk('99_99');
    expect(missing).toBeNull();
    expect(reloadedStore.hasChunk('99_99')).toBe(false);
  });

  it('keeps the base grid for graded districts across paint, sculpting and reload', async () => {
    const store = useTerrainStore();
    const grid = new Float32Array(128 * 128).fill(0.456);
    grid[257] = 0.58;
    await store.updateVerticesBatch('4_6', [{ x: 1, y: 2, properties: { height: 292 } }], grid);
    await store.updateVerticesBatch('4_6', [{ x: 3, y: 4, properties: { height: 250 } }]);
    await store.updateSplatBatch('4_6', [{ idx: 3, r: 20, g: 4 }]);
    setActivePinia(createPinia());
    const loaded = await useTerrainStore().loadPersistedChunk('4_6');
    expect(loaded?.baseGrid?.length).toBe(grid.length);
    expect(loaded?.baseGrid?.[257]).toBe(grid[257]);
    expect(loaded?.baseGrid?.[100]).toBe(grid[100]);
    expect(loaded?.vertexData).toHaveLength(2);
  });

  it('persists a graded level in the same edit and retains it through later terrain writes', async () => {
    const store = useTerrainStore();
    const grade = {id:'pad',point:{x:9201,y:29.125,z:3200},radius:4};
    await store.updateVerticesBatch('grade-chunk', [{x:1,y:1,properties:{height:29.125}}], undefined, undefined, grade);
    await store.updateVerticesBatch('grade-chunk', [{x:2,y:1,properties:{height:29.125}}]);
    await store.updateSplatBatch('grade-chunk', [{idx:3,r:20,g:4}]);
    setActivePinia(createPinia());
    const loaded = await useTerrainStore().loadPersistedChunk('grade-chunk');
    expect(loaded?.gradingLevels).toEqual([grade]);
    expect(loaded?.vertexData).toHaveLength(2);
  });

  it('persists moss (r) and dug (g) splat overrides and restores them on a fresh store instance', async () => {
    const firstSessionStore = useTerrainStore();

    // Paint dug regolith and moss on overlapping and distinct texels
    await firstSessionStore.updateSplatBatch('0_0', [
      { idx: 100, r: 0, g: 210 },
      { idx: 101, r: 180, g: 0 },
    ]);

    // Update texel 100 to add moss on top of dug regolith, and add texel 205
    await firstSessionStore.updateSplatBatch('0_0', [
      { idx: 100, r: 120, g: 210 },
      { idx: 205, r: 255, g: 64 },
    ]);

    // Simulate page reload with a fresh Pinia instance
    setActivePinia(createPinia());
    const reloadedStore = useTerrainStore();
    const persisted = await reloadedStore.loadPersistedChunk('0_0');

    expect(persisted).not.toBeNull();
    expect(persisted?.splatOverrides).toEqual([
      { idx: 100, r: 120, g: 210 },
      { idx: 101, r: 180, g: 0 },
      { idx: 205, r: 255, g: 64 },
    ]);
  });
});

it('keeps in-flight vertices and native elevations stable during a later edit', async () => {
  setActivePinia(createPinia());
  const terrain = useTerrainStore();
  const port = new TestSavePort(gameValidators);
  const send = port.postMessage.bind(port);
  let resume!: () => void, entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let held = false;
  port.postMessage = (frame) => {
    if (!held && frame.kind === 'input' && !frame.chunk.last) {
      held = true;
      resume = () => send(frame);
      entered();
    } else send(frame);
  };
  setGameSaveClient(new SaveClient(port));
  const heights: number[] = [];
  const native = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key
  ) {
    if (this.name === 'terrain-chunks')
      heights.push(value.vertexData.at(-1).height, value.baseGrid.at(-1));
    return native.call(this, value, key);
  });
  const grid = new Float32Array(128 * 128).fill(1);
  const first = terrain.updateVerticesBatch(
    '1_1',
    Array.from({ length: 512 }, (_, i) => ({
      x: i % 128,
      y: Math.floor(i / 128),
      properties: { height: 3 },
    })),
    grid
  );
  await started;
  grid.fill(2);
  const second = terrain.updateVerticesBatch(
    '1_1',
    [{ x: 127, y: 3, properties: { height: 9 } }],
    grid
  );
  try {
    expect(terrain.chunks['1_1']).toBeUndefined();
    grid.fill(3);
  } finally {
    resume();
  }
  await Promise.all([first, second]);
  expect(heights).toEqual([3, 1, 9, 2]);
  expect(terrain.chunks['1_1'].vertexData.at(-1)?.height).toBe(9);
  expect(grid.byteLength).toBe(128 * 128 * 4);
});

it('preserves spent nodes when a stale tab paints or sculpts the same chunk', async () => {
  const first = useTerrainStore(createPinia());
  const chunk = await first.generateNewChunk(4, 3);
  const key = chunk.chunkId;
  chunk.resourceNodes = [
    { nodeId: 'ore', quantity: 2, type: 'iron', x: 1, y: 2, z: 3, loose: true, mined: false },
  ];
  await first.updateResourceNode(key, 'ore', { quantity: 1 });
  const second = useTerrainStore(createPinia());
  expect((await second.loadPersistedChunk(key))?.resourceNodes[0].mined).toBe(false);
  await first.mineResourceNode(key, 'ore');
  await expect(second.updateResourceNode(key, 'ore', { quantity: 1 })).rejects.toThrow(
    /Resource changed/
  );
  await second.updateSplatBatch(key, [{ idx: 1, r: 5, g: 4 }]);
  await second.updateVerticesBatch(key, [{ x: 1, y: 3, properties: { height: 9 } }]);
  const durable = await useTerrainStore(createPinia()).loadPersistedChunk(key);
  expect(durable).toMatchObject({
    resourceNodes: [{ nodeId: 'ore', mined: true, quantity: 0 }],
    splatOverrides: [{ idx: 1, r: 5, g: 4 }],
    vertexData: [{ height: 9 }],
  });
});
