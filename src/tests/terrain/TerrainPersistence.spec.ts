import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';

const mockDbStorage = new Map<string, unknown>();

vi.mock('idb', () => ({
  openDB: vi.fn(async () => ({
    put: async (_storeName: string, value: unknown, key: string) => {
      // Enforce structuredClone to catch Vue reactive proxies (DataCloneError)
      const cloned = structuredClone(value);
      mockDbStorage.set(key, cloned);
      return key;
    },
    get: async (_storeName: string, key: string) => {
      const value = mockDbStorage.get(key);
      return value === undefined ? undefined : structuredClone(value);
    },
    delete: async (_storeName: string, key: string) => {
      mockDbStorage.delete(key);
    },
  })),
}));

import { useTerrainStore } from '@/stores/terrainStore';

describe('TerrainPersistence', () => {
  beforeEach(() => {
    mockDbStorage.clear();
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
    expect(mockDbStorage.has('0_0')).toBe(true);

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
