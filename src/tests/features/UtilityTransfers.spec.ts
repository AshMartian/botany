import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUtilityStore } from '@/stores/utilityStore';
import { productionItem } from '@/models/machines/Production';
import { routeWater } from '@/models/machines/Irrigation';
const tank = {
  id: 'tank',
  blueprintId: 'water_tank_01',
  position: { x: 6, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'utility',
};
async function load() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('utility');
  await useInventoryStore().initializeInventory('utility');
  useBuildingStore().placedBuildings = [tank];
  await useProductionStore().load();
}
beforeEach(async () => {
  localStorage.clear();
  await load();
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'utility');
  db.close();
  useInventoryStore().items = [];
  await useProductionStore().load();
  await useInventoryStore().addItem('utility', productionItem('water', 5));
});
const bottles = () =>
  useInventoryStore()
    .items.filter((i) => i.id === 'water')
    .reduce((n, i) => n + i.quantity, 0);
it('converts bottles and utility water with a conserved one-item-per-litre balance', async () => {
  const u = useUtilityStore(),
    c = useColonyStore();
  expect(await u.transfer('tank', 'fill', 3)).toBe(true);
  expect(c.data.stored.tank).toBe(3);
  expect(bottles()).toBe(2);
  expect(await u.transfer('tank', 'bottle', 2)).toBe(true);
  expect(c.data.stored.tank).toBe(1);
  expect(bottles()).toBe(4);
});
it('recovers a paid refill after a local-save failure and reload without duplicating bottles', async () => {
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  try {
    expect(await useUtilityStore().transfer('tank', 'fill', 2)).toBe(false);
    expect(bottles()).toBe(3);
  } finally {
    write.mockRestore();
  }
  await load();
  await useUtilityStore().reconcile();
  await useUtilityStore().reconcile();
  expect(useColonyStore().data.stored.tank).toBe(2);
  expect(bottles()).toBe(3);
});
it('does not duplicate an outgoing bottle grant if its local receipt cannot be saved', async () => {
  const c = useColonyStore();
  c.data.stored.tank = 3;
  c.save();
  const original = Storage.prototype.setItem;
  let writes = 0;
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
    this: Storage,
    k,
    v
  ) {
    if (writes++ === 0) return original.call(this, k, v);
    throw new Error('full');
  });
  try {
    expect(await useUtilityStore().transfer('tank', 'bottle', 2)).toBe(false);
    expect(bottles()).toBe(7);
  } finally {
    write.mockRestore();
  }
  await load();
  await useUtilityStore().reconcile();
  expect(bottles()).toBe(7);
  expect(useColonyStore().data.stored.tank).toBe(1);
  expect(useColonyStore().data.waterOutbox).toEqual({});
});
it('holds reserved bottles under inventory backpressure and can refund a failed refill once', async () => {
  const c = useColonyStore();
  c.data.stored.tank = 2;
  useInventoryStore().items[0].maxStackSize = 5;
  await useInventoryStore().commitItems('utility', useInventoryStore().items);
  useInventoryStore().maxInventorySize = 0;
  expect(await useUtilityStore().transfer('tank', 'bottle', 1)).toBe(false);
  expect(c.data.stored.tank).toBe(1);
  expect(Object.keys(c.data.waterOutbox)).toHaveLength(1);
  useInventoryStore().maxInventorySize = 81;
  await useUtilityStore().reconcile();
  expect(bottles()).toBe(6);
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  try {
    await useUtilityStore().transfer('tank', 'fill', 2);
  } finally {
    write.mockRestore();
  }
  const id = Object.keys(useProductionStore().data.waterCredits!)[0];
  expect(await useUtilityStore().refund(id)).toBe(true);
  expect(await useUtilityStore().refund(id)).toBe(false);
  expect(bottles()).toBe(6);
});
it('reserves fill capacity without making pending water available to irrigation', () => {
  const sites = [
    { id: 'pump', blueprintId: 'water_extractor_01', position: { x: 0, y: 0, z: 0 } },
    tank,
  ];
  const routes = routeWater(sites, {}, 1, {}, { tank: 22 }, 1, true, {}, undefined, { tank: 2 });
  expect(routes.get('pump')?.drawn).toBe(0);
  expect(routes.get('tank')?.storedDelta).toBe(0);
});

it('keeps the utility gate locked until an outgoing durable delivery finishes', async () => {
  const c = useColonyStore(),
    p = useProductionStore(),
    u = useUtilityStore();
  c.data.stored.tank = 2;
  c.save();
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  const original = p.transact.bind(p);
  const transaction = vi.spyOn(p, 'transact').mockImplementation(async (operation, quiet) => {
    await blocked;
    return original(operation, quiet);
  });
  try {
    const sending = u.transfer('tank', 'bottle', 1);
    await vi.waitFor(() => expect(transaction).toHaveBeenCalledTimes(1));
    expect(u.busy).toBe(true);
    expect(c.busy).toBe(true);
    await u.reconcile();
    expect(transaction).toHaveBeenCalledTimes(1);
    release();
    expect(await sending).toBe(true);
    expect(bottles()).toBe(6);
    expect(u.busy).toBe(false);
  } finally {
    release();
    transaction.mockRestore();
  }
});
