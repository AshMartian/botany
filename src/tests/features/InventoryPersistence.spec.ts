import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useInventoryStore } from '@/stores/inventoryStore';
import { Regolith, Iron } from '@/models/inventory/items';
import Game, { PLAYER_ID_STORAGE_KEY } from '@/models/Game';

// In-memory IndexedDB mock that enforces structured cloning (catches Vue Proxy DataCloneError)
const { backingStore, dbGetMock, dbPutMock } = vi.hoisted(() => {
  const store = new Map<string, unknown>();
  const getMock = vi.fn(async (_storeName: string, key: string) => {
    const value = store.get(key);
    return value === undefined ? undefined : structuredClone(value);
  });
  const putMock = vi.fn(async (_storeName: string, value: unknown, key: string) => {
    // structuredClone throws DataCloneError if any Vue reactive Proxy or function is present
    store.set(key, structuredClone(value));
  });
  return {
    backingStore: store,
    dbGetMock: getMock,
    dbPutMock: putMock,
  };
});

vi.mock('@babylonjs/inspector', () => ({}));

vi.mock('idb', () => ({
  openDB: vi.fn().mockResolvedValue({
    get: dbGetMock,
    put: dbPutMock,
  }),
}));

describe('Inventory Persistence across reloads', () => {
  const PLAYER_ID = 'player-persist-1';

  beforeEach(() => {
    backingStore.clear();
    dbGetMock.mockClear();
    dbPutMock.mockClear();
    setActivePinia(createPinia());
  });

  test('stack splits are atomic, reject full packs and recombine through the same move action', async () => {
    const pack = useInventoryStore();
    await pack.initializeInventory(PLAYER_ID);
    await pack.addItem(PLAYER_ID, new Iron(5));
    const id = pack.items[0].stackId;
    dbPutMock.mockClear();
    pack.maxInventorySize = 1;
    expect(await pack.splitStack(PLAYER_ID, id)).toBe(false);
    expect(dbPutMock).not.toHaveBeenCalled();
    pack.maxInventorySize = 2;
    dbPutMock.mockRejectedValueOnce(new Error('Storage unavailable'));
    expect(await pack.splitStack(PLAYER_ID, id)).toBe(false);
    expect(pack.items.map(i => i.quantity)).toEqual([5]);
    dbPutMock.mockClear();
    expect(await pack.splitStack(PLAYER_ID, id)).toBe(true);
    expect(dbPutMock).toHaveBeenCalledTimes(1);
    expect(pack.items.map(i => i.quantity)).toEqual([3, 2]);
    setActivePinia(createPinia());
    const reloaded = useInventoryStore();
    await reloaded.initializeInventory(PLAYER_ID);
    expect(reloaded.items.map(i => i.quantity)).toEqual([3, 2]);
    await reloaded.moveItem(PLAYER_ID, reloaded.items[1].stackId, { type: 'inventory', index: 0 });
    expect(reloaded.items).toMatchObject([{ stackId: id, quantity: 5 }]);
  });

  test('persists added items (Regolith, Iron) and restores items, quantities, stackIds, and slot positions on fresh store reload', async () => {
    const store1 = useInventoryStore();
    await store1.initializeInventory(PLAYER_ID);

    await store1.addItem(PLAYER_ID, new Regolith(5));
    await store1.addItem(PLAYER_ID, new Iron(3));

    const regolithStack = store1.items.find((i) => i.id === 'regolith');
    const ironStack = store1.items.find((i) => i.id === 'iron');
    expect(regolithStack).toBeDefined();
    expect(ironStack).toBeDefined();

    // Move Iron to hotbar slot 2 to also verify non-default slot positions persist
    await store1.moveItem(PLAYER_ID, ironStack!.stackId, { type: 'hotbar', index: 2 });

    const savedSnapshot = store1.items.map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      stackId: item.stackId,
      position: { ...item.position },
    }));

    // Simulate page refresh: brand-new Pinia instance & fresh inventoryStore
    setActivePinia(createPinia());
    const store2 = useInventoryStore();
    expect(store2.items).toHaveLength(0);

    await store2.initializeInventory(PLAYER_ID);

    expect(store2.currentPlayerId).toBe(PLAYER_ID);
    expect(store2.items).toHaveLength(2);

    const restoredRegolith = store2.items.find((i) => i.id === 'regolith');
    const restoredIron = store2.items.find((i) => i.id === 'iron');

    expect(restoredRegolith).toMatchObject(savedSnapshot.find((i) => i.id === 'regolith')!);
    expect(restoredIron).toMatchObject(savedSnapshot.find((i) => i.id === 'iron')!);
  });

  test('persists quantity updates and item removals cleanly across reloads', async () => {
    const store1 = useInventoryStore();
    await store1.initializeInventory(PLAYER_ID);

    await store1.addItem(PLAYER_ID, new Regolith(10));
    await store1.addItem(PLAYER_ID, new Iron(4));

    const regolithStackId = store1.items.find((i) => i.id === 'regolith')!.stackId;
    const ironStackId = store1.items.find((i) => i.id === 'iron')!.stackId;

    // Update Regolith quantity and remove Iron
    await store1.updateItemQuantity(PLAYER_ID, regolithStackId, 6);
    await store1.removeItem(PLAYER_ID, ironStackId);

    // Reload fresh store
    setActivePinia(createPinia());
    const store2 = useInventoryStore();
    await store2.initializeInventory(PLAYER_ID);

    expect(store2.items).toHaveLength(1);
    expect(store2.items[0].id).toBe('regolith');
    expect(store2.items[0].quantity).toBe(6);
    expect(store2.items[0].stackId).toBe(regolithStackId);
    expect(store2.items[0].position).toEqual({ type: 'inventory', index: 0 });

    // Setting quantity to 0 should remove the item and persist empty inventory
    await store2.updateItemQuantity(PLAYER_ID, regolithStackId, 0);
    expect(store2.items).toHaveLength(0);

    // Reload again to verify removal persisted
    setActivePinia(createPinia());
    const store3 = useInventoryStore();
    await store3.initializeInventory(PLAYER_ID);
    expect(store3.items).toHaveLength(0);
  });

  test('does not wipe loaded items when initializeInventory is called twice or concurrently', async () => {
    const store1 = useInventoryStore();
    await store1.initializeInventory(PLAYER_ID);
    await store1.addItem(PLAYER_ID, new Regolith(7));

    // Second call on already-initialized store must not wipe items
    await store1.initializeInventory(PLAYER_ID);
    expect(store1.items).toHaveLength(1);
    expect(store1.items[0].quantity).toBe(7);

    // Concurrent initialization on a fresh store must load cleanly once
    setActivePinia(createPinia());
    const store2 = useInventoryStore();
    await Promise.all([
      store2.initializeInventory(PLAYER_ID),
      store2.initializeInventory(PLAYER_ID),
    ]);
    expect(store2.items).toHaveLength(1);
    expect(store2.items[0].quantity).toBe(7);
  });

  test('does not wipe in-memory items if IndexedDB load fails', async () => {
    const store = useInventoryStore();
    store.setItems([
      {
        ...new Regolith(3).serialize(),
        stackId: 'existing-stack',
        position: { type: 'inventory', index: 0 },
      },
    ]);

    dbGetMock.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
    await store.initializeInventory(PLAYER_ID);

    expect(store.items).toHaveLength(1);
    expect(store.items[0].stackId).toBe('existing-stack');
  });

  test('handles missing playerId via currentPlayerId fallback and rejects mismatched playerId', async () => {
    const store = useInventoryStore();
    await store.initializeInventory(PLAYER_ID);

    // Missing playerId falls back to currentPlayerId and still persists
    await store.addItem('', new Regolith(2));
    expect(store.items).toHaveLength(1);
    expect(backingStore.has(PLAYER_ID)).toBe(true);

    // Mismatched playerId should not mutate active inventory or write under wrong key
    await store.addItem('other-player', new Iron(5));
    expect(store.items).toHaveLength(1);
    expect(backingStore.has('other-player')).toBe(false);
  });
});

describe('Game.getPlayerId() persistence', () => {
  const originalHref = window.location.href;

  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState({}, '', '/');
  });

  afterEach(() => {
    window.history.replaceState({}, '', originalHref);
    window.localStorage.clear();
  });

  test('generates, persists, and reuses guest playerId across refreshes when URL param is absent', () => {
    const game = new Game();
    const firstId = game.getPlayerId();
    expect(firstId).toMatch(/^guest_/);
    expect(window.localStorage.getItem(PLAYER_ID_STORAGE_KEY)).toBe(firstId);

    // Subsequent call (e.g. after page reload) returns the same playerId
    const secondId = game.getPlayerId();
    expect(secondId).toBe(firstId);
  });

  test('uses URL ?playerId= when provided and persists it to localStorage', () => {
    window.history.replaceState({}, '', '/?playerId=mars_pioneer_42');
    const game = new Game();

    const idFromUrl = game.getPlayerId();
    expect(idFromUrl).toBe('mars_pioneer_42');
    expect(window.localStorage.getItem(PLAYER_ID_STORAGE_KEY)).toBe('mars_pioneer_42');

    // Navigating back without query param still resolves the persisted ID
    window.history.replaceState({}, '', '/');
    expect(game.getPlayerId()).toBe('mars_pioneer_42');
  });
});
