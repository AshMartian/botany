import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { unitFor } from '@/models/machines/Production';
import { STORAGE_ACCESS_RADIUS } from '@/models/machines/MaterialAccess';

const site = (id: string, blueprintId: string, x = 0, z = 0) => ({
  id,
  blueprintId,
  anchorVersion: 2 as const,
  position: { x, y: 0, z },
  globalPosition: { x, y: 0, z },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'audit-services',
});
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
  usePlayerStore().setPlayerId('audit-services');
  const inventory = useInventoryStore();
  await inventory.initializeInventory('audit-services');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'audit-services');
  db.close();
  inventory.items = [];
  await useProductionStore().load();
  useBuildingStore().placedBuildings = [site('wind', 'wind_turbine_01', -20, -20)];
});
it('persists funded trade escrow and holds imports until an atomic whole-manifest recovery', async () => {
  const p = useProductionStore(),
    b = useBuildingStore(),
    inventory = useInventoryStore();
  b.placedBuildings.push(
    site('pad', 'landing_pad_01'),
    site('source', 'storage_depot_01', 10),
    site('dest', 'storage_depot_01', -10)
  );
  await p.transact(({ production }) => {
    unitFor(production, 'source').stock = { iron: 3 };
    unitFor(production, 'dest').stock = { regolith: 240 };
    return '';
  });
  expect(await p.configureTrade('pad', 'silicon', 'source', 'dest', true)).toBe(true);
  await p.tick();
  expect(p.data.units.source.stock.iron).toBe(0);
  expect(p.data.trades?.pad.escrow?.kind).toBe('export');
  await p.load();
  for (let i = 0; i < 60; i++) await p.tick();
  expect(p.data.trades?.pad.phase).toBe('landed');
  expect(p.data.trades?.pad.escrow?.stock).toEqual({ silicon: 2 });
  inventory.maxInventorySize = 0;
  expect(await p.recoverTrade('pad')).toBe(false);
  await p.load();
  expect(p.data.trades?.pad.escrow?.stock).toEqual({ silicon: 2 });
  inventory.maxInventorySize = 81;
  expect(await p.recoverTrade('pad')).toBe(true);
  expect(await p.recoverTrade('pad')).toBe(false);
  expect(inventory.items.map((i) => [i.id, i.quantity])).toEqual([['silicon', 2]]);
  expect(p.data.trades?.pad.completed).toBe(1);
  // A repeated order cannot launch without newly paid exports.
  expect(await p.configureTrade('pad', 'silicon', 'source', 'dest', true)).toBe(true);
  await p.tick();
  expect(p.data.trades?.pad.phase).toBe('waiting');
  expect(p.data.trades?.pad.escrow).toBeUndefined();
});
it('charges before repairing regardless of IDs, preserving both jobs across reload', async () => {
  const p = useProductionStore(),
    b = useBuildingStore();
  b.placedBuildings.push(site('a-depot', 'rover_pad_01'), site('z-rover', 'hauler_01', -7));
  await p.transact(({ production }) => {
    unitFor(production, 'a-depot').stock = { maintenance_kit: 1 };
    Object.assign(unitFor(production, 'z-rover'), {
      energyWh: 0,
      condition: 50,
      service: { padId: 'a-depot', phase: 'charging' },
      motion: {
        version: 1,
        position: { x: -7, y: 0, z: 0 },
        heading: 0,
        odometer: 0,
        path: [],
        waypoint: 0,
        phase: 'to-source',
        dockSeconds: 2,
      },
    });
    return '';
  });
  const navigation = () => ({
    engineOrigin: { x: 0, z: 0 },
    ground: { sample: () => 0, obstacles: [] },
  });
  for (let i = 0; i < 10; i++) await p.tick(navigation);
  expect(p.data.units['z-rover'].energyWh).toBeCloseTo(((5 * 1000) / 3600) * 10);
  expect(p.data.units['a-depot'].maintenanceProgress).toBe(0);
  await p.load();
  for (let i = 0; i < 160; i++) await p.tick(navigation);
  expect(p.data.units['z-rover'].energyWh).toBeCloseTo(200);
  expect(p.data.units['z-rover'].condition).toBe(75);
  expect(p.data.units['a-depot'].stock.maintenance_kit).toBe(0);
  await p.load();
  expect(p.data.units['z-rover'].condition).toBe(75);
  expect(p.data.units['z-rover'].service).toBeUndefined();
});
it('stages local storage into a paid craft without double charging after reload', async () => {
  const p = useProductionStore(),
    b = useBuildingStore();
  b.placedBuildings.push(
    site('b', 'replicator_01', 4),
    site('storage', 'storage_depot_01', 10),
    site('remote', 'storage_depot_01', STORAGE_ACCESS_RADIUS + 20)
  );
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { iron: 2, wire: 1 };
    unitFor(production, 'remote').stock = { iron: 20 };
    return '';
  });
  expect(b.canCraftRecipe('craft_maintenance_kit', 1).ok).toBe(true);
  expect((await b.craftRecipe('craft_maintenance_kit', 1)).success).toBe(true);
  expect(p.data.units.storage.stock).toEqual({ iron: 0, wire: 0 });
  expect(p.data.units.remote.stock.iron).toBe(20);
  expect(useInventoryStore().items.map((i) => [i.id, i.quantity])).toEqual([
    ['maintenance_kit', 1],
  ]);
  await p.load();
  expect(p.data.units.storage.stock).toEqual({ iron: 0, wire: 0 });
  expect(b.canCraftRecipe('craft_maintenance_kit', 1).ok).toBe(false);
});

it('charges the exact manufactured cost for manual repairs and emergency batteries', async () => {
  const p = useProductionStore(),
    b = useBuildingStore(),
    inventory = useInventoryStore();
  b.placedBuildings.push(site('rover', 'hauler_01'));
  await p.transact(({ production }) => {
    Object.assign(unitFor(production, 'rover'), { condition: 50, energyWh: 0 });
    return '';
  });
  expect(await p.repair('rover')).toBe(false);
  expect(await p.replaceBattery('rover')).toBe(false);
  const { productionItem } = await import('@/models/machines/Production');
  await inventory.addItem('audit-services', productionItem('maintenance_kit', 1));
  await inventory.addItem('audit-services', productionItem('power_core', 1));
  expect(await p.repair('rover')).toBe(true);
  expect(await p.replaceBattery('rover')).toBe(true);
  expect(inventory.items).toEqual([]);
  await p.load();
  expect(p.data.units.rover.condition).toBe(75);
  expect(p.data.units.rover.energyWh).toBe(200);
  expect(await p.repair('rover')).toBe(false);
  expect(await p.replaceBattery('rover')).toBe(false);
});

it('stages nearby storage for the blueprint and its later earthworks quote, charging each exactly once', async () => {
  const p = useProductionStore(),
    b = useBuildingStore();
  b.placedBuildings.push(site('storage', 'storage_depot_01', 10));
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { regolith: 5 };
    return '';
  });
  const { useMaterialStore } = await import('@/stores/materialStore');
  const { Quaternion } = await import('@babylonjs/core');
  expect(await useMaterialStore().stage({ Regolith: 3 })).toBe(true);
  b.selectBlueprintToBuild('replicator_01');
  b.setPlacementStatus(true);
  expect(
    await b.confirmPlacement(new Vector3(4, 0, 4), Quaternion.Identity(), {
      regolithNeeded: 2,
      regolithYield: 0,
    })
  ).toBe(true);
  expect(useInventoryStore().items).toEqual([]);
  expect(p.data.units.storage.stock.regolith).toBe(0);
  const placed = b.placedBuildings.find((s) => s.blueprintId === 'replicator_01')!;
  expect(placed.paidMaterials).toEqual({ Regolith: 3 });
  await p.load();
  await b.initializeBuildingStore();
  expect(b.placedBuildings.find((s) => s.id === placed.id)?.paidMaterials).toEqual({ Regolith: 3 });
  expect(p.data.units.storage.stock.regolith).toBe(0);
});
