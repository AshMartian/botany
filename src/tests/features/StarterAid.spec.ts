import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
const key = 'terraform-colony-v1';
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('aid-test');
  const inv = useInventoryStore();
  await inv.initializeInventory('aid-test');
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], 'aid-test');
  db.close();
  inv.items = [];
});
const pad = (id: string) => ({ id, blueprintId: 'landing_pad_01', position: { x: 0, y: 0, z: 0 } });
it('provides one four-unit starter shipment across multiple pads and reloads', async () => {
  const c = useColonyStore();
  c.setRoute('one', 'iron');
  c.setRoute('two', 'wire');
  expect(c.data.flights.two).toBeUndefined();
  for (let i = 0; i < 60; i++) c.tick([pad('one'), pad('two')], new Map(), 1, 0);
  await c.unload('one');
  await c.unload('one');
  expect(useInventoryStore().items.find((i) => i.id === 'iron')?.quantity).toBe(4);
  for (let i = 0; i < 180; i++) c.tick([pad('one')], new Map(), 1, 0);
  expect(c.data.flights.one.waiting).toBe(0);
  expect(c.data.flights.one.elapsed).toBe(0);
  c.save();
  setActivePinia(createPinia());
  const restored = useColonyStore();
  restored.setRoute('new', 'wire');
  expect(restored.data.flights.new).toBeUndefined();
});
it('atomically remembers a cargo claim when the colony receipt cannot be saved', async () => {
  const c = useColonyStore();
  c.setRoute('one', 'iron');
  c.data.flights.one.waiting = 4;
  c.save();
  const set = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('disk full');
  });
  try {
    await c.unload('one');
  } finally {
    set.mockRestore();
  }
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('aid-test');
  const inv = useInventoryStore();
  await inv.initializeInventory('aid-test');
  const restored = useColonyStore();
  await restored.unload('one');
  expect(inv.items.find((i) => i.id === 'iron')?.quantity).toBe(4);
  expect(restored.data.flights.one.waiting).toBe(0);
});
it('preserves legacy landed cargo once per pad without enabling another free flight', async () => {
  localStorage.setItem(
    key,
    JSON.stringify({ flights: { old: { item: 'wire', waiting: 4, enabled: true, elapsed: 0 } } })
  );
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('aid-test');
  await useInventoryStore().initializeInventory('aid-test');
  const c = useColonyStore();
  expect(c.data.flights.old.waiting).toBe(4);
  await c.unload('old');
  expect(useInventoryStore().items.find((i) => i.id === 'wire')?.quantity).toBe(4);
  c.setRoute('new', 'iron');
  expect(c.data.flights.new).toBeUndefined();
});
it('retains the shipment when the inventory cannot fit the complete load', async () => {
  const c = useColonyStore();
  c.setRoute('one', 'iron');
  c.data.flights.one.waiting = 4;
  useInventoryStore().maxInventorySize = 0;
  await c.unload('one');
  expect(c.data.flights.one.waiting).toBe(4);
  useInventoryStore().maxInventorySize = 100;
  await c.unload('one');
  expect(c.data.flights.one.waiting).toBe(0);
});

it('does not reserve or launch aid when the request cannot be saved', () => {
  const c = useColonyStore();
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('disk full');
  });
  try {
    c.setRoute('pad', 'iron');
    expect(c.data.aidState).toBe('available');
    expect(c.data.flights.pad).toBeUndefined();
    expect(c.message).toMatch(/not saved/);
  } finally {
    write.mockRestore();
  }
});
it('allows only the lowest stable legacy flight to finish, even after reload', () => {
  localStorage.setItem(
    key,
    JSON.stringify({
      flights: {
        z: { item: 'wire', enabled: true, elapsed: 20, waiting: 0 },
        a: { item: 'iron', enabled: true, elapsed: 30, waiting: 0 },
      },
    })
  );
  setActivePinia(createPinia());
  const c = useColonyStore();
  expect(c.data.aidPadId).toBe('a');
  expect(c.data.flights.z.enabled).toBe(false);
  c.save();
  setActivePinia(createPinia());
  const restored = useColonyStore();
  for (let i = 0; i < 60; i++) restored.tick([pad('a'), pad('z')], new Map(), 1, 0);
  expect(restored.data.flights.a.waiting).toBe(4);
  expect(restored.data.flights.z.waiting).toBe(0);
  expect(restored.data.aidState).toBe('used');
});
