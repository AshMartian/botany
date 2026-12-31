import { buildingSchema, gameSaves, inventorySchema } from '@/services/GameSaves';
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

// Explicitly seed artificial simulation state. Production checkpoints never
// stream an unguarded live snapshot into another tab's colony.
export async function seedColony() {
  const { useColonyStore } = await import('@/stores/colonyStore');
  const colony = useColonyStore();
  if (
    !(await colony.edit((data) => {
      Object.assign(data, colony.data);
    }))
  )
    throw Error(colony.message);
}

export function failRecord(key = 'terraform-colony-v1', skip = 0) {
  const put = IDBObjectStore.prototype.put;
  return vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    id
  ) {
    if (this.name === 'game-json' && id === key && skip-- === 0)
      throw new DOMException('Full', 'QuotaExceededError');
    return put.call(this, value, id);
  });
}

export async function seedProduction() {
  const { useProductionStore } = await import('@/stores/productionStore');
  await gameSaves()
    .database(inventorySchema)
    .put('player-inventories', useProductionStore().data, 'terraform-production-v1', 'production');
}
