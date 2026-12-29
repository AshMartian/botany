import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { Regolith, Water } from '@/models/inventory/items';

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
  await inventory.addItem('production-console', new Regolith(15));
  expect(await production.transfer('b', 'regolith', 15, 'deposit')).toBe(true);
  await inventory.addItem('production-console', new Water(1));
  expect(await production.transfer('b', 'water', 1, 'deposit')).toBe(true);
  expect(inventory.items).toEqual([]);
  expect(await production.configureProcessor('b', 'refine_iron', 1)).toBe(false);
  expect(production.message).toContain('Refinery');
  expect(production.data.units.b.stock).toMatchObject({ regolith: 15, water: 1 });
  expect(await production.transfer('b', 'regolith', 15, 'withdraw')).toBe(true);
  expect(await production.transfer('b', 'water', 1, 'withdraw')).toBe(true);
  useBuildingStore().placedBuildings.push({
    ...useBuildingStore().placedBuildings[0],
    id: 'refinery',
    blueprintId: 'refinery_01',
    position: { x: 6, y: 0, z: 0 },
  });
  expect(await production.transfer('refinery', 'regolith', 15, 'deposit')).toBe(true);
  expect(await production.transfer('refinery', 'water', 1, 'deposit')).toBe(true);
  expect(
    await production.configureRefinery('refinery', { auto: false }, { goal: 'iron', batches: 1 })
  ).toBe(true);
  for (let i = 0; i < 20; i++) await production.tick();
  expect(production.data.units.refinery.stock.iron).toBe(1);
  expect(production.canDismantle('refinery')).toBe(false);
  expect(await production.load()).toBe(true);
  expect(await production.transfer('refinery', 'iron', 1, 'withdraw')).toBe(true);
  expect(inventory.items[0].id).toBe('iron');
  expect(inventory.items[0].quantity).toBe(1);
  expect(production.canDismantle('refinery')).toBe(true);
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

it('protects active road stops, manual route and cargo until the vehicle exits the carriageway', async () => {
  const p = useProductionStore(),
    b = useBuildingStore();
  await p.load();
  for (const [id, blueprintId] of [
    ['rig', 'hauler_01'],
    ['depot', 'storage_depot_01'],
  ])
    b.placedBuildings.push({ ...b.placedBuildings[0], id, blueprintId });
  expect(await p.configureRoute('rig', 'b', 'depot', 'iron')).toBe(true);
  await p.transact(({ production }) => {
    const point = { x: 0, y: 0, z: 0, lane: true as const };
    production.units.rig.motion = {
      version: 1,
      phase: 'to-source',
      position: point,
      heading: 0,
      odometer: 1,
      dockSeconds: 2,
      path: [point, { ...point, x: 4 }],
      waypoint: 1,
    };
    return '';
  });
  expect(p.canDismantle('depot')).toBe(false);
  expect(p.canDismantle('b')).toBe(false);
  expect(await p.setAutopilot('rig', true)).toBe(false);
  expect(p.message).toMatch(/road/);
  expect(await p.configureRoute('rig', 'depot', 'b', 'iron')).toBe(false);
  await p.transact(({ production }) => {
    production.units.rig.cargo = { itemId: 'iron', quantity: 2, remaining: 0 };
    return '';
  });
  expect(await p.transfer('rig', 'iron', 2, 'withdraw')).toBe(false);
  expect(p.data.units.rig.cargo?.quantity).toBe(2);
  await p.transact(({ production }) => {
    const truck = production.units.rig;
    if (truck.motion) truck.motion.waypoint = truck.motion.path.length;
    return '';
  });
  expect(await p.transfer('rig', 'iron', 2, 'withdraw')).toBe(true);
  expect(p.canDismantle('depot')).toBe(true);
  expect(await p.setAutopilot('rig', true)).toBe(true);
  expect(await p.load()).toBe(true);
  expect(p.data.units.rig.manualRoute?.destinationId).toBe('depot');
  expect(await p.setAutopilot('rig', false)).toBe(true);
  expect(p.data.units.rig.destinationId).toBe('depot');
});

it('transfers only the requested pack stack and rejects stale or oversized stack requests', async () => {
  const production = useProductionStore(), inventory = useInventoryStore();
  await production.load();
  await inventory.addItem('production-console', new Regolith(25));
  const first = inventory.items[0], second = inventory.items[1];
  expect(second).toBeTruthy();
  const original = inventory.items.map((item) => ({ id: item.stackId, quantity: item.quantity }));
  expect(await production.transfer('b', 'regolith', second.quantity + 1, 'deposit', undefined, second.stackId)).toBe(false);
  expect(inventory.items.map((item) => ({ id: item.stackId, quantity: item.quantity }))).toEqual(original);
  expect(await production.transfer('b', 'regolith', 1, 'deposit', undefined, second.stackId)).toBe(true);
  expect(inventory.items.find((item) => item.stackId === first.stackId)?.quantity).toBe(first.quantity);
  expect(inventory.items.find((item) => item.stackId === second.stackId)?.quantity).toBe(second.quantity - 1);
  expect(production.data.units.b.stock.regolith).toBe(1);
});
