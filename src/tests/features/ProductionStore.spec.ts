import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { Regolith } from '@/models/inventory/items';

beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('production-console');
  const inventory = useInventoryStore();
  await inventory.initializeInventory('production-console');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'production-console');
  db.close();
  inventory.items = [];
  useBuildingStore().placedBuildings.push({
    id: 'b',
    blueprintId: 'replicator_01',
    anchorVersion: 2,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'production-console',
  });
});
it('funds and runs a job through normal inventory transfers, then restores and collects the result', async () => {
  const production = useProductionStore(),
    inventory = useInventoryStore();
  expect(await production.load()).toBe(true);
  await inventory.addItem('production-console', new Regolith(3));
  expect(await production.transfer('b', 'regolith', 3, 'deposit')).toBe(true);
  expect(inventory.items).toEqual([]);
  expect(await production.configureProcessor('b', 'refine_iron', 1)).toBe(true);
  for (let i = 0; i < 20; i++) await production.tick();
  expect(production.data.units.b.stock.iron).toBe(1);
  expect(production.canDismantle('b')).toBe(false);
  expect(await production.load()).toBe(true);
  expect(await production.transfer('b', 'iron', 1, 'withdraw')).toBe(true);
  expect(inventory.items[0].id).toBe('iron');
  expect(inventory.items[0].quantity).toBe(1);
  expect(production.canDismantle('b')).toBe(true);
});
it('rejects unavailable stock and full inventories without losing buffered output', async () => {
  const production = useProductionStore(),
    inventory = useInventoryStore();
  await production.load();
  expect(await production.transfer('b', 'regolith', 1, 'deposit')).toBe(false);
  await inventory.addItem('production-console', new Regolith(3));
  await production.transfer('b', 'regolith', 3, 'deposit');
  inventory.maxInventorySize = 0;
  expect(await production.transfer('b', 'regolith', 3, 'withdraw')).toBe(false);
  expect(production.data.units.b.stock.regolith).toBe(3);
});
it('recovers stranded rover cargo atomically and protects endpoints while cargo is in transit', async () => {
  const production = useProductionStore(),
    buildings = useBuildingStore();
  await production.load();
  buildings.placedBuildings.push({
    id: 'd',
    blueprintId: 'hauler_01',
    position: { x: 5, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'production-console',
  });
  await production.transact(({ production: data }) => {
    data.units.d = {
      stock: {},
      batches: 0,
      progress: 0,
      sourceId: 'b',
      destinationId: 'removed',
      itemId: 'iron',
      cargo: { itemId: 'iron', quantity: 4, remaining: 10 },
    };
    return '';
  });
  expect(production.canDismantle('b')).toBe(false);
  expect(await production.transfer('d', 'iron', 4, 'withdraw')).toBe(true);
  expect(useInventoryStore().items.find((item) => item.id === 'iron')?.quantity).toBe(4);
  expect(production.data.units.d.cargo).toBeUndefined();
  expect(production.canDismantle('d')).toBe(true);
});
it('keeps transfers locked until every queued production transaction finishes', async () => {
  const production = useProductionStore();
  await production.load();
  const first = production.transact(() => 'first');
  const second = production.transact(() => 'second');
  await first;
  expect(production.busy).toBe(true);
  await second;
  expect(production.busy).toBe(false);
});
