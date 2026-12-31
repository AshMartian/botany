import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { Vector3 } from '@babylonjs/core';
import { openDB } from 'idb';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import WorldManager from '@/models/terrain/WorldManager';
import { productionItem, unitFor } from '@/models/machines/Production';
import { CONSTRUCTION_PAYMENTS_KEY } from '@/models/machines/ConstructionPayment';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { deployQuarry, quarryFunding, quarryReplacement } from '@/stores/quarryDeployment';

const player = 'quarry-dispatch';
const target = { x: 1500, y: 3, z: 200 };
const source = {
  id: 'exhausted',
  blueprintId: 'excavator_01',
  position: { x: 470, y: 3, z: 0 },
  globalPosition: { x: 1470, y: 3, z: 200 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: player,
};
const depot = (id: string, x: number) => ({
  ...source,
  id,
  blueprintId: 'storage_depot_01',
  globalPosition: { ...target, x },
  position: { x: x - 1000, y: 3, z: 0 },
});
const sites = [source, depot('a-off', 1490), depot('b-near-player', 1000), depot('zone', 1800)];
const initial = { iron: 6, wire: 4, regolith: 4 };
const remaining = { iron: 3, wire: 2, regolith: 2 };
const stock = (id = 'zone') => useProductionStore().data.units[id].stock;
const deploy = (automatic = true) => deployQuarry(source.id, target, automatic, () => null);

async function load() {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  await useBuildingStore().initializeBuildingStore();
  await useProductionStore().load();
  useColonyStore().data.disabled['a-off'] = true;
}

beforeEach(async () => {
  localStorage.clear();
  WorldManager.setGlobalPlayerPosition(new Vector3(1000, 0, 200), 'raster');
  await load();
  const inventory = await openDB('game-inventory');
  await inventory.clear('player-inventories');
  await inventory.clear('polar-deposits');
  inventory.close();
  useInventoryStore().items = [];
  const db = await openDB('game-buildings');
  await db.clear('placed-structures');
  for (const site of sites) await db.put('placed-structures', site);
  db.close();
  useBuildingStore().placedBuildings = [...sites];
  await useProductionStore().transact(({ production }) => {
    for (const site of sites.slice(1)) unitFor(production, site.id).stock = { ...initial };
    unitFor(production, source.id).stock.regolith = 5;
    return '';
  });
});
afterEach(() => vi.restoreAllMocks());

it('pays once near the work site, preserves the ghost and resumes the same real excavator after reload', async () => {
  const build = useBuildingStore();
  build.isPlacing = true;
  build.selectedBlueprintId = 'replicator_01';
  build.canPlace = true;
  await useInventoryStore().addItem(player, productionItem('iron', 5));
  const result = await deploy();
  if (!result.ok) throw new Error(result.message);
  const saved = result.building;
  expect(saved).toMatchObject({
    blueprintId: 'excavator_01',
    anchorVersion: 2,
    surfaceFrameVersion: 2,
    replacesQuarryId: source.id,
    globalPosition: target,
    position: { x: 500, y: 3, z: 0 },
    paidMaterials: { Iron: 3, Wire: 2, Regolith: 2 },
  });
  expect(build).toMatchObject({
    isPlacing: true,
    selectedBlueprintId: 'replicator_01',
    canPlace: true,
  });
  expect(stock('a-off')).toEqual(initial);
  expect(stock('b-near-player')).toEqual(initial);
  expect(stock()).toEqual(remaining);
  expect(stock(source.id)).toEqual({ regolith: 5 });
  expect(useInventoryStore().items[0].quantity).toBe(5);
  expect(useProductionStore().data.units[saved.id]).toBeUndefined();
  // A stale tab sees only the source. Its attempt cannot buy a second successor.
  build.placedBuildings = [...sites];
  expect(await deploy()).toEqual(result);
  await load();
  expect(quarryReplacement(source.id)).toEqual(saved);
  expect(await deploy()).toEqual(result);
  expect(stock()).toEqual(remaining);
  expect(useBuildingStore().placedBuildings).toHaveLength(sites.length + 1);
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
});

it('requires enabled local storage and consent for automation, and only manual dispatch uses the pack', async () => {
  await useInventoryStore().addItem(player, productionItem('iron', 3));
  useMaterialStore().useStorage = false;
  expect(quarryFunding(target, true)).toMatchObject({ useStorage: false, affordable: false });
  expect(await deploy()).toMatchObject({ ok: false, message: expect.stringContaining('Enable') });
  useMaterialStore().useStorage = true;
  await useProductionStore().transact(({ production }) => {
    unitFor(production, 'zone').stock.iron = 0;
    return '';
  });
  expect(quarryFunding(target, true)).toMatchObject({ missing: { Iron: 3 }, affordable: false });
  expect(await deploy()).toMatchObject({
    ok: false,
    message: expect.stringContaining('Storage Zones'),
  });
  expect(stock()).toEqual({ ...initial, iron: 0 });
  expect(useInventoryStore().items[0].quantity).toBe(3);
  expect(quarryFunding(target, false).affordable).toBe(true);
  expect(await deploy(false)).toMatchObject({ ok: true });
  await load();
  expect(stock()).toEqual({ ...remaining, iron: 0 });
  expect(useInventoryStore().items).toEqual([]);
});

it('cancels stale authorization before saving and refunds exactly once', async () => {
  const validate = vi.fn().mockReturnValueOnce(null).mockReturnValue('Permit cancelled.');
  expect(await deployQuarry(source.id, target, true, validate)).toEqual({
    ok: false,
    message: 'Permit cancelled.',
  });
  await load();
  expect(stock()).toEqual(initial);
  expect(quarryReplacement(source.id)).toBeUndefined();
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
});

it('restores an interrupted insert and permits one paid retry without duplicating a concurrent request', async () => {
  const add = IDBObjectStore.prototype.add;
  vi.spyOn(IDBObjectStore.prototype, 'add').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey
  ) {
    if (this.name === 'placed-structures')
      throw new DOMException('Disk full', 'QuotaExceededError');
    return add.call(this, value, key);
  });
  expect(await deploy()).toMatchObject({ ok: false });
  vi.restoreAllMocks();
  await load();
  expect(quarryReplacement(source.id)).toBeUndefined();
  expect(stock()).toEqual(initial);
  const [first, second] = await Promise.all([deploy(), deploy()]);
  expect(first.ok).toBe(true);
  expect(second.ok).toBe(false);
  await load();
  expect(stock()).toEqual(remaining);
  expect(useBuildingStore().placedBuildings).toHaveLength(sites.length + 1);
});

it('never pays to replace a source deleted by a different client', async () => {
  const db = await openDB('game-buildings');
  await db.delete('placed-structures', source.id);
  db.close();
  expect(await deploy()).toMatchObject({ ok: false });
  await load();
  expect(quarryReplacement(source.id)).toBeUndefined();
  expect(stock()).toEqual(initial);
});

it('validates the paid draft against the latest save instead of the previous local snapshot', async () => {
  useProductionStore().data.units[source.id].stock.regolith = 0;
  const result = await deployQuarry(source.id, target, true, (latest) =>
    latest.units[source.id].stock.regolith ? 'Old load still waiting.' : null
  );
  expect(result).toEqual({ ok: false, message: 'Old load still waiting.' });
  await load();
  expect(stock()).toEqual(initial);
  expect(quarryReplacement(source.id)).toBeUndefined();
});

it('reconciles an interrupted receipt close after a durable insert without refunding or paying twice', async () => {
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: unknown,
    key?: IDBValidKey
  ) {
    if (key === CONSTRUCTION_PAYMENTS_KEY && value && !Object.keys(value).length)
      throw new DOMException('Disk full', 'QuotaExceededError');
    return put.call(this, value, key);
  });
  const result = await deploy();
  vi.restoreAllMocks();
  if (!result.ok) throw new Error(result.message);
  expect(Object.keys(await useInventoryStore().readConstructionPayments())).toEqual([
    result.building.id,
  ]);
  await load();
  expect(await useInventoryStore().readConstructionPayments()).toEqual({});
  expect(await deploy()).toEqual(result);
  expect(stock()).toEqual(remaining);
  expect(useBuildingStore().placedBuildings).toHaveLength(sites.length + 1);
});

it('checks new obstacles from other clients in the same transaction as the insert', async () => {
  const db = await openDB('game-buildings');
  await db.put('placed-structures', { ...source, id: 'other', globalPosition: target });
  db.close();
  expect(
    await deployQuarry(source.id, target, true, (_, saved) =>
      saved.some((s) => s.id === 'other') ? 'Site taken.' : null
    )
  ).toEqual({ ok: false, message: 'Site taken.' });
  await load();
  expect(stock()).toEqual(initial);
  expect(quarryReplacement(source.id)).toBeUndefined();
});
