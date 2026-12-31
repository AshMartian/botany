import { buildingSchema, gameSaves } from '@/services/GameSaves';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { IDBFactory } from 'fake-indexeddb';
import { openDB } from 'idb';
import { beforeEach, afterEach, vi } from 'vitest';
import type { InventoryItemWithPosition } from '@/stores/inventoryStore';

export function freshStorage() {
  beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });
}

export function observeWrites(check: (database: string, store: string) => void) {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key
  ) {
    check(this.transaction.db.name, this.name);
    return put.call(this, value, key);
  });
}

export async function savedInventory(
  player: string
): Promise<InventoryItemWithPosition[] | undefined> {
  const db = await openDB('game-inventory');
  try {
    return await db.get('player-inventories', player);
  } finally {
    db.close();
  }
}

// Seed fixtures through the real host. Irrigation and anchor patches require
// existing structures and cannot be used to simulate placement.
export async function seedSites(sites: PlacedBuildingData[]) {
  await gameSaves()
    .database(buildingSchema)
    .transaction(async (tx) => {
      for (const site of sites) await tx.objectStore('placed-structures').put(site);
    });
}
