import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { FrozenCO2, WaterIce, Silicon } from '@/models/inventory/items';

let player: string;
beforeEach(async () => {
  setActivePinia(createPinia());
  player = 'polar-crafting-' + Math.random();
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
});

it('melts H2O ice into water and never substitutes frozen CO2', async () => {
  const inventory = useInventoryStore(),
    building = useBuildingStore();
  await inventory.addItem(player, new FrozenCO2(1));
  expect((await building.craftRecipe('melt_water_ice')).success).toBe(false);
  await inventory.addItem(player, new WaterIce(1));
  expect((await building.craftRecipe('melt_water_ice')).success).toBe(true);
  expect(building.getResourceCount('Water Ice')).toBe(0);
  expect(building.getResourceCount('Water')).toBe(1);
  expect(building.getResourceCount('Frozen CO2')).toBe(1);
});

it('requires a Replicator and consumes a finite coolant canister for extra wafer recovery', async () => {
  const inventory = useInventoryStore(),
    building = useBuildingStore();
  await inventory.addItem(player, new FrozenCO2(1));
  await inventory.addItem(player, new Silicon(2));
  expect((await building.craftRecipe('cryogenic_wafers')).success).toBe(false);
  expect(building.getResourceCount('Frozen CO2')).toBe(1);
  building.placedBuildings.push({
    id: 'cryogenic-replicator',
    blueprintId: 'replicator_01',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: player,
  });
  expect((await building.craftRecipe('cryogenic_wafers')).success).toBe(true);
  expect(building.getResourceCount('Frozen CO2')).toBe(0);
  expect(building.getResourceCount('Silicon')).toBe(0);
  expect(building.getResourceCount('Silicon Wafer')).toBe(3);
  expect((await building.craftRecipe('cryogenic_wafers')).success).toBe(false);
});
