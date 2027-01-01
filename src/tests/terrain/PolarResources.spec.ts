import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeAll, beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { useInventoryStore } from '@/stores/inventoryStore';
import { polarDepositAt } from '@/models/terrain/PolarBiome';
import { Iron } from '@/models/inventory/items';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';

const player = 'polar-harvest';
const north = { x: 2048, z: 160 };
const south = { x: 2048, z: 9080 };
beforeAll(async () => {
  const legacy = await openDB('game-inventory', 2, {
    upgrade(db) {
      db.createObjectStore('player-inventories');
    },
  });
  await legacy.put(
    'player-inventories',
    [{ ...new Iron(3).serialize(), stackId: 'legacy', position: { type: 'inventory', index: 0 } }],
    'legacy-player'
  );
  legacy.close();
});
beforeEach(async () => {
  setActivePinia(createPinia());
  const store = useInventoryStore();
  await store.initializeInventory(player);
  const db = await openDB('game-inventory', 4);
  await db.clear('polar-deposits');
  await db.delete('player-inventories', player);
  db.close();
  store.items = [];
  await store.loadPolarDeposits();
});
afterEach(() => vi.restoreAllMocks());

describe('finite polar extraction and durable inventory grants', () => {
  it.each([
    { point: north, kind: 'water_ice' as const },
    { point: south, kind: 'frozen_co2' as const },
  ])(
    'captures native vector coordinates for $kind through commit and reload',
    async ({ point, kind }) => {
      const store = useInventoryStore();
      const source = new Vector3(point.x, 0, point.z);
      const deposit = polarDepositAt(point, kind);
      const pending = store.harvestPolar(player, source, kind, 2);
      source.set(0, 0, 4608);
      expect(await pending).toEqual({ added: 2, reason: 'collected' });
      expect(polarDepositAt(point, kind, store.polarSpent).left).toBe(deposit.capacity - 2);
      expect(
        store.items.filter((item) => item.id === kind).reduce((n, item) => n + item.quantity, 0)
      ).toBe(2);
      setActivePinia(createPinia());
      const loaded = useInventoryStore();
      await loaded.initializeInventory(player);
      await loaded.loadPolarDeposits();
      expect(polarDepositAt(point, kind, loaded.polarSpent).left).toBe(deposit.capacity - 2);
      expect(
        loaded.items.filter((item) => item.id === kind).reduce((n, item) => n + item.quantity, 0)
      ).toBe(2);
    }
  );

  it('upgrades old inventories without losing their items', async () => {
    setActivePinia(createPinia());
    const store = useInventoryStore();
    await store.initializeInventory('legacy-player');
    await expect(openDB('game-inventory', 3)).rejects.toMatchObject({ name: 'VersionError' });
    expect(store.items.find((item) => item.id === 'iron')?.quantity).toBe(3);
  });

  it('exhausts a finite stock exactly and preserves independent H2O/CO2 stocks after reload', async () => {
    const store = useInventoryStore();
    const deposit = polarDepositAt(south, 'frozen_co2');
    expect((await store.harvestPolar(player, south, 'water_ice')).reason).toBe('covered');
    const result = await store.harvestPolar(player, south, 'frozen_co2', deposit.capacity + 10);
    expect(result.added).toBe(deposit.capacity);
    expect((await store.harvestPolar(player, south, 'frozen_co2')).added).toBe(0);
    expect(polarDepositAt(south, 'water_ice', store.polarSpent).left).toBeGreaterThan(0);
    setActivePinia(createPinia());
    const reloaded = useInventoryStore();
    await reloaded.initializeInventory(player);
    await reloaded.loadPolarDeposits();
    expect(polarDepositAt(south, 'frozen_co2', reloaded.polarSpent).left).toBe(0);
    expect(
      reloaded.items
        .filter((item) => item.id === 'frozen_co2')
        .reduce((n, item) => n + item.quantity, 0)
    ).toBe(deposit.capacity);
  });

  it('leaves stocks unchanged when inventory is full, identity is wrong or amount is invalid', async () => {
    const store = useInventoryStore();
    store.maxInventorySize = 1;
    expect(await store.addItem(player, new Iron(1))).toBe(1);
    const deposit = polarDepositAt(north, 'water_ice');
    expect((await store.harvestPolar(player, north, 'water_ice')).added).toBe(0);
    expect((await store.harvestPolar('wrong-player', north, 'water_ice')).added).toBe(0);
    expect((await store.harvestPolar(player, north, 'water_ice', -2)).added).toBe(0);
    expect(polarDepositAt(north, 'water_ice', store.polarSpent).left).toBe(deposit.capacity);
  });

  it('atomically rolls back inventory and depletion when saving the deposit fails', async () => {
    const store = useInventoryStore();
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      value,
      key
    ) {
      if (this.name === 'polar-deposits')
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      return put.call(this, value, key);
    });
    const result = await store.harvestPolar(player, north, 'water_ice');
    expect(result.added).toBe(0);
    expect(store.items).toHaveLength(0);
    const db = await openDB('game-inventory', 4);
    expect(await db.get('player-inventories', player)).toBeUndefined();
    expect(await db.get('polar-deposits', polarDepositAt(north, 'water_ice').key)).toBeUndefined();
    db.close();
  });

  it('serializes competing harvesters so two players cannot mine the same stock twice', async () => {
    const a = useInventoryStore();
    const b = useInventoryStore(createPinia());
    await b.initializeInventory('other-harvester');
    const capacity = polarDepositAt(north, 'water_ice').capacity;
    const grants = await Promise.all([
      a.harvestPolar(player, north, 'water_ice', capacity),
      b.harvestPolar('other-harvester', north, 'water_ice', capacity),
    ]);
    expect(grants.reduce((total, result) => total + result.added, 0)).toBe(capacity);
  });
});
