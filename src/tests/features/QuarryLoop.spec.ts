// Durable command loops run alongside terrain cases during local release.
// Allow storage latency while retaining every bounded simulation and assertion.
import { freshStorage, seedSites } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { Vector3 } from '@babylonjs/core';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it } from 'vitest';
import WorldManager from '@/models/terrain/WorldManager';
import {
  groundDeposit,
  restoreProduction,
  unitFor,
  type ProductionNavigation,
} from '@/models/machines/Production';
import { orderFor, SCAN_SECONDS } from '@/models/machines/QuarryOrders';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useQuarryStore } from '@/stores/quarryStore';
import { quarryReplacement } from '@/stores/quarryDeployment';

freshStorage();
const player = 'replacement-pilot';
let strokes = 0;
const ground: ProductionNavigation = {
  engineOrigin: { x: 0, z: 0 },
  ground: { sample: () => 3, obstacles: [] },
  excavate: () => !!++strokes,
};
function site(id: string, blueprintId: string, x: number, z: number) {
  const point = { x: 606 + x, y: 3, z: 606 + z };
  return {
    id,
    blueprintId,
    position: point,
    globalPosition: point,
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: player,
  };
}
const first = site('mine', 'excavator_01', 0, 0);
const sites = [
  first,
  site('truck', 'hauler_01', 14, 10),
  site('depot', 'storage_depot_01', 28, 0),
  site('power', 'solar_array_01', 16, -22),
  site('pad', 'rover_pad_01', -12, 16),
];
const tick = () => useProductionStore().tick(() => ground);
const data = () => useProductionStore().data;
const stock = () => data().units.depot.stock;
function required<T>(value: T | undefined): T {
  if (value === undefined) throw Error('Expected a saved quarry record');
  return value;
}
const order = () => required(data().quarries).orders[0];
const plan = () => useQuarryStore();
async function advance(seconds: number, until = () => false) {
  for (let n = 0; n < seconds && !until(); n++) await tick();
}
async function load() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  await useBuildingStore().initializeBuildingStore();
  expect(await useProductionStore().load()).toBe(true);
}
beforeEach(async () => {
  localStorage.clear();
  strokes = 0;
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
  await load();
  const inventory = await openDB('game-inventory');
  await inventory.clear('player-inventories');
  await inventory.clear('polar-deposits');
  inventory.close();
  useInventoryStore().items = [];
  const db = await openDB('game-buildings');
  await db.clear('placed-structures');
  for (const s of sites) await db.put('placed-structures', s);
  db.close();
  useBuildingStore().placedBuildings = structuredClone(sites);
  const production = useProductionStore();
  await production.transact(({ production: p }) => {
    // Existing working quarry with three strokes left. All later deposits are fresh.
    const cell = groundDeposit(first, p.groundSpent);
    p.groundSpent[cell.key] = cell.capacity - 3;
    (p.groundCapacity ??= {})[cell.key] = cell.capacity;
    unitFor(p, 'depot').stock = { iron: 9, wire: 6, regolith: 6 };
    return '';
  });
  await production.configureRoute('truck', 'mine', 'depot', 'regolith');
});

it('proves the first delivery, then scouts, pays for and serves the next site unattended within the approved limit', async () => {
  expect(await plan().configure('mine', ['truck'], 1)).toBe(false);
  expect(await plan().configure('mine', ['truck'], 0)).toBe(true);
  await advance(SCAN_SECONDS);
  expect(order().candidate?.left, order().hold).toBe(360);
  expect(await plan().dispatch('mine', false, ground)).toBe(false);
  const firstProposal = required(order().candidate).key;
  await plan().rescan('mine');
  await advance(SCAN_SECONDS);
  expect(required(order().candidate).key).not.toBe(firstProposal);
  await advance(120);
  expect(quarryReplacement('mine')).toBeUndefined();
  expect(stock()).toMatchObject({ iron: 9, wire: 6, regolith: 9 });
  expect(strokes).toBe(3);
  await load();
  expect(await plan().dispatch('mine', false, ground), plan().message).toBe(true);
  const second = required(quarryReplacement('mine'));
  expect(second.paidMaterials).toEqual({ Iron: 3, Wire: 2, Regolith: 2 });
  expect(useMachineStore().isMachineEnabled('mine')).toBe(false);
  expect(stock()).toMatchObject({ iron: 6, wire: 4, regolith: 7 });
  expect(await plan().configure(second.id, ['truck'], 1)).toBe(false);
  await load();
  await advance(200, () => !!data().quarries?.proven);
  expect(data().quarries?.proven, JSON.stringify(data().units.truck)).toBe(true);
  expect(data().units.truck.sourceId).toBe(second.id);
  expect(stock().regolith).toBeGreaterThan(7);
  expect(await plan().configure(second.id, ['truck'], 1), plan().message).toBe(true);
  await load();
  expect(order().budget).toBe(1);
  const secondCell = groundDeposit(second, {}).key;
  // Skip the already-tested middle of the production run, preserving the last two real strokes.
  await useProductionStore().transact(({ production: p }) => {
    p.groundSpent[secondCell] = 358;
    return '';
  });
  await useMachineStore().toggleMachineEnabled('pad');
  await advance(120);
  expect(data().groundSpent[secondCell]).toBe(360);
  expect(order().hold).toContain('Service Depot');
  expect(quarryReplacement(second.id)).toBeUndefined();
  await useMachineStore().toggleMachineEnabled('pad');
  await advance(70, () => !!quarryReplacement(second.id));
  const third = required(quarryReplacement(second.id));
  expect(third, order().hold).toBeDefined();
  expect(order().sourceId).toBe(third.id);
  expect(order().budget).toBe(0);
  const before = data().hauled;
  await advance(200, () => data().hauled > before);
  expect(data().units.truck.sourceId).toBe(third.id);
  expect(data().units.truck.destinationId).toBe('depot');
  expect(stock().iron).toBe(3);
  expect(stock().wire).toBe(2);
  expect(stock().regolith).toBe(6 + data().hauled - 4);
  expect(data().hauled).toBeGreaterThan(before);
  expect(data().quarryFreight?.length ?? 0).toBe(0);
  await useProductionStore().transact(({ production: p }) => {
    p.groundSpent[required(orderFor(p, third.id)).key] = 359;
    return '';
  });
  await advance(100);
  expect(order().candidate).toBeDefined();
  expect(quarryReplacement(third.id)).toBeUndefined();
  expect(stock().iron).toBe(3);
}, 30_000);

it('keeps pre-existing saves manual, blocks changed orders and refuses tampered automation', async () => {
  await advance(60);
  expect(data().quarries).toBeUndefined();
  expect(await plan().configure('mine', ['truck'], 0)).toBe(true);
  await advance(SCAN_SECONDS);
  const copy = JSON.parse(JSON.stringify(data()));
  copy.quarries.orders[0].budget = 42;
  const restored = restoreProduction(copy);
  expect(restored.quarries).toBeUndefined();
  expect(restored.groundSpent).toEqual(data().groundSpent);
  await useProductionStore().configureRoute('truck', 'depot', 'mine', 'regolith');
  expect(await plan().dispatch('mine', false, ground)).toBe(false);
  expect(stock().iron).toBe(9);
  expect(quarryReplacement('mine')).toBeUndefined();
  await plan().configure('mine', [], 0);
  await load();
  expect(order()).toBeUndefined();
}, 30_000);

it('revokes a queued pickup change during a loaded trip, including after restart', async () => {
  expect(await plan().configure('mine', ['truck'], 0)).toBe(true);
  await advance(
    120,
    () =>
      data().groundSpent[order().key] === 360 &&
      !!data().units.truck?.cargo &&
      !data().units.mine.stock.regolith
  );
  const loadBefore = { ...data().units.truck.cargo };
  expect(loadBefore.quantity).toBeGreaterThan(0);
  expect(await plan().dispatch('mine', false, ground), plan().message).toBe(true);
  const replacement = order().sourceId;
  expect(data().quarryFreight?.[0].phase).toBe('waiting');
  // One scene still holds the previous building list until reloaded.
  useBuildingStore().placedBuildings = structuredClone(sites);
  await tick();
  await load();
  expect(order().sourceId).toBe(replacement);
  expect(data().quarryFreight?.[0].phase).toBe('waiting');
  expect(await plan().configure(replacement, [], 0)).toBe(true);
  await load();
  expect(data().units.truck.cargo).toMatchObject(loadBefore);
  await advance(100);
  expect(stock().regolith).toBe(7);
  expect(data().units.truck.sourceId).toBe('mine');
  expect(data().quarries?.proven).toBeUndefined();
  expect(data().quarryFreight?.length ?? 0).toBe(0);
  expect(quarryReplacement('mine')?.id).toBe(replacement);
}, 30_000);

it('preserves the survey timer across permission changes and allows immediate revocation with a changed route', async () => {
  await useProductionStore().transact(({ production: p }) => {
    p.quarries = { proven: true, orders: [] };
    return '';
  });
  await plan().configure('mine', ['truck'], 1);
  await tick();
  expect(order().wait).toBe(SCAN_SECONDS - 1);
  await plan().configure('mine', ['truck'], 0);
  await plan().configure('mine', ['truck'], 2);
  expect(order().wait).toBe(SCAN_SECONDS - 1);
  await useProductionStore().configureRoute('truck', 'depot', 'mine', 'regolith');
  expect(await plan().configure('mine', ['truck'], 0)).toBe(true);
  expect(order().budget).toBe(0);
  await advance(70);
  expect(quarryReplacement('mine')).toBeUndefined();
  expect(stock().iron).toBe(9);
}, 30_000);

// Up to 11,000 acknowledged production ticks through the real worker protocol.
it('mines the entire 360-unit successor and automatically spends iron refined by its own delivery line', async () => {
  const buildings = useBuildingStore();
  buildings.placedBuildings.push(
    site('smelter', 'refinery_01', 40, 0),
    site('power2', 'solar_array_01', 40, -20)
  );
  await seedSites(
    buildings.placedBuildings.filter((site) => ['smelter', 'power2'].includes(site.id))
  );
  const production = useProductionStore();
  expect(
    await production.transact(({ production: p }) => {
      p.units.depot.stock = { iron: 3, wire: 4, regolith: 4 };
      const mill = unitFor(p, 'smelter');
      // A mixed return belt clears every finished metal from the refinery.
      // A finite water supply keeps this a fully accounted, unattended loop.
      mill.stock.water = 30;
      const belt = {
        kind: 'belt' as const,
        sections: 2,
        fast: false,
        paused: false,
        bends: [],
        progress: 0,
      };
      p.lines = [
        { ...belt, id: 'feed', from: 'depot', to: 'smelter', item: 'regolith', reserve: 4 },
        {
          ...belt,
          id: 'return',
          from: 'smelter',
          to: 'depot',
          item: 'iron',
          auto: true,
          reserve: 0,
        },
      ];
      return '';
    })
  ).toBe(true);
  await plan().configure('mine', ['truck'], 0);
  await advance(
    120,
    () =>
      data().groundSpent[order().key] === 360 &&
      !!data().units.truck?.cargo &&
      !data().units.mine.stock.regolith
  );
  expect(await plan().dispatch('mine', false, ground), plan().message).toBe(true);
  const successor = order().sourceId;
  const key = order().key;
  expect(stock().iron).toBe(0);
  await advance(200, () => !!data().quarries?.proven);
  expect(await plan().configure(successor, ['truck'], 1)).toBe(true);
  let seconds = 0,
    scoutedAt = -1;
  for (; seconds < 11000 && !quarryReplacement(successor); seconds++) {
    await tick();
    if (order().candidate && scoutedAt === -1) scoutedAt = data().groundSpent[key];
  }
  expect(data().groundSpent[key], JSON.stringify(data().units.truck)).toBe(360);
  expect(scoutedAt).toBeGreaterThanOrEqual(288);
  expect(scoutedAt).toBeLessThan(300);
  const next = quarryReplacement(successor);
  expect(next, order().hold).toBeDefined();
  await advance(300, () => !data().quarryFreight?.length);
  expect(data().units.truck.sourceId).toBe(required(next).id);
  expect(data().units.truck.destinationId).toBe('depot');
  expect(data().units[successor].produced?.regolith).toBe(360);
  expect(data().hauled).toBeGreaterThan(363);
  expect(order().budget).toBe(0);
  const mill = data().units.smelter;
  const refined = required(mill.produced).iron;
  // Both deployments are paid. Only the first used the starting iron.
  // At least 22 of the 24 possible batches have completed by delivery.
  expect(refined).toBeGreaterThanOrEqual(22);
  const batches = data().completed.refine_iron;
  expect(batches).toBeGreaterThanOrEqual(22);
  expect(refined).toBe(Math.floor((batches * 108) / 100));
  expect(mill.stock.water).toBe(30 - batches);
  for (const id of ['silicon', 'aluminium', 'lithium'])
    expect((stock()[id] ?? 0) + (mill.stock[id] ?? 0)).toBe(mill.produced?.[id]);
  expect(stock().iron + (mill.stock.iron ?? 0)).toBe(refined - 3);
  expect(stock().regolith + mill.stock.regolith + 15 * batches).toBe(data().hauled);
  expect(stock().wire ?? 0).toBe(0);
  console.log('Full quarry', { seconds, scoutedAt, refined, delivered: data().hauled });
}, 600_000);

it('keeps the purchase limit through a shortage, rechecks changed ground, then buys once after restocking', async () => {
  await useProductionStore().transact(({ production: p }) => {
    p.quarries = { proven: true, orders: [] };
    p.units.depot.stock.wire = 1;
    return '';
  });
  await plan().configure('mine', ['truck'], 2);
  await advance(160);
  expect(order().hold).toContain('Storage Zones');
  const rejected = required(order().candidate);
  expect(order().budget).toBe(2);
  expect(stock()).toMatchObject({ iron: 9, wire: 1, regolith: 9 });
  await load();
  const block = site('new-site', 'solar_array_01', 0, 0);
  block.globalPosition = block.position = rejected.position;
  useBuildingStore().placedBuildings.push(block);
  await seedSites([block]);
  await useProductionStore().transact(({ production: p }) => {
    p.units.depot.stock.wire = 2;
    return '';
  });
  await advance(20, () => !order().candidate);
  expect(quarryReplacement('mine')).toBeUndefined();
  expect(order().budget).toBe(2);
  expect(stock().iron).toBe(9);
  await advance(80, () => !!quarryReplacement('mine'));
  expect(required(quarryReplacement('mine')).globalPosition).not.toEqual(rejected.position);
  expect(order().budget).toBe(1);
  expect(stock().iron).toBe(6);
  expect(stock().wire ?? 0).toBe(0);
}, 30_000);
