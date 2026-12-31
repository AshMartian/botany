import { beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Quaternion, Vector3 } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { createCraftedItem } from '@/models/building';

import { freshStorage, savedInventory, observeWrites } from '@/tests/persistence/gameStorage';
freshStorage();

import { SaveSession } from '@/services/saves/session';
const state = { failBuilding: false, failInventory: false, failRefund: false };
const playerId = 'inventory-concurrency';
beforeEach(async () => {
  setActivePinia(createPinia());
  observeWrites((name) => {
    if (name === 'game-buildings' && state.failBuilding && state.failRefund)
      state.failInventory = true;
    if (
      (name === 'game-buildings' && state.failBuilding) ||
      (name === 'game-inventory' && state.failInventory)
    )
      throw new Error('QuotaExceededError');
  });
  state.failBuilding = state.failInventory = state.failRefund = false;
  usePlayerStore().setPlayerId(playerId);
  await useInventoryStore().addItem(playerId, createCraftedItem('regolith', 8));
});
function holdNextInventoryWrite() {
  let release!: () => void;
  let entered!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const execute = SaveSession.prototype.execute;
  const spy = vi.spyOn(SaveSession.prototype, 'execute').mockImplementation(async function (
    this: SaveSession,
    command
  ) {
    const result = await execute.call(this, command);
    if (command.op === 'put' && command.store === 'player-inventories') {
      spy.mockRestore();
      entered();
      await wait;
    }
    return result;
  });
  return { started, release };
}
function beginPlacement() {
  const build = useBuildingStore();
  build.selectBlueprintToBuild('replicator_01');
  build.setPlacementStatus(true);
  return build;
}
function place(build: ReturnType<typeof useBuildingStore>) {
  return build.confirmPlacement(new Vector3(1, 2, 3), Quaternion.Identity());
}
function quantity(items: any[], id: string) {
  return items
    .filter((item) => item.id.toLowerCase() === id)
    .reduce((sum, item) => sum + item.quantity, 0);
}
async function saved() {
  const result = await savedInventory(playerId);
  if (!result) throw Error('Missing inventory save.');
  return result;
}

test('pickup queued during placement payment survives in memory and storage', async () => {
  const inventory = useInventoryStore();
  const build = beginPlacement();
  const gate = holdNextInventoryWrite();
  const placement = place(build);
  await gate.started;
  const pickup = inventory.addItem(playerId, createCraftedItem('iron', 2));
  gate.release();
  expect(await placement).toBe(true);
  await pickup;
  expect(quantity(inventory.items, 'iron')).toBe(2);
  expect(quantity(await saved(), 'iron')).toBe(2);
  expect(quantity(inventory.items, 'regolith')).toBe(5);
  expect(quantity(await saved(), 'regolith')).toBe(5);
});

test('overlapping crafts pay for every output or reject the stale purchase', async () => {
  const inventory = useInventoryStore();
  const build = useBuildingStore();
  await inventory.addItem(playerId, createCraftedItem('iron', 4));
  const gate = holdNextInventoryWrite();
  const first = build.craftRecipe('craft_wire');
  await gate.started;
  const second = build.craftRecipe('craft_wire');
  // Let the second request reach any unguarded asynchronous write before releasing the first.
  await Promise.resolve();
  await Promise.resolve();
  gate.release();
  const results = await Promise.all([first, second]);
  const outputs = results.filter((result) => result.success).length;
  expect(outputs).toBeGreaterThanOrEqual(1);
  expect(quantity(inventory.items, 'wire')).toBe(outputs * 3);
  expect(quantity(inventory.items, 'iron')).toBe(4 - outputs * 2);
  expect(quantity(await saved(), 'wire')).toBe(outputs * 3);
  expect(quantity(await saved(), 'iron')).toBe(4 - outputs * 2);
});

test('refund recovery preserves a later pickup and moved stack before retrying placement', async () => {
  const inventory = useInventoryStore();
  const build = beginPlacement();
  state.failBuilding = state.failRefund = true;
  expect(await place(build)).toBe(false);
  expect(build.pendingPlacementRefund).not.toBeNull();
  state.failBuilding = state.failRefund = state.failInventory = false;
  await inventory.addItem(playerId, createCraftedItem('regolith', 2));
  const stack = inventory.items.find((item) => item.id.toLowerCase() === 'regolith');
  if (!stack) throw new Error('Expected recovered regolith stack');
  await inventory.moveItem(playerId, stack.stackId, { type: 'hotbar', index: 3 });
  expect(await place(build)).toBe(true);
  expect(build.pendingPlacementRefund).toBeNull();
  expect(quantity(inventory.items, 'regolith')).toBe(7);
  expect(quantity(await saved(), 'regolith')).toBe(7);
  expect(inventory.items.find((item) => item.stackId === stack.stackId)?.position).toEqual({
    type: 'hotbar',
    index: 3,
  });
  expect((await saved()).find((item) => item.stackId === stack.stackId)?.position).toEqual({
    type: 'hotbar',
    index: 3,
  });
});

test('batch crafting pays and commits the complete order atomically', async () => {
  const inv = useInventoryStore(),
    build = useBuildingStore();
  await inv.addItem(playerId, createCraftedItem('iron', 10));
  expect((await build.craftRecipe('craft_wire', 5)).success).toBe(true);
  expect(quantity(inv.items, 'wire')).toBe(15);
  expect(quantity(inv.items, 'iron')).toBe(0);
  expect(quantity(await saved(), 'wire')).toBe(15);
});
test('rejects insufficient or invalid batch orders without partial payment', async () => {
  const inv = useInventoryStore(),
    build = useBuildingStore();
  await inv.addItem(playerId, createCraftedItem('iron', 4));
  for (const batches of [3, 0, -1, 1.5, 101, NaN])
    expect((await build.craftRecipe('craft_wire', batches)).success).toBe(false);
  expect(quantity(inv.items, 'regolith')).toBe(8);
  expect(quantity(inv.items, 'wire')).toBe(0);
});
test('a failed batch save retains every ingredient and produces no output', async () => {
  const inv = useInventoryStore();
  await inv.addItem(playerId, createCraftedItem('iron', 4));
  state.failInventory = true;
  expect((await useBuildingStore().craftRecipe('craft_wire', 2)).success).toBe(false);
  expect(quantity(inv.items, 'regolith')).toBe(8);
  expect(quantity(inv.items, 'wire')).toBe(0);
});

test('keeps ownership and revisions across distinct Pinia action proxies', async () => {
  const inventory = useInventoryStore();
  const nested = new Proxy(inventory, {});
  const commit = inventory.commitProductionDraft;
  vi.spyOn(inventory, 'commitProductionDraft').mockImplementation((...args) =>
    commit.apply(nested, args)
  );
  const result = await inventory.productionTransaction(playerId, () => 'owned');
  expect(result.success).toBe(true);
  expect(await nested.commitItems(playerId, inventory.items)).toBe(true);
  expect(quantity(await saved(), 'regolith')).toBe(8);
});

test('a retained production commit cannot borrow a later inventory command', async () => {
  const inventory = useInventoryStore();
  const retained = await inventory.withExclusiveProductionAccess(
    playerId,
    async (commit) => commit
  );
  const edit = vi.fn(() => 'stale');
  await inventory.withExclusiveProductionAccess(playerId, async (commit) => {
    await expect(retained(edit)).rejects.toThrow('ownership');
    expect(edit).not.toHaveBeenCalled();
    expect((await commit(() => '')).success).toBe(true);
  });
});
