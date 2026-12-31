import { beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Vector3, Quaternion } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { createCraftedItem } from '@/models/building';
import { freshStorage, savedInventory, observeWrites } from '@/tests/persistence/gameStorage';
freshStorage();

const fault = { inventory: false, building: false, refund: false };
beforeEach(async () => {
  setActivePinia(createPinia());
  observeWrites((name) => {
    if (name === 'game-buildings' && fault.building && fault.refund) fault.inventory = true;
    if (
      (name === 'game-inventory' && fault.inventory) ||
      (name === 'game-buildings' && fault.building)
    )
      throw Error('QuotaExceededError');
  });
  fault.inventory = false;
  fault.building = false;
  fault.refund = false;
  usePlayerStore().setPlayerId('durable');
  await useInventoryStore().addItem('durable', createCraftedItem('regolith', 5));
});
function begin() {
  const build = useBuildingStore();
  build.selectBlueprintToBuild('replicator_01');
  build.setPlacementStatus(true);
  return build;
}
function place(build: ReturnType<typeof useBuildingStore>, flattenTerrain = vi.fn()) {
  return build.confirmPlacement(new Vector3(1, 2, 3), Quaternion.Identity(), {
    regolithNeeded: 0,
    regolithYield: 0,
    flattenTerrain,
  });
}
test('failed structure write refunds materials, leaves the terrain unchanged and permits retry', async () => {
  const build = begin();
  const flatten = vi.fn();
  fault.building = true;
  expect(await place(build, flatten)).toBe(false);
  expect(build.placedBuildings).toHaveLength(0);
  expect(build.getResourceCount('Regolith')).toBe(5);
  expect((await savedInventory('durable'))?.[0].quantity).toBe(5);
  expect(flatten).not.toHaveBeenCalled();
  expect(build.isPlacing).toBe(true);
  expect(build.placementError).toBeTruthy();
  fault.building = false;
  expect(await place(build, flatten)).toBe(true);
  expect(build.placedBuildings).toHaveLength(1);
  expect(build.getResourceCount('Regolith')).toBe(2);
  expect(flatten).toHaveBeenCalledOnce();
  expect(build.placementError).toBeNull();
});
test('failed inventory debit cannot publish or reshape a building', async () => {
  const build = begin();
  const flatten = vi.fn();
  fault.inventory = true;
  expect(await place(build, flatten)).toBe(false);
  expect(build.placedBuildings).toHaveLength(0);
  expect(build.getResourceCount('Regolith')).toBe(5);
  expect(flatten).not.toHaveBeenCalled();
});
test('overlapping confirmations commit exactly one paid structure', async () => {
  await useInventoryStore().addItem('durable', createCraftedItem('regolith', 3));
  const build = begin();
  const results = await Promise.all([place(build), place(build)]);
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(build.placedBuildings).toHaveLength(1);
  expect(build.getResourceCount('Regolith')).toBe(5);
});

test('a failed refund must recover before a retry can charge materials again', async () => {
  const build = begin();
  fault.building = true;
  fault.refund = true;
  expect(await place(build)).toBe(false);
  expect(build.pendingPlacementRefund).not.toBeNull();
  expect(build.getResourceCount('Regolith')).toBe(2);
  expect(build.placementError).toContain('durable material recovery claim');
  fault.inventory = false;
  fault.building = false;
  fault.refund = false;
  expect(await place(build)).toBe(true);
  expect(build.getResourceCount('Regolith')).toBe(2);
  expect(build.pendingPlacementRefund).toBeNull();
});

test('restores an interrupted pack-only refund exactly once on reload', async () => {
  const build = begin();
  fault.building = fault.refund = true;
  expect(await place(build)).toBe(false);
  expect((await savedInventory('durable'))?.[0].quantity).toBe(2);
  fault.building = fault.refund = fault.inventory = false;
  for (let i = 0; i < 2; i++) {
    setActivePinia(createPinia());
    usePlayerStore().setPlayerId('durable');
    await useBuildingStore().initializeBuildingStore();
    expect(useBuildingStore().getResourceCount('Regolith')).toBe(5);
    expect(await useInventoryStore().readConstructionPayments()).toEqual({});
  }
});
