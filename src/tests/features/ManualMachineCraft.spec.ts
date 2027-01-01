import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useColonyStore } from '@/stores/colonyStore';
import { usePlayerStore } from '@/stores/playerStore';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { advanceProduction, productionItem, unitFor } from '@/models/machines/Production';
import { availableCraftBuffer } from '@/models/machines/MaterialAccess';
import { manualCraft } from '@/views/gui/manualCraft';
import {
  freshStorage,
  observeWrites,
  savedInventory,
  seedProduction,
} from '@/tests/persistence/gameStorage';

freshStorage();
const player = 'manual-machine';
function site(id: string, blueprintId = 'replicator_01', x = 0): PlacedBuildingData {
  return {
    id,
    blueprintId,
    position: { x, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: player,
  };
}
const station = site('station');
const depot = site('depot', 'storage_depot_01');
const iron = () =>
  useInventoryStore()
    .items.filter((i) => i.id === 'iron')
    .reduce((n, i) => n + i.quantity, 0);
const wire = () =>
  useInventoryStore()
    .items.filter((i) => i.id === 'wire')
    .reduce((n, i) => n + i.quantity, 0);
const craft = (batches = 1) =>
  useBuildingStore().craftRecipe('craft_wire', batches, undefined, station.id);
async function stock(id: string, value: Record<string, number>) {
  unitFor(useProductionStore().data, id).stock = value;
  await seedProduction();
}
beforeEach(async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  useBuildingStore().placedBuildings = [station];
  useMaterialStore().useStorage = true;
  vi.spyOn(useMaterialStore(), 'center').mockReturnValue({ x: 0, y: 0, z: 0 });
  vi.spyOn(useMaterialStore(), 'spatialOrigin').mockReturnValue({ x: 0, z: 0 });
  useProductionStore().ready = true;
});

it('quotes partial batches and crafts from its own buffer without a depot or pack inputs', async () => {
  await stock(station.id, { iron: 4 });
  const recipe = CraftingRegistry.getById('craft_wire')!;
  expect(manualCraft(recipe, 5, station.id)).toMatchObject({ ok: true, amount: 2 });
  expect(useMaterialStore().count('Iron')).toBe(0);
  expect(useMaterialStore().count('Iron', station.id)).toBe(4);
  expect(useBuildingStore().canCraftRecipe(recipe.id, 2, station.id).ok).toBe(true);
  expect((await craft(2)).success).toBe(true);
  expect(unitFor(useProductionStore().data, station.id).stock.iron).toBe(0);
  expect(wire()).toBe(6);
  expect((await savedInventory(player))?.find((i) => i.id === 'wire')?.quantity).toBe(6);
});

it('debits the buffer, then pack, then nearby depot exactly once', async () => {
  useBuildingStore().placedBuildings.push(depot, site('other'));
  await stock(station.id, { iron: 1 });
  await stock(depot.id, { iron: 7 });
  await stock('other', { iron: 99 });
  await useInventoryStore().addItem(player, productionItem('iron', 2));
  expect((await craft(2)).success).toBe(true);
  expect(iron()).toBe(0);
  expect(wire()).toBe(6);
  expect(unitFor(useProductionStore().data, station.id).stock.iron).toBe(0);
  expect(unitFor(useProductionStore().data, depot.id).stock.iron).toBe(6);
  expect(unitFor(useProductionStore().data, 'other').stock.iron).toBe(99);
});

it('excludes far, disabled, unrelated buffers and honors storage opt-out', async () => {
  useBuildingStore().placedBuildings.push(
    depot,
    site('far', 'storage_depot_01', 301),
    site('other')
  );
  await stock(station.id, { iron: 1 });
  await stock(depot.id, { iron: 2 });
  await stock('far', { iron: 50 });
  await stock('other', { iron: 50 });
  useColonyStore().data.disabled[depot.id] = true;
  expect(useMaterialStore().count('Iron', station.id)).toBe(1);
  expect((await craft()).success).toBe(false);
  delete useColonyStore().data.disabled[depot.id];
  useMaterialStore().useStorage = false;
  expect(useMaterialStore().count('Iron', station.id)).toBe(1);
  await useInventoryStore().addItem(player, productionItem('iron', 1));
  expect((await craft()).success).toBe(true);
  expect(unitFor(useProductionStore().data, depot.id).stock.iron).toBe(2);
});

it('protects only the current processing batch while freeing future queue material', async () => {
  const unit = unitFor(useProductionStore().data, station.id);
  Object.assign(unit, {
    recipeId: 'craft_wire',
    batches: 4,
    progress: 5,
    stock: { iron: 4 },
    upcoming: [{ recipeId: 'craft_wire', batches: 3 }],
  });
  await seedProduction();
  expect(availableCraftBuffer(unit).iron).toBe(2);
  expect(manualCraft(CraftingRegistry.getById('craft_wire')!, 3, station.id).amount).toBe(1);
  expect((await craft()).success).toBe(true);
  expect(unitFor(useProductionStore().data, station.id).stock.iron).toBe(2);
  expect((await craft()).success).toBe(false);
  expect(unitFor(useProductionStore().data, station.id).progress).toBe(5);
  const state = useProductionStore().data;
  for (let i = 0; i < 15; i++) advanceProduction(state, [station], () => 1, {});
  expect(unitFor(state, station.id).stock).toEqual({ iron: 0, wire: 3 });
  expect(unitFor(state, station.id).batches).toBe(3);
  expect(wire()).toBe(3); // Manual output remains separate in the pack.
  for (let i = 0; i < 50; i++) advanceProduction(state, [station], () => 1, {});
  expect(unitFor(state, station.id).stock).toEqual({ iron: 0, wire: 3 });
  expect(unitFor(state, station.id).progress).toBe(0);
  expect(unitFor(state, station.id).batches).toBe(3);
  expect(unitFor(state, station.id).status).toBe('Waiting for ingredients');
});

it('rechecks a batch that started after the quote even when its stock is unchanged', async () => {
  await stock(station.id, { iron: 2 });
  expect(useBuildingStore().canCraftRecipe('craft_wire', 1, station.id).ok).toBe(true);
  const production = useProductionStore();
  expect(
    await production.transact(({ production: durable }) => {
      Object.assign(unitFor(durable, station.id), {
        recipeId: 'craft_wire',
        batches: 1,
        progress: 5,
      });
      return 'The automatic batch started.';
    })
  ).toBe(true);
  // The UI still holds its pre-start progress, with the same two physical inputs.
  unitFor(production.data, station.id).progress = 0;
  expect(useBuildingStore().canCraftRecipe('craft_wire', 1, station.id).ok).toBe(true);
  expect((await craft()).success).toBe(false);
  expect(wire()).toBe(0);
  expect(
    await production.transact(({ production: durable }) => {
      expect(unitFor(durable, station.id)).toMatchObject({
        progress: 5,
        batches: 1,
        stock: { iron: 2 },
      });
      return 'Read the protected batch.';
    })
  ).toBe(true);
  expect(unitFor(production.data, station.id).progress).toBe(5);
});

it('rejects stale buffer quotes against durable stock without producing output', async () => {
  await stock(station.id, { iron: 2 });
  expect(useBuildingStore().canCraftRecipe('craft_wire', 1, station.id).ok).toBe(true);
  await useProductionStore().transact(({ production }) => {
    unitFor(production, station.id).stock.iron = 0;
    return 'Another operation spent the stock.';
  });
  // Simulate a stale UI quote; the transaction must read the durable version.
  unitFor(useProductionStore().data, station.id).stock.iron = 2;
  expect((await craft()).success).toBe(false);
  expect(wire()).toBe(0);
  expect((await savedInventory(player))?.find((i) => i.id === 'wire')).toBeUndefined();
});

it('keeps both buffer and depot stock when saving fails', async () => {
  useBuildingStore().placedBuildings.push(depot);
  await stock(station.id, { iron: 1 });
  await stock(depot.id, { iron: 1 });
  observeWrites((name) => {
    if (name === 'game-inventory') throw Error('QuotaExceededError');
  });
  expect((await craft()).success).toBe(false);
  expect(unitFor(useProductionStore().data, station.id).stock.iron).toBe(1);
  expect(unitFor(useProductionStore().data, depot.id).stock.iron).toBe(1);
  expect(wire()).toBe(0);
});

it('rejects a full output pack before charging any source', async () => {
  await stock(station.id, { iron: 2 });
  useInventoryStore().maxInventorySize = 1;
  await useInventoryStore().addItem(player, productionItem('regolith', 1));
  expect((await craft()).message).toBe('Inventory is full.');
  expect(unitFor(useProductionStore().data, station.id).stock.iron).toBe(2);
  expect(wire()).toBe(0);
});

it.each(['finite', 'repeat'])('runs %s automation from only its own buffer', async (mode) => {
  useBuildingStore().placedBuildings.push(depot);
  await stock(station.id, { iron: 2 });
  await stock(depot.id, { iron: 20 });
  await useInventoryStore().addItem(player, productionItem('iron', 20));
  const production = useProductionStore();
  expect(
    await (mode === 'finite'
      ? production.configureProcessor(station.id, 'craft_wire', 2)
      : production.setRepeatRecipe(station.id, 'craft_wire'))
  ).toBe(true);
  const state = production.data;
  for (let i = 0; i < 70; i++) advanceProduction(state, [station, depot], () => 1, {});
  expect(unitFor(state, station.id).stock.wire).toBe(3);
  expect(unitFor(state, depot.id).stock.iron).toBe(20);
  expect(iron()).toBe(20);
  expect(wire()).toBe(0);
  expect(unitFor(state, station.id).status).toMatch(/Waiting for ingredients/);
});

it('reports only the selected buffer items held by a started batch as in use', async () => {
  const unit = unitFor(useProductionStore().data, station.id);
  Object.assign(unit, { stock: { iron: 8 }, recipeId: 'craft_wire', batches: 4, progress: 5 });
  unit.upcoming = [{ recipeId: 'craft_wire', batches: 9 }];
  const materials = useMaterialStore();
  expect(materials.count('Iron', station.id)).toBe(6);
  expect(materials.reservedCraft('Iron', station.id)).toBe(2);
  expect(materials.reservedCraft('Iron')).toBe(0);
  expect(materials.reservedCraft('Iron', 'other')).toBe(0);
  expect(materials.reservedCraft('Silicon', station.id)).toBe(0);
  unit.progress = 0;
  expect(materials.count('Iron', station.id)).toBe(8);
  expect(materials.reservedCraft('Iron', station.id)).toBe(0);
});
