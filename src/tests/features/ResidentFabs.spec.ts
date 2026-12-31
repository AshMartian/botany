import { seedSites } from '@/tests/persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { afterEach, beforeEach, it, expect, vi } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import ResidentFabCost from '@/views/gui/ResidentFabCost.vue';
import { createPinia, setActivePinia, getActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useRecoveryStore } from '@/stores/recoveryStore';
import { productionItem, unitFor } from '@/models/machines/Production';
import { normalizedMaterialCost } from '@/models/machines/MaterialAccess';
import { fabCosts, fabQuote, fabRecipes, fabSpare } from '@/models/building/ResidentFabs';
import { domeSlots } from '@/models/building/DomeFurniture';
import { roomFabs, installRoomFab } from '@/models/building/ResidentRooms';
import {
  presetPlan,
  plotCost,
  planIssue,
  legacyPlotCost,
  remoteLegacyPlotCost,
  addedFurnitureCost,
} from '@/models/building/FloorPlan';
import { furniture, type Item } from '@/models/building/InteriorLayout';

const owner = 'fab-test';
const table = 'placed-structures';
const tower = 'residential_tower_01',
  dome = 'habitat_dome_01';
const chair: Item = { kind: 'seat', turn: 0, ...domeSlots[0] };
const place = (id: string, blueprintId: string, x: number): PlacedBuildingData => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: owner,
});
beforeEach(async () => {
  setActivePinia(createPinia());
  WorldManager.setGlobalPlayerPosition(Vector3.Zero());
  usePlayerStore().setPlayerId(owner);
  const inv = useInventoryStore();
  await inv.initializeInventory(owner);
  const db = await openDB('game-inventory');
  await db.clear('player-inventories');
  db.close();
  inv.items = [];
  await useProductionStore().load();
  const buildings = useBuildingStore();
  await buildings.initializeBuildingStore();
  const b = await openDB('game-buildings');
  await b.clear(table);
  b.close();
  buildings.placedBuildings = [
    place('dome', dome, 4),
    place('local', 'storage_depot_01', 20),
    place('away', 'storage_depot_01', 315),
    { ...place('tower', tower, 15), floorPlan: presetPlan() },
  ];
  await seedSites(buildings.placedBuildings);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
async function supply(stock: Record<string, number>) {
  expect(
    await useProductionStore().transact(({ production: p }) => {
      unitFor(p, 'local').stock = stock;
      unitFor(p, 'away').stock = { iron: 50, regolith: 40 };
      return 'Funded';
    })
  ).toBe(true);
}
const stock = () => useProductionStore().data.units.local.stock;
it('builds each room fab on an open corner, prices inventory and preserves unrelated floors', () => {
  const plan = presetPlan(),
    base = { Iron: 12, Wire: 6, Regolith: 20 };
  const price = plotCost(base, plan);
  expect(Object.keys(fabRecipes).sort()).toEqual(Object.keys(furniture).sort());
  for (const recipe of Object.values(fabRecipes))
    expect(Object.keys(normalizedMaterialCost(recipe)).length).toBeGreaterThan(1);
  for (const fab of roomFabs) {
    const next = installRoomFab(plan, 1, 6, fab);
    if (!next) throw Error('Could not place ' + fab.label);
    expect(planIssue(next)).toBe('');
    expect(next.interiors?.[0]).toBeUndefined();
    expect(next.interiors?.[1].items.map((i) => i.kind)).toEqual(
      expect.arrayContaining([...fab.parts])
    );
    const customPrice = plotCost(base, next);
    for (const [key, n] of Object.entries(fabRecipes[fab.parts[0]]))
      expect(customPrice[key]).toBeGreaterThanOrEqual((price[key] ?? 0) + n);
    const quote = fabQuote({ floorPlan: plan }, { floorPlan: next });
    expect(Object.keys(quote.cost).length).toBeGreaterThanOrEqual(2);
    expect(
      fabQuote({ floorPlan: next, fabInventory: quote.inventory }, { floorPlan: plan }).cost
    ).toEqual({});
  }
});
it('pays a full-pack order from local stores, keeps the chair for later and never debits on a move or undo', async () => {
  const b = useBuildingStore();
  const inventory = useInventoryStore();
  inventory.maxInventorySize = 1;
  await inventory.addItem(owner, productionItem('water', 1));
  await supply({ iron: 1, regolith: 1 });
  const home = b.placedBuildings[0];
  useMaterialStore().useStorage = false;
  expect(await b.refurnish('dome', [chair])).toBe(false);
  expect(stock().iron).toBe(1);
  useMaterialStore().useStorage = true;
  expect(await b.refurnish('dome', [chair])).toBe(true);
  expect(stock().iron ?? 0).toBe(0);
  expect(stock().regolith ?? 0).toBe(0);
  expect(inventory.items.map((i) => i.id)).toEqual(['water']);
  expect(
    await b.refurnish('dome', [{ ...chair, ...domeSlots[2], turn: 1, settings: { color: 'jade' } }])
  ).toBe(true);
  expect(await b.refurnish('dome', [])).toBe(true);
  expect(fabSpare(home, 'seat')).toBe(1);
  await b.initializeBuildingStore();
  expect(await b.refurnish('dome', [chair])).toBe(true);
  expect(await b.refurnish('dome', [chair, { ...chair, ...domeSlots[2] }])).toBe(false);
  expect(useProductionStore().data.units.away.stock).toEqual({ iron: 50, regolith: 40 });
  expect(await inventory.readConstructionPayments()).toEqual({});
});
it('rolls a failed edit back to its original sources despite the structure already existing', async () => {
  const inv = useInventoryStore();
  await inv.addItem(owner, productionItem('regolith', 1));
  await supply({ iron: 1 });
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    if (this.name === table && value.id === 'dome') throw new Error('Disk full');
    return put.call(this, value, key as IDBValidKey);
  });
  const b = useBuildingStore();
  expect(await b.refurnish('dome', [chair])).toBe(false);
  expect(b.placedBuildings[0].domeFurniture).toBeUndefined();
  expect(inv.items[0]).toMatchObject({ id: 'regolith', quantity: 1 });
  expect(stock().iron).toBe(1);
  expect(await inv.readConstructionPayments()).toEqual({});
});
it('installs a complete cinema once and restores a previous arrangement after reload', async () => {
  const b = useBuildingStore();
  const site = b.placedBuildings[3];
  const draft = installRoomFab(presetPlan(), 0, 6, roomFabs[1]);
  if (!draft) throw Error('Missing room');
  const recipe = normalizedMaterialCost(fabQuote(site, { floorPlan: draft }).cost);
  await supply({ ...recipe });
  expect(await b.remodel('tower', draft)).toBe(true);
  for (const k of Object.keys(recipe)) expect(stock()[k] ?? 0).toBe(0);
  await b.saveIrrigation(['tower']);
  await b.initializeBuildingStore();
  expect(await b.remodel('tower', presetPlan())).toBe(true);
  expect(await b.remodel('tower', draft)).toBe(true);
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
});
it('uses construction supply to queue a missing chair part once and keeps the building unchanged', async () => {
  const production = useProductionStore(),
    buildings = useBuildingStore();
  await supply({ regolith: 1 });
  const pinia = getActivePinia();
  if (!pinia) throw Error('Missing Pinia');
  const view = render(ResidentFabCost, {
    global: { plugins: [pinia] },
    props: { kind: 'seat', siteId: 'dome' },
  });
  expect(view.getByText(production.supplyPlan(fabRecipes.seat).issues[0])).toBeTruthy();
  buildings.placedBuildings.push(place('mill', 'refinery_01', 25));
  await production.transact(({ production: p }) => {
    unitFor(p, 'mill').stock = { iron_ore: 2 };
    return 'Loaded';
  });
  const overview = () => production.supplyPlan(fabRecipes.seat);
  expect(overview().issues).toEqual([]);
  expect(overview().planned).toHaveLength(1);
  const queue = await view.findByRole('button', { name: 'Queue missing materials' });
  await fireEvent.click(queue);
  await view.findByText('Production queued');
  expect(view.queryByRole('button', { name: 'Queue missing materials' })).toBeNull();
  expect(overview().planned).toHaveLength(0);
  expect(await production.queueSupply(fabRecipes.seat)).toBe(false);
  expect(buildings.placedBuildings[0].domeFurniture).toBeUndefined();
  expect(stock()).toEqual({ regolith: 1 });
});

it('quotes new furniture once while retaining the imported legacy bill', () => {
  const base = { Iron: 12, Wire: 6, Regolith: 20 };
  const plan = installRoomFab(presetPlan(), 1, 6, roomFabs[1]);
  if (!plan) throw Error('Could not place room');
  const shell = legacyPlotCost(base, plan);
  const current = fabQuote(
    { floorPlan: { ...plan, interiors: undefined } },
    { floorPlan: plan }
  ).cost;
  const expected = { ...shell };
  for (const [name, n] of Object.entries(current)) expected[name] = (expected[name] ?? 0) + n;
  expect(plotCost(base, plan)).toEqual(expected);
  const imported = { ...shell };
  for (const [name, n] of Object.entries(addedFurnitureCost(plan)))
    imported[name] = (imported[name] ?? 0) + n;
  expect(remoteLegacyPlotCost(base, plan)).toEqual(imported);
});


it('persists both pricing choices while reusing paid furnishings and retaining the actual salvage bill', async () => {
  const buildings = useBuildingStore();
  await supply({ iron: 5, regolith: 3 });
  const seat = (i: number) => ({ ...chair, ...domeSlots[i] });
  const home = buildings.placedBuildings[0];
  expect(fabQuote(home, { domeFurniture: [seat(0)] }).cost).toEqual({ Iron: 1, Regolith: 1 });
  expect(await buildings.refurnish('dome', [seat(0)])).toBe(true);
  expect(home.paidMaterials).toEqual({ Iron: 1, Regolith: 1 });
  expect(await buildings.setFurniturePricing('dome', 'components')).toBe(true);
  expect(fabQuote(home, { domeFurniture: [seat(0), seat(2)] }).cost).toEqual({ Iron: 1 });
  expect(fabCosts('components').sofa).toEqual({ 'Alloy Frame': 1, 'Fiber Roll': 2 });
  expect(await buildings.refurnish('dome', [seat(0), seat(2)])).toBe(true);
  expect(home.paidMaterials).toEqual({ Iron: 2, Regolith: 1 });
  await buildings.initializeBuildingStore();
  expect(buildings.placedBuildings.find((b) => b.id === 'dome')?.fabPricing).toBe('components');
  expect(await buildings.refurnish('dome', [])).toBe(true);
  expect(await buildings.setFurniturePricing('dome', 'basic')).toBe(true);
  const reloaded = buildings.placedBuildings.find((b) => b.id === 'dome')!;
  expect(fabQuote(reloaded, { domeFurniture: [seat(0), seat(2)] }).cost).toEqual({});
  expect(await buildings.refurnish('dome', [seat(0), seat(2), seat(3)])).toBe(true);
  expect(reloaded.paidMaterials).toEqual({ Iron: 3, Regolith: 2 });
  expect(useRecoveryStore().quote('dome')).toContain('1 Iron');
  expect(useRecoveryStore().quote('dome')).toContain('1 Regolith');
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
});

it('refunds component-priced furniture when its durable edit fails', async () => {
  const buildings = useBuildingStore();
  expect(await buildings.setFurniturePricing('dome', 'components')).toBe(true);
  await supply({ iron: 1 });
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: any, key?: IDBValidKey) {
    if (this.name === table && value.id === 'dome') throw Error('Disk full');
    return put.call(this, value, key as IDBValidKey);
  });
  expect(await buildings.refurnish('dome', [chair])).toBe(false);
  expect(stock().iron).toBe(1);
  expect(buildings.placedBuildings[0].paidMaterials).toBeUndefined();
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
});
