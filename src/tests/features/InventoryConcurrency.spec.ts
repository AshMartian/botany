import { beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { Quaternion, Vector3 } from '@babylonjs/core';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { createCraftedItem } from '@/models/building';

const state = vi.hoisted(() => ({
  data: new Map<string, any>(),
  failBuilding: false,
  failInventory: false,
  failRefund: false,
  gate: null as null | { entered: () => void; wait: Promise<void> },
}));
vi.mock('idb', () => ({
  openDB: vi.fn(async (name: string) => ({
    put: async (_store: string, value: any, key?: string) => {
      if (name === 'game-inventory' && state.gate) {
        const gate = state.gate;
        state.gate = null;
        gate.entered();
        await gate.wait;
      }
      if (name === 'game-buildings' && state.failBuilding && state.failRefund)
        state.failInventory = true;
      if (
        (name === 'game-buildings' && state.failBuilding) ||
        (name === 'game-inventory' && state.failInventory)
      )
        throw new Error('QuotaExceededError');
      state.data.set(`${name}:${key ?? value.id}`, structuredClone(value));
    },
    get: async (_store: string, key: string) => state.data.get(`${name}:${key}`),
    getAll: async () => [],
    delete: async () => undefined,
    close: vi.fn(),
  })),
}));
const playerId = 'inventory-concurrency';
beforeEach(async () => {
  setActivePinia(createPinia());
  state.data.clear();
  state.failBuilding = state.failInventory = state.failRefund = false;
  state.gate = null;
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
  state.gate = { entered, wait };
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
function saved() {
  return state.data.get(`game-inventory:${playerId}`) as any[];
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
  expect(quantity(saved(), 'iron')).toBe(2);
  expect(quantity(inventory.items, 'regolith')).toBe(5);
  expect(quantity(saved(), 'regolith')).toBe(5);
});

test('overlapping crafts pay for every output or reject the stale purchase', async () => {
  const inventory = useInventoryStore();
  const build = useBuildingStore();
  await inventory.addItem(playerId, createCraftedItem('iron_ore', 4));
  const gate = holdNextInventoryWrite();
  const first = build.craftRecipe('refine_iron_ore');
  await gate.started;
  const second = build.craftRecipe('refine_iron_ore');
  // Let the second request reach any unguarded asynchronous write before releasing the first.
  await Promise.resolve();
  await Promise.resolve();
  gate.release();
  const results = await Promise.all([first, second]);
  const outputs = results.filter((result) => result.success).length;
  expect(outputs).toBeGreaterThanOrEqual(1);
  expect(quantity(inventory.items, 'iron')).toBe(outputs);
  expect(quantity(inventory.items, 'iron_ore')).toBe(4 - outputs * 2);
  expect(quantity(saved(), 'iron')).toBe(outputs);
  expect(quantity(saved(), 'iron_ore')).toBe(4 - outputs * 2);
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
  expect(quantity(saved(), 'regolith')).toBe(7);
  expect(inventory.items.find((item) => item.stackId === stack.stackId)?.position).toEqual({
    type: 'hotbar',
    index: 3,
  });
  expect(saved().find((item) => item.stackId === stack.stackId)?.position).toEqual({
    type: 'hotbar',
    index: 3,
  });
});

test('batch crafting pays and commits the complete order atomically', async () => {
  const inv = useInventoryStore(),
    build = useBuildingStore();
  await inv.addItem(playerId, createCraftedItem('iron_ore', 10));
  expect((await build.craftRecipe('refine_iron_ore', 5)).success).toBe(true);
  expect(quantity(inv.items, 'iron')).toBe(5);
  expect(quantity(inv.items, 'iron_ore')).toBe(0);
  expect(quantity(saved(), 'iron')).toBe(5);
});
test('rejects insufficient or invalid batch orders without partial payment', async () => {
  const inv = useInventoryStore(),
    build = useBuildingStore();
  await inv.addItem(playerId, createCraftedItem('iron_ore', 4));
  for (const batches of [3, 0, -1, 1.5, 101, NaN])
    expect((await build.craftRecipe('refine_iron_ore', batches)).success).toBe(false);
  expect(quantity(inv.items, 'regolith')).toBe(8);
  expect(quantity(inv.items, 'iron')).toBe(0);
});
test('a failed batch save retains every ingredient and produces no output', async () => {
  const inv = useInventoryStore();
  await inv.addItem(playerId, createCraftedItem('iron_ore', 4));
  state.failInventory = true;
  expect((await useBuildingStore().craftRecipe('refine_iron_ore', 2)).success).toBe(false);
  expect(quantity(inv.items, 'regolith')).toBe(8);
  expect(quantity(inv.items, 'iron')).toBe(0);
});
