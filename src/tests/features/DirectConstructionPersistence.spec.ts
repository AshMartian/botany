import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Quaternion, Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import {
  presetPlan,
  type FloorPlan,
  addedFurnitureCost,
  remoteLegacyPlotCost,
  plotCost,
} from '@/models/building/FloorPlan';
import { roomKit } from '@/models/building/InteriorLayout';
import { roomFabs, installRoomFab } from '@/models/building/ResidentRooms';
import { normalizedMaterialCost } from '@/models/machines/MaterialAccess';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { unitFor, productionItem } from '@/models/machines/Production';
import { payConstructionMaterials } from '@/models/machines/MaterialAccess';
import { CONSTRUCTION_PAYMENTS_KEY } from '@/models/machines/ConstructionPayment';
const player = 'direct-construction';
const zone = {
  id: 'paid-zone',
  blueprintId: 'storage_depot_01',
  anchorVersion: 2 as const,
  position: { x: 20, y: 0, z: 0 },
  globalPosition: { x: 20, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: player,
};
const resultSite = (id: string) => ({
  ...zone,
  id,
  blueprintId: 'replicator_01',
  position: { x: 50, y: 0, z: 0 },
});
async function db() {
  return openDB('game-inventory');
}
async function journal() {
  const d = await db();
  const value = await d.get('player-inventories', CONSTRUCTION_PAYMENTS_KEY);
  d.close();
  return value ?? {};
}
async function seed(stock: Record<string, number> = { regolith: 10, iron: 4 }) {
  await useProductionStore().transact(({ production }) => {
    unitFor(production, zone.id).stock = { ...stock };
    return '';
  });
}
beforeEach(async () => {
  vi.restoreAllMocks();
  localStorage.clear();
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore();
  await inventory.initializeInventory(player);
  const d = await db();
  const tx = d.transaction(['player-inventories', 'polar-deposits'], 'readwrite');
  await tx.objectStore('player-inventories').clear();
  await tx.objectStore('polar-deposits').clear();
  await tx.done;
  d.close();
  inventory.items = [];
  await useProductionStore().load();
  const build = useBuildingStore();
  await build.initializeBuildingStore();
  const b = await openDB('game-buildings');
  await b.clear('placed-structures');
  await b.put('placed-structures', zone);
  b.close();
  build.placedBuildings = [{ ...zone }];
});
afterEach(() => vi.restoreAllMocks());
function begin() {
  const b = useBuildingStore();
  b.selectBlueprintToBuild('replicator_01');
  b.setPlacementStatus(true);
  return b;
}
function place() {
  return useBuildingStore().confirmPlacement(new Vector3(40, 0, 0), Quaternion.Identity());
}
it('durably records the pipe splice before completing a paid junction placement', async () => {
  await seed();
  const build = useBuildingStore();
  build.selectBlueprintToBuild('pipe_joint_01');
  build.setPlacementStatus(true);
  const run = {
    id: 'pipe',
    kind: 'pipe' as const,
    from: 'a',
    to: 'b',
    item: 'water',
    reserve: 0,
    fast: false,
    paused: false,
    progress: 0,
    sections: 2,
    bends: [],
  };
  expect(
    await build.confirmPlacement(new Vector3(40, 0, 0), Quaternion.Identity(), {
      regolithNeeded: 0,
      regolithYield: 0,
      pipeSplice: [run],
    })
  ).toBe(true);
  const site = build.placedBuildings.find((item) => item.blueprintId === 'pipe_joint_01')!;
  const d = await openDB('game-buildings');
  const saved = await d.get('placed-structures', site.id);
  d.close();
  expect(saved.pendingPipeSplice).toEqual([run]);
});
it('builds from eligible storage with a full pack and persists exact debit and no material staging', async () => {
  await seed();
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 1;
  await inventory.addItem(player, productionItem('water', 1));
  begin();
  expect(await place()).toBe(true);
  expect(inventory.items.map((i) => [i.id, i.quantity])).toEqual([['water', 1]]);
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(7);
  expect(await journal()).toEqual({});
  await useProductionStore().load();
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(7);
});
it('failed durable building write restores both actual sources and never changes terrain', async () => {
  await seed();
  await useInventoryStore().addItem(player, productionItem('regolith', 1));
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    if (this.name === 'placed-structures' && value.id !== zone.id)
      throw new DOMException('Failed placement', 'QuotaExceededError');
    return put.call(this, value, key as any);
  });
  const flatten = vi.fn();
  begin();
  expect(
    await useBuildingStore().confirmPlacement(new Vector3(40, 0, 0), Quaternion.Identity(), {
      regolithNeeded: 0,
      regolithYield: 0,
      flattenTerrain: flatten,
    })
  ).toBe(false);
  expect(useInventoryStore().items[0].quantity).toBe(1);
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(10);
  expect(flatten).not.toHaveBeenCalled();
  expect(await journal()).toEqual({});
});
it('serializes overlapping mixed-source purchases and a queued pickup without double spending', async () => {
  await seed({ regolith: 3, iron: 0 });
  const materials = useMaterialStore();
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    started = new Promise<void>((r) => (entered = r));
  const first = materials.withConstructionPayment(
    { id: 'first', playerId: player, cost: { Regolith: 3 } },
    async () => {
      entered();
      await gate;
    },
    async () => false
  );
  await started;
  const second = materials.withConstructionPayment(
    { id: 'second', playerId: player, cost: { Regolith: 3 } },
    async () => undefined,
    async () => false
  );
  const pickup = useInventoryStore().addItem(player, productionItem('iron', 1));
  release();
  expect(await first).toBe(true);
  expect(await second).toBe(false);
  await pickup;
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(0);
  expect(useInventoryStore().items[0].id).toBe('iron');
  expect(await journal()).toEqual({});
});
async function crashPaid(id: string) {
  const result = await useInventoryStore().withExclusiveProductionAccess(player, (commit) =>
    commit((draft) => {
      payConstructionMaterials(draft, { Regolith: 3 }, [zone], { id, playerId: player });
      return '';
    })
  );
  expect(result.success).toBe(true);
}
async function reload() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  await useBuildingStore().initializeBuildingStore();
  await useProductionStore().load();
}
it('reload refunds crash-after-payment-before-building once to the original storage', async () => {
  await seed();
  await crashPaid('crashed');
  expect(Object.keys(await journal())).toEqual(['crashed']);
  await reload();
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(10);
  expect(await journal()).toEqual({});
  await reload();
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(10);
});
it('reload closes crash-after-durable-building without refunding the paid building', async () => {
  await seed();
  await crashPaid('saved');
  const b = await openDB('game-buildings');
  await b.put('placed-structures', resultSite('saved'));
  b.close();
  await reload();
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(7);
  expect(await journal()).toEqual({});
  expect(useBuildingStore().placedBuildings.some((s) => s.id === 'saved')).toBe(true);
});
it('deleted original storage leaves the recovery claim durable instead of respawning storage or granting materials', async () => {
  await seed();
  await crashPaid('stranded');
  const b = await openDB('game-buildings');
  await b.delete('placed-structures', zone.id);
  b.close();
  await reload();
  expect(useBuildingStore().placedBuildings).toEqual([]);
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(7);
  expect(Object.keys(await journal())).toEqual(['stranded']);
  expect(useInventoryStore().items).toEqual([]);
  expect(useBuildingStore().placementError).toContain('original Storage Zone');
});

it('failed placement compensation retains an exact durable claim until browser writes recover', async () => {
  await seed();
  const put = IDBObjectStore.prototype.put;
  let failRecovery = false;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    if (this.name === 'placed-structures' && value.id !== zone.id) {
      failRecovery = true;
      throw new DOMException('Failed structure write', 'QuotaExceededError');
    }
    if (failRecovery && this.name === 'player-inventories')
      throw new DOMException('Failed compensation', 'QuotaExceededError');
    return put.call(this, value, key as any);
  });
  begin();
  expect(await place()).toBe(false);
  expect(Object.keys(await journal())).toHaveLength(1);
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(7);
  expect(useBuildingStore().placementError).toContain('durable material recovery claim');
  vi.restoreAllMocks();
  await reload();
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(10);
  expect(await journal()).toEqual({});
});
it('reload keeps mixed-source recovery durable while personal inventory is full, then restores each original source', async () => {
  await seed();
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 1;
  await inventory.addItem(player, productionItem('regolith', 1));
  const originalStack = inventory.items[0].stackId;
  const paid = await inventory.withExclusiveProductionAccess(player, (commit) =>
    commit((draft) => {
      payConstructionMaterials(draft, { Regolith: 3 }, [zone], {
        id: 'full-refund',
        playerId: player,
      });
      return '';
    })
  );
  expect(paid.success).toBe(true);
  await inventory.addItem(player, productionItem('water', 1));
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  const loaded = useInventoryStore();
  loaded.maxInventorySize = 1;
  await loaded.initializeInventory(player);
  await useBuildingStore().initializeBuildingStore();
  await useProductionStore().load();
  expect(Object.keys(await journal())).toEqual(['full-refund']);
  expect(loaded.items[0].id).toBe('water');
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(8);
  await loaded.commitItems(player, []);
  await useBuildingStore().initializeBuildingStore();
  expect(loaded.items[0].stackId).toBe(originalStack);
  expect(loaded.items[0].quantity).toBe(1);
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(10);
  expect(await journal()).toEqual({});
});
it('independent queued clients cannot spend the same durable storage stock twice', async () => {
  await seed({ regolith: 3, iron: 0 });
  const first = useInventoryStore().withExclusiveProductionAccess(player, (commit) =>
    commit((draft) => {
      payConstructionMaterials(draft, { Regolith: 3 }, [zone], {
        id: 'client-a',
        playerId: player,
      });
      return '';
    })
  );
  // A separate store has its own memory queue, so IndexedDB must arbitrate the stock.
  const other = createPinia();
  const secondInventory = useInventoryStore(other);
  secondInventory.currentPlayerId = player;
  const second = secondInventory.withExclusiveProductionAccess(player, (commit) =>
    commit((draft) => {
      payConstructionMaterials(draft, { Regolith: 3 }, [zone], {
        id: 'client-b',
        playerId: player,
      });
      return '';
    })
  );
  const results = await Promise.all([first, second]);
  expect(results.filter((r) => r.success)).toHaveLength(1);
  const d = await db();
  const durable = await d.get('player-inventories', 'terraform-production-v1');
  d.close();
  expect(durable.units[zone.id].stock.regolith).toBe(0);
});

it('joins concurrent startup inventory/building loads before compensating a paid crash receipt', async () => {
  await seed();
  await crashPaid('startup-race');
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await Promise.all([
    useInventoryStore().initializeInventory(player),
    useBuildingStore().initializeBuildingStore(),
  ]);
  await useProductionStore().load();
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(10);
  expect(await journal()).toEqual({});
});

it('keeps kit payment personal while directly paying its terrain fill from storage', async () => {
  await seed();
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 1;
  await inventory.addItem(player, productionItem('wind_turbine_kit', 1));
  const b = useBuildingStore();
  expect(b.startPlacementFromInventory(inventory.items[0].stackId, 'wind_turbine_01')).toBe(true);
  b.setPlacementStatus(true);
  expect(
    await b.confirmPlacement(new Vector3(40, 0, 0), Quaternion.Identity(), {
      regolithNeeded: 3,
      regolithYield: 0,
    })
  ).toBe(true);
  expect(inventory.items).toEqual([]);
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(7);
  expect(b.placedBuildings.at(-1)?.paidMaterials).toEqual({ 'Wind Turbine Kit': 1 });
  expect(await journal()).toEqual({});
});
it('eligibility/counts exclude disabled storage and respect the personal-only supply switch', async () => {
  await seed();
  const materials = useMaterialStore();
  expect(materials.canFund({ Regolith: 3 })).toBe(true);
  expect(materials.accessSnapshot({ Regolith: 12 }).missing.regolith).toBe(2);
  useColonyStore().data.disabled[zone.id] = true;
  expect(materials.sources()).toEqual([]);
  expect(materials.canFund({ Regolith: 3 })).toBe(false);
  useColonyStore().data.disabled[zone.id] = false;
  materials.useStorage = false;
  expect(materials.sources()).toEqual([]);
  expect(materials.accessSnapshot({ Regolith: 3 }).missing.regolith).toBe(3);
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(10);
});

const residence = () => ({
  ...resultSite('tower:demo'),
  blueprintId: 'residential_tower_01',
  floorPlan: { ...presetPlan(), interiors: { 0: { items: [], walls: [] } } },
  paidMaterials: { Iron: 22, Regolith: 35, Wire: 11, 'Power Core': 2 },
});
function customLounge(level = 0) {
  const plan: FloorPlan = presetPlan();
  const layout = roomKit(plan.floors[level], { walls: [], items: [] }, 6, 'L');
  if (!layout) throw Error('Unavailable bay.');
  plan.interiors = { [level]: layout };
  return plan;
}
it('charges once per new furnishing across floors, including a sofa frame and spun upholstery', async () => {
  const site = residence();
  Object.assign(site.floorPlan.interiors, { 1: { items: [], walls: [] } });
  const emptyLounge = (level = 0) => {
    const plan = customLounge(level);
    plan.interiors![1 - level] = { items: [], walls: [] };
    return plan;
  };
  const b = await openDB('game-buildings');
  await b.put('placed-structures', site);
  b.close();
  const store = useBuildingStore();
  store.placedBuildings.push(site);
  expect(await store.setFurniturePricing(site.id, 'components')).toBe(true);
  const next = emptyLounge();
  const price = {
    Iron: 23,
    Regolith: 36,
    Wire: 11,
    'Power Core': 2,
    'Alloy Frame': 1,
    'Fiber Roll': 2,
  };
  expect(remoteLegacyPlotCost({ Iron: 12, Regolith: 20, Wire: 6, 'Power Core': 2 }, next)).toEqual(price);
  expect(addedFurnitureCost(next, emptyLounge(1))).toEqual({});
  await seed({ regolith: 1, iron: 1, fiber_roll: 2 });
  expect(await store.remodel(site.id, next)).toBe(false);
  expect(store.placementError).toMatch(/Not enough/);
  expect(store.placedBuildings.at(-1)?.floorPlan).toEqual(site.floorPlan);
  expect(useProductionStore().data.units[zone.id].stock.fiber_roll).toBe(2);
  await useInventoryStore().addItem(player, productionItem('alloy_frame', 1));
  expect(await store.remodel(site.id, next)).toBe(true);
  expect(useInventoryStore().items).toHaveLength(0);
  expect(useProductionStore().data.units[zone.id].stock.fiber_roll ?? 0).toBe(0);
  expect(await store.remodel(site.id, emptyLounge(1))).toBe(true);
  expect(await journal()).toEqual({});
  await reload();
  expect(useBuildingStore().placedBuildings.find((s) => s.id === site.id)).toMatchObject({
    floorPlan: emptyLounge(1),
    fabPricing: 'components',
    paidMaterials: price,
  });
});
it('restores debited furnishings if a newer floor plan won the race', async () => {
  const site = residence();
  useBuildingStore().placedBuildings.push(site);
  const b = await openDB('game-buildings');
  await b.put('placed-structures', { ...site, floorPlan: presetPlan('Wing') });
  b.close();
  const stock = { regolith: 1, iron: 1, fiber_roll: 2, alloy_frame: 1 };
  await seed(stock);
  expect(await useBuildingStore().remodel(site.id, customLounge())).toBe(false);
  expect(useBuildingStore().placementError).toMatch(/changed/);
  expect(useProductionStore().data.units[zone.id].stock).toEqual(stock);
  expect(await journal()).toEqual({});
});
it('settles only the exact renovation whose plan reached the existing tower before a crash', async () => {
  await seed();
  const site = residence();
  const b = await openDB('game-buildings');
  const lastRemodelPayment = 'remodel:finished:' + site.id;
  await b.put('placed-structures', { ...site, lastRemodelPayment });
  b.close();
  await crashPaid(lastRemodelPayment);
  await crashPaid('remodel:unfinished:' + site.id);
  await reload();
  expect(useProductionStore().data.units[zone.id].stock.regolith).toBe(7);
  expect(await journal()).toEqual({});
});


it.each(['basic', 'components'] as const)('charges and restores initial tower furnishings in %s mode', async (mode) => {
  const buildings = useBuildingStore();
  const tower = BuildRegistry.getById('residential_tower_01');
  if (!tower) throw Error('Tower blueprint missing');
  const plan = installRoomFab(presetPlan(), 1, 6, roomFabs[1]);
  if (!plan) throw Error('Room unavailable');
  const price = plotCost(tower.resourceCost, plan, mode);
  expect(price).not.toEqual(plotCost(tower.resourceCost, plan, mode === 'basic' ? 'components' : 'basic'));
  await seed(normalizedMaterialCost(price));
  buildings.worldBuild = { focusId: '', blueprintId: tower.id, floorPlan: plan, fabPricing: mode };
  expect(buildings.configuredBlueprint(tower).resourceCost).toEqual(price);
  buildings.selectBlueprintToBuild(tower.id);
  buildings.setPlacementStatus(true);
  expect(await buildings.confirmPlacement(new Vector3(40, 0, 0), Quaternion.Identity())).toBe(true);
  const placed = buildings.placedBuildings.find((b) => b.blueprintId === tower.id);
  expect(placed).toMatchObject({ floorPlan: plan, fabPricing: mode, paidMaterials: price });
  expect(Object.values(useProductionStore().data.units[zone.id].stock).every((n) => n === 0)).toBe(true);
  await reload();
  expect(useBuildingStore().placedBuildings.find((b) => b.id === placed!.id)).toMatchObject({
    floorPlan: plan, fabPricing: mode, paidMaterials: price,
  });
  expect(await journal()).toEqual({});
});


it.each(['basic', 'components'] as const)('saves an initial %s tower design as a recoverable worksite', async (mode) => {
  const buildings = useBuildingStore(), production = useProductionStore();
  const tower = BuildRegistry.getById('residential_tower_01');
  const plan = installRoomFab(presetPlan(), 1, 6, roomFabs[1]);
  if (!tower || !plan) throw Error('Tower design unavailable');
  buildings.worldBuild = { focusId: '', blueprintId: tower.id, floorPlan: plan, fabPricing: mode };
  buildings.selectBlueprintToBuild(tower.id);
  const id = await buildings.confirmWorksite(new Vector3(40, 0, 0), Quaternion.Identity(), 0);
  expect(id, buildings.placementError ?? '').toBeTruthy();
  const price = plotCost(tower.resourceCost, plan, mode);
  expect(production.data.worksites?.[id!]).toMatchObject({
    fabVersion: 1,
    building: { fabPricing: mode, paidMaterials: price, floorPlan: plan },
    required: normalizedMaterialCost(price),
  });
  expect(await production.load()).toBe(true);
  expect(production.data.worksites?.[id!].building).toMatchObject({ fabPricing: mode, paidMaterials: price });
});

it.each(['basic', 'components'] as const)('retains %s pricing on a classic tower through direct placement and reload', async (mode) => {
  const buildings = useBuildingStore();
  const tower = BuildRegistry.getById('residential_tower_01');
  if (!tower) throw Error('Tower blueprint missing');
  await seed(normalizedMaterialCost(tower.resourceCost));
  buildings.worldBuild = { focusId: '', blueprintId: tower.id, fabPricing: mode };
  expect(buildings.configuredBlueprint(tower).resourceCost).toEqual(tower.resourceCost);
  buildings.selectBlueprintToBuild(tower.id);
  buildings.setPlacementStatus(true);
  expect(await buildings.confirmPlacement(new Vector3(40, 0, 0), Quaternion.Identity())).toBe(true);
  const id = buildings.placedBuildings.find((b) => b.blueprintId === tower.id)?.id;
  expect(id).toBeTruthy();
  await reload();
  expect(useBuildingStore().placedBuildings.find((b) => b.id === id)).toMatchObject({
    fabPricing: mode, paidMaterials: tower.resourceCost,
  });
  expect(await journal()).toEqual({});
});

it.each(['basic', 'components'] as const)('retains %s pricing on a classic tower worksite through reload', async (mode) => {
  const buildings = useBuildingStore(), production = useProductionStore();
  const tower = BuildRegistry.getById('residential_tower_01');
  if (!tower) throw Error('Tower blueprint missing');
  buildings.worldBuild = { focusId: '', blueprintId: tower.id, fabPricing: mode };
  buildings.selectBlueprintToBuild(tower.id);
  const id = await buildings.confirmWorksite(new Vector3(40, 0, 0), Quaternion.Identity(), 0);
  expect(id, buildings.placementError ?? '').toBeTruthy();
  expect(production.data.worksites?.[id!]).toMatchObject({
    building: { fabPricing: mode, paidMaterials: tower.resourceCost },
    required: normalizedMaterialCost(tower.resourceCost),
  });
  expect(production.data.worksites?.[id!].building.floorPlan).toBeUndefined();
  expect(await production.load()).toBe(true);
  expect(production.data.worksites?.[id!].building.fabPricing).toBe(mode);
});

it('does not overwrite a newer classic tower pricing choice during irrigation saves', async () => {
  const buildings = useBuildingStore();
  const tower = { ...residence(), floorPlan: undefined, fabPricing: 'basic' as const };
  buildings.placedBuildings.push(tower);
  const db = await openDB('game-buildings');
  await db.put('placed-structures', { ...tower, fabPricing: 'components' });
  await buildings.saveIrrigation([tower.id]);
  expect(await db.get('placed-structures', tower.id)).toMatchObject({ fabPricing: 'components' });
  db.close();
});
