import { savedRecord } from '@/services/GameRecords';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { setActivePinia, createPinia } from 'pinia';
import { useInventoryStore } from '@/stores/inventoryStore';
import { Regolith, Iron } from '@/models/inventory/items';
import Game, { PLAYER_ID_STORAGE_KEY } from '@/models/Game';

import { freshStorage, savedInventory, observeWrites } from '@/tests/persistence/gameStorage';
freshStorage();

vi.mock('@babylonjs/inspector', () => ({}));

describe('Inventory Persistence across reloads', () => {
  const PLAYER_ID = 'player-persist-1';

  beforeEach(() => {
    setActivePinia(createPinia());
  });

  test('stack splits are atomic, reject full packs and recombine through the same move action', async () => {
    const pack = useInventoryStore();
    await pack.initializeInventory(PLAYER_ID);
    await pack.addItem(PLAYER_ID, new Iron(5));
    const id = pack.items[0].stackId;
    const dbPutMock = vi.fn();
    observeWrites((_, store) => {
      if (store === 'player-inventories') dbPutMock();
    });
    pack.maxInventorySize = 1;
    expect(await pack.splitStack(PLAYER_ID, id)).toBe(false);
    expect(dbPutMock).not.toHaveBeenCalled();
    pack.maxInventorySize = 2;
    dbPutMock.mockImplementationOnce(() => {
      throw new Error('Storage unavailable');
    });
    expect(await pack.splitStack(PLAYER_ID, id)).toBe(false);
    expect(pack.items.map((i) => i.quantity)).toEqual([5]);
    dbPutMock.mockClear();
    expect(await pack.splitStack(PLAYER_ID, id)).toBe(true);
    expect(dbPutMock).toHaveBeenCalledTimes(1);
    expect(pack.items.map((i) => i.quantity)).toEqual([3, 2]);
    setActivePinia(createPinia());
    const reloaded = useInventoryStore();
    await reloaded.initializeInventory(PLAYER_ID);
    expect(reloaded.items.map((i) => i.quantity)).toEqual([3, 2]);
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

    vi.spyOn(IDBObjectStore.prototype, 'openCursor').mockImplementationOnce(() => {
      throw Error('IndexedDB unavailable');
    });
    await expect(store.initializeInventory(PLAYER_ID)).rejects.toThrow('IndexedDB unavailable');
    expect(store.isInitialized).toBe(false);

    expect(store.items).toHaveLength(1);
    expect(store.items[0].stackId).toBe('existing-stack');
  });

  test('handles missing playerId via currentPlayerId fallback and rejects mismatched playerId', async () => {
    const store = useInventoryStore();
    await store.initializeInventory(PLAYER_ID);

    // Missing playerId falls back to currentPlayerId and still persists
    await store.addItem('', new Regolith(2));
    expect(store.items).toHaveLength(1);
    expect(await savedInventory(PLAYER_ID)).toHaveLength(1);

    // Mismatched playerId should not mutate active inventory or write under wrong key
    await store.addItem('other-player', new Iron(5));
    expect(store.items).toHaveLength(1);
    expect(await savedInventory('other-player')).toBeUndefined();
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

  test('generates, persists, and reuses guest playerId across refreshes when URL param is absent', async () => {
    const game = new Game();
    const firstId = await game.getPlayerId();
    expect(firstId).toMatch(/^guest_/);
    expect(savedRecord(PLAYER_ID_STORAGE_KEY)).toBe(firstId);

    // Subsequent call (e.g. after page reload) returns the same playerId
    const secondId = await game.getPlayerId();
    expect(secondId).toBe(firstId);
  });

  test('uses URL ?playerId= when provided and persists it to the worker store', async () => {
    window.history.replaceState({}, '', '/?playerId=mars_pioneer_42');
    const game = new Game();

    const idFromUrl = await game.getPlayerId();
    expect(idFromUrl).toBe('mars_pioneer_42');
    expect(savedRecord(PLAYER_ID_STORAGE_KEY)).toBe('mars_pioneer_42');

    // Navigating back without query param still resolves the persisted ID
    window.history.replaceState({}, '', '/');
    expect(await game.getPlayerId()).toBe('mars_pioneer_42');
  });
});

test('other-client pickups survive a stale full-pack plan and the next queued grant', async () => {
  const first = useInventoryStore(createPinia()),
    second = useInventoryStore(createPinia());
  await first.addItem('shared', new Iron(3));
  await second.initializeInventory('shared');
  await first.addItem('shared', new Iron(2));
  expect(await second.commitItems('shared', [])).toBe(false);
  await second.addItem('shared', new Iron(1));
  expect(await savedInventory('shared')).toMatchObject([{ quantity: 5 }, { quantity: 1 }]);
});

test('legacy identities are stable, unsupported and undefined rows do not become empty packs', async () => {
  const pack = useInventoryStore(createPinia());
  await pack.initializeInventory('fresh');
  const { openDB } = await import('idb');
  const db = await openDB('game-inventory');
  await db.put('player-inventories', [new Iron(2).serialize()], 'legacy');
  await pack.initializeInventory('legacy');
  const id = pack.items[0].stackId;
  await pack.forceRefreshInventory('legacy');
  expect(pack.items[0].stackId).toBe(id);
  for (const invalid of [undefined, null, {}, [{}]]) {
    await db.put('player-inventories', invalid, 'broken');
    await expect(pack.initializeInventory('broken')).rejects.toThrow();
    expect(pack.currentPlayerId).toBe('legacy');
    expect(pack.items[0].stackId).toBe(id);
    expect(await db.get('player-inventories', 'broken')).toEqual(invalid);
  }
  db.close();
});

test('a stale plan cannot undo a metadata-only edit', async () => {
  const first = useInventoryStore(createPinia()),
    second = useInventoryStore(createPinia());
  await first.addItem('shared', new Iron(3));
  await second.initializeInventory('shared');
  const stack = first.items[0];
  expect(await first.commitItems('shared', [{ ...stack, name: 'updated' }])).toBe(true);
  expect(await second.commitItems('shared', [])).toBe(false);
  expect(await savedInventory('shared')).toMatchObject([{ quantity: 3, name: 'updated' }]);
});
