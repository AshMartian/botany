import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { payConstructionMaterials } from '@/models/machines/MaterialAccess';
import { unitFor } from '@/models/machines/Production';
const player = 'http-live-recovery';
const zone = {
  id: 'http-source',
  blueprintId: 'storage_depot_01',
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: player,
};
const placed = {
  ...zone,
  id: 'http-paid-building',
  blueprintId: 'replicator_01',
};
beforeEach(async () => {
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: undefined,
  });
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.clear('player-inventories');
  await db.clear('polar-deposits');
  db.close();
  useInventoryStore().items = [];
  await useProductionStore().load();
  await useProductionStore().transact(({ production }) => {
    unitFor(production, zone.id).stock.regolith = 10;
    return '';
  });
  const buildings = await openDB('game-buildings', 2, {
    upgrade(db) {
      if (!db.objectStoreNames.contains('placed-structures'))
        db.createObjectStore('placed-structures', { keyPath: 'id' });
    },
  });
  await buildings.clear('placed-structures');
  await buildings.put('placed-structures', zone);
  buildings.close();
  useBuildingStore().placedBuildings = [zone];
});
async function quantity() {
  const db = await openDB('game-inventory');
  const saved = await db.get('player-inventories', 'terraform-production-v1');
  db.close();
  return saved.units[zone.id].stock.regolith;
}
it('another same-player client cannot recover a live payment while its durable building write is gated', async () => {
  const inventoryA = useInventoryStore(),
    materialsA = useMaterialStore();
  let unlock!: () => void, notifyPaid!: () => void;
  const gate = new Promise<void>((r) => (unlock = r)),
    paid = new Promise<void>((r) => (notifyPaid = r));
  const a = materialsA.constructionLock(player, () =>
    inventoryA.withExclusiveProductionAccess(player, async (commit) => {
      const debit = await commit((draft) => {
        payConstructionMaterials(draft, { Regolith: 3 }, [zone], {
          id: placed.id,
          playerId: player,
        });
        return '';
      });
      if (!debit.success) throw Error(debit.message);
      notifyPaid();
      await gate;
      const buildings = await openDB('game-buildings');
      await buildings.put('placed-structures', placed);
      buildings.close();
      return commit((draft) => {
        delete draft.constructionPayments?.[placed.id];
        return '';
      });
    })
  );
  await paid;
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  // The second client's inventory commands now also queue behind
  // ownership. Start recovery directly while the first command is gated.
  useBuildingStore().placedBuildings = [zone];
  let finished = false,
    existsCalls = 0;
  const b = useMaterialStore()
    .recoverConstructionPayments(player, async (id) => {
      existsCalls++;
      const db = await openDB('game-buildings');
      const found = await db.get('placed-structures', id);
      db.close();
      return !!found;
    })
    .then((result) => {
      finished = true;
      return result;
    });
  try {
    await new Promise((r) => setTimeout(r, 50));
    expect(finished, 'recovery must wait for the live owner').toBe(false);
    expect(existsCalls, 'building existence must not be tested while live persist is pending').toBe(
      0
    );
    expect(await quantity()).toBe(7);
  } finally {
    unlock();
    await Promise.all([a, b]);
  }
  expect(await quantity()).toBe(7);
  const buildings = await openDB('game-buildings');
  expect(await buildings.get('placed-structures', placed.id)).toBeTruthy();
  buildings.close();
});
