import { seedColony, freshStorage } from '../persistence/gameStorage';
import { seedSites } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3, NullEngine, Scene } from '@babylonjs/core';
import { nextTick } from 'vue';
import WorldManager from '@/models/terrain/WorldManager';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useColonyStore } from '@/stores/colonyStore';
import { unitFor } from '@/models/machines/Production';
import { routeWater } from '@/models/machines/Irrigation';
import { structureUpgrade, tankCapacity } from '@/models/building/StructureUpgrades';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { obstacles } from '@/services/DistrictObstacles';

freshStorage();
const owner = 'tank-upgrade-test';
const site = (id: string, blueprintId: string, x: number): PlacedBuildingData => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: owner,
  anchorVersion: 2,
});
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
  usePlayerStore().setPlayerId(owner);
  await useInventoryStore().initializeInventory(owner);
  const inventory = await openDB('game-inventory');
  await inventory.clear('player-inventories');
  inventory.close();
  useInventoryStore().items = [];
  await useProductionStore().load();
  const buildings = useBuildingStore();
  await buildings.initializeBuildingStore();
  const db = await openDB('game-buildings');
  await db.clear('placed-structures');
  db.close();
  buildings.placedBuildings = [
    site('tank', 'water_tank_01', 0),
    site('depot', 'storage_depot_01', 20),
  ];
  await seedSites(buildings.placedBuildings);
});
afterEach(() => vi.restoreAllMocks());
it('pays once per stage, grows storage faster than volume, and restores the stage and stock', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  expect(
    await production.transact(({ production: draft }) => {
      unitFor(draft, 'depot').stock = { iron: 24, silicon: 9 };
      return 'funded';
    })
  ).toBe(true);
  const tank = buildings.placedBuildings[0];
  const first = structureUpgrade(tank)!;
  expect(await buildings.upgradeStructure('tank')).toBe(true);
  const second = structureUpgrade(tank)!;
  expect(tank.upgradeLevel).toBe(1);
  expect(second.capacity / (second.height * second.width ** 2)).toBeGreaterThan(first.capacity);
  expect(production.data.units.depot.stock).toMatchObject({ iron: 16, silicon: 6 });
  expect(await buildings.upgradeStructure('tank')).toBe(true);
  const third = structureUpgrade(tank)!;
  expect(third.width).toBeGreaterThan(second.width);
  expect(third.capacity / (third.height * third.width ** 2)).toBeGreaterThan(
    second.capacity / (second.height * second.width ** 2)
  );
  expect(production.data.units.depot.stock).toMatchObject({ iron: 0, silicon: 0 });
  expect(await buildings.upgradeStructure('tank')).toBe(false);
  const colony = useColonyStore();
  colony.data.stored.tank = 500;
  await seedColony();
  await buildings.saveIrrigation(['tank']);
  await buildings.initializeBuildingStore();
  expect(tankCapacity(buildings.placedBuildings.find((s) => s.id === 'tank'))).toBe(576);
  setActivePinia(createPinia());
  expect(useColonyStore().data.stored.tank).toBe(500);
});
it('refuses an unaffordable upgrade without changing the saved structure', async () => {
  const buildings = useBuildingStore();
  expect(await buildings.upgradeStructure('tank')).toBe(false);
  expect(buildings.placedBuildings[0].upgradeLevel).toBeUndefined();
  await buildings.initializeBuildingStore();
  expect(buildings.placedBuildings.find((s) => s.id === 'tank')?.upgradeLevel).toBeUndefined();
});
it('uses each tank capacity in irrigation allocation and applies saved dimensions to the world model', async () => {
  const tank = { ...site('tank', 'water_tank_01', 0), upgradeLevel: 2 };
  const pump = site('pump', 'water_extractor_01', 5);
  expect(routeWater([tank, pump], {}, 1, {}, { tank: 95 }).get('pump')?.drawn).toBeGreaterThan(0);
  expect(routeWater([tank, pump], {}, 1, {}, { tank: 576 }).get('pump')?.drawn).toBe(0);
  const buildings = useBuildingStore();
  buildings.placedBuildings = [tank];
  const engine = new NullEngine(),
    scene = new Scene(engine);
  await BuildingSpawnService.spawnSingleBuilding(scene, buildings, buildings.placedBuildings[0]);
  const root = scene.getTransformNodeByName('placed_tank_root')!;
  expect(root.scaling.asArray()).toEqual([1.2, 1.7, 1.2]);
  const obstacle = obstacles([tank])[0];
  expect(obstacle.halfX).toBeCloseTo(1.45 * 1.2);
  expect(obstacle.top).toBeCloseTo(3.3 * 1.7);
  buildings.placedBuildings[0].upgradeLevel = 1;
  await nextTick();
  expect(root.scaling.asArray()).toEqual([1, 1.4, 1]);
  scene.dispose();
  engine.dispose();
});
it('refuses an obstructed expansion before charging any resources', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  expect(
    await production.transact(({ production: draft }) => {
      unitFor(draft, 'depot').stock = { iron: 24, silicon: 9 };
      return 'funded';
    })
  ).toBe(true);
  expect(await buildings.upgradeStructure('tank')).toBe(true);
  buildings.placedBuildings.push(site('neighbour', 'power_pylon_01', 2.5));
  const before = JSON.stringify(production.data.units.depot.stock);
  expect(await buildings.upgradeStructure('tank')).toBe(false);
  expect(buildings.placementError).toMatch(/nearby structures/);
  expect(JSON.stringify(production.data.units.depot.stock)).toBe(before);
  expect(buildings.placedBuildings.find((s) => s.id === 'tank')?.upgradeLevel).toBe(1);
});

it('refunds the exact payment when saving an upgrade fails', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore();
  expect(
    await production.transact(({ production: draft }) => {
      unitFor(draft, 'depot').stock = { iron: 8, silicon: 3 };
      return 'funded';
    })
  ).toBe(true);
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    if (this.name === 'placed-structures' && value.id === 'tank' && value.upgradeLevel)
      throw new Error('Disk full');
    return put.call(this, value, key as IDBValidKey);
  });
  expect(await buildings.upgradeStructure('tank')).toBe(false);
  expect(production.data.units.depot.stock).toMatchObject({ iron: 8, silicon: 3 });
  expect(buildings.placedBuildings.find((s) => s.id === 'tank')?.upgradeLevel).toBeUndefined();
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
});

it('does not buy an upgrade while recovery has reserved the tank', async () => {
  const buildings = useBuildingStore(), production = useProductionStore();
  expect(await production.transact(({ production: draft }) => {
    unitFor(draft, 'depot').stock = { iron: 8, silicon: 3 };
    (draft.recovery ??= {})['building:tank'] = {
      id: 'building:tank', buildingId: 'tank', blueprintId: 'water_tank_01',
      position: { x: 0, y: 0, z: 0 }, stock: {}, phase: 'reserved',
      kit: { paidMaterials: { Iron: 1 } },
    };
    return '';
  })).toBe(true);
  expect(await buildings.upgradeStructure('tank')).toBe(false);
  expect(buildings.placementError).toMatch(/dismantling/);
  expect(production.data.units.depot.stock).toMatchObject({ iron: 8, silicon: 3 });
});
