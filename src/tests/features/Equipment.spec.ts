import 'fake-indexeddb/auto';
import {seedSites, freshStorage} from '../persistence/gameStorage';
import { levelStart } from '@/models/ColonyLevels';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import {
  CraftingRegistry,
  createCraftedItem,
  type CraftableItemId,
} from '@/models/building/CraftingRecipe';
import { gearIds, equipment } from '@/models/inventory/Equipment';
import { advanceProduction, newProduction, recipeInputs } from '@/models/machines/Production';
import { SEEDER } from '@/models/machines/Irrigation';
import { v4 } from 'uuid';

freshStorage();
let player: string;
const site = (blueprintId: string) => ({
  id: 'station',
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: player,
});
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  player = v4();
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
});
async function give(id: CraftableItemId, count = 1) {
  const inventory = useInventoryStore();
  expect(await inventory.addItem(player, createCraftedItem(id, count))).toBe(count);
  const stack = inventory.getItemById(id);
  if (!stack) throw Error('Missing ' + id);
  return stack.stackId;
}
it.each(gearIds)('crafts %s through paid orders and recognizes the resulting stack', async (id) => {
  const buildings = useBuildingStore();
  buildings.placedBuildings.push(site('replicator_01'));
  const recipe = CraftingRegistry.getById('craft_' + id);
  if (!recipe) throw Error('Missing recipe for ' + id);
  const colony = useColonyStore();
  const inventory = useInventoryStore();
  const level = equipment[id].level;
  for (const [input, amount] of Object.entries(recipeInputs(recipe.id)))
    await give(input as CraftableItemId, amount);
  if (level > 1) {
    colony.data.xp = levelStart(level) - 1;
    expect((await buildings.craftRecipe(recipe.id)).success).toBe(false);
  }
  colony.data.xp = levelStart(level);
  expect(colony.level).toBe(level);
  expect(await buildings.craftRecipe(recipe.id)).toMatchObject({ success: true });
  expect(inventory.items).toHaveLength(1);
  expect(inventory.items[0]).toMatchObject({ id, quantity: 1, stackable: false });
  await inventory.useItem(player, inventory.items[0].stackId);
  expect(inventory.loadout[equipment[id].slot]?.id).toBe(id);
});
it('blocks a locked queued jetpack without spending production stock', () => {
  const state = newProduction();
  const stock = recipeInputs('craft_jetpack');
  state.units.station = { recipeId: 'craft_jetpack', stock: { ...stock }, progress: 0, batches: 1 };
  const tick = (level: number) =>
    advanceProduction(state, [site('replicator_01')], () => 1, {}, undefined, 60, level);
  for (let i = 0; i < 21; i++) tick(1);
  expect(state.units.station.stock).toEqual(stock);
  for (let i = 0; i < 20; i++) tick(2);
  expect(state.units.station.stock.jetpack).toBe(1);
});
it('follows selected slots, swaps packs exclusively and restores owned gear without duplicates', async () => {
  const inv = useInventoryStore();
  const pick = await give('pickaxe');
  const shovel = await give('shovel');
  const pack = await give('jetpack');
  const wings = await give('glide_wings');
  const armor = await give('impact_armor');
  for (const item of [pick, shovel, pack, wings, armor])
    expect(await inv.equipItem(player, item)).toBe(true);
  expect(inv.loadout.hand?.stackId).toBe(shovel);
  inv.setActiveHotbarSlot(0);
  expect(usePlayerStore().getEquippedToolId(player)).toBe('pickaxe');
  expect(inv.getItemByStackId(pack)?.equipped).toBe(false);
  inv.setActiveHotbarSlot(8);
  expect(inv.loadout.hand).toBeUndefined();
  await inv.moveItem(player, pick, { type: 'hotbar', index: 8 });
  expect(inv.loadout.hand?.id).toBe('pickaxe');
  setActivePinia(createPinia());
  const fresh = useInventoryStore();
  await fresh.initializeInventory(player);
  expect(fresh.items).toHaveLength(5);
  expect(fresh.loadout.back?.stackId).toBe(wings);
  expect(fresh.loadout.armor?.stackId).toBe(armor);
  await fresh.removeItem(player, wings);
  expect(fresh.loadout.back).toBeUndefined();
  expect(await fresh.equipItem(player, wings)).toBe(false);
});
it('only feeds a powered bed with the can in hand, refunds failed saves and matures once', async () => {
  const buildings = useBuildingStore(),
    machines = useMachineStore(),
    inv = useInventoryStore();
  buildings.placedBuildings.push(site(SEEDER));
  machines.activeBuildingId = 'station';
  const feed = () => machines.feedMoss('station');
  await give('water', 3);
  const can = await give('nutrient_can');
  expect(await feed()).toBe(false);
  await inv.equipItem(player, can);
  expect(await feed()).toBe(false);
  buildings.placedBuildings.push({ ...site('solar_array_01'), id: 'generator' });
  await seedSites(buildings.placedBuildings);
  vi.spyOn(buildings, 'saveIrrigation').mockRejectedValueOnce(new Error('quota'));
  expect(await feed()).toBe(false);
  expect(inv.getItemById('water')?.quantity).toBe(3);
  expect(await Promise.all([feed(), feed(), feed()])).toEqual([true, true, false]);
  expect(inv.getItemById('water')?.quantity).toBe(1);
  expect(buildings.placedBuildings[0].irrigatedLitres).toBe(2);
  expect(useColonyStore().data).toMatchObject({ green: true, xp: 10 });
});

it('puts a held tool away with a full inventory and keeps its quick slot', async () => {
  const inv=useInventoryStore();
  const stack=await give('pickaxe');
  expect(await inv.equipItem(player,stack)).toBe(true);
  inv.maxInventorySize=0;
  expect(await inv.equipItem(player,stack,true)).toBe(true);
  expect(inv.loadout.hand).toBeUndefined();
  expect(inv.activeHotbarSlot).toBe(-1);
  expect(inv.getItemByStackId(stack)?.position.type).toBe('hotbar');
  inv.setActiveHotbarSlot(0);
  expect(inv.loadout.hand?.stackId).toBe(stack);
  inv.setActiveHotbarSlot(-1);
  expect(inv.activeHotbarItem).toBeUndefined();
});

it('hand-crafts a starter shovel from two loose iron without a station, silicon, water or regolith', async () => {
  const buildings = useBuildingStore();
  await give('iron', 2);
  expect(buildings.placedBuildings).toHaveLength(0);
  expect((await buildings.craftRecipe('craft_shovel')).success).toBe(true);
  expect(useInventoryStore().items.map((i) => [i.id, i.quantity])).toEqual([['shovel', 1]]);
});
it.each(['assemble_field_auger', 'craft_auger'])('gates %s at level three for hand and automatic orders while preserving owned legacy tools', async (id) => {
  const buildings = useBuildingStore(), colony = useColonyStore(), pack = useInventoryStore();
  buildings.placedBuildings.push(site('replicator_01'));
  for (const [input, amount] of Object.entries(recipeInputs(id))) await give(input as CraftableItemId, amount);
  colony.data.xp = levelStart(3) - 1;
  const before = JSON.stringify(pack.items);
  expect(await buildings.craftRecipe(id)).toMatchObject({ success: false });
  expect(JSON.stringify(pack.items)).toBe(before);
  const state = newProduction(), stock = recipeInputs(id);
  state.units.station = { recipeId: id, stock: { ...stock }, progress: 0, batches: 1 };
  for (let i = 0; i < 25; i++) advanceProduction(state, [site('replicator_01')], () => 1, {}, undefined, 60, 2);
  expect(state.units.station.stock).toEqual(stock);
  expect(state.units.station.batches).toBe(1);
  colony.data.xp = levelStart(3);
  expect((await buildings.craftRecipe(id)).success).toBe(true);
  colony.data.xp = 0;
  expect(await pack.equipItem(player, pack.getItemById('auger')!.stackId)).toBe(true);
  expect(pack.loadout.hand?.id).toBe('auger');
});
