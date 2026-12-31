import { hydrateRecords } from '@/services/GameRecords';
import { seedColony, failRecord, freshStorage } from '../persistence/gameStorage';
import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';

freshStorage();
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
  await c.setRoute('one', 'iron');
  await c.setRoute('two', 'wire');
  expect(c.data.flights.two).toBeUndefined();
  for (let i = 0; i < 60; i++) await c.tick([pad('one'), pad('two')], new Map(), 1, 0);
  await c.unload('one');
  await c.unload('one');
  expect(useInventoryStore().items.find((i) => i.id === 'iron')?.quantity).toBe(4);
  for (let i = 0; i < 180; i++) await c.tick([pad('one')], new Map(), 1, 0);
  expect(c.data.flights.one.waiting).toBe(0);
  expect(c.data.flights.one.elapsed).toBe(0);
  await seedColony();
  setActivePinia(createPinia());
  const restored = useColonyStore();
  await restored.setRoute('new', 'wire');
  expect(restored.data.flights.new).toBeUndefined();
});
it('atomically remembers a cargo claim when the colony receipt cannot be saved', async () => {
  const c = useColonyStore();
  await c.setRoute('one', 'iron');
  c.data.flights.one.waiting = 4;
  await seedColony();
  const set = failRecord();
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
  await hydrateRecords();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('aid-test');
  await useInventoryStore().initializeInventory('aid-test');
  const c = useColonyStore();
  expect(c.data.flights.old.waiting).toBe(4);
  await c.unload('old');
  expect(useInventoryStore().items.find((i) => i.id === 'wire')?.quantity).toBe(4);
  await c.setRoute('new', 'iron');
  expect(c.data.flights.new).toBeUndefined();
});
it('retains the shipment when the inventory cannot fit the complete load', async () => {
  const c = useColonyStore();
  await c.setRoute('one', 'iron');
  c.data.flights.one.waiting = 4;
  await seedColony();
  useInventoryStore().maxInventorySize = 0;
  await c.unload('one');
  expect(c.data.flights.one.waiting).toBe(4);
  useInventoryStore().maxInventorySize = 100;
  await c.unload('one');
  expect(c.data.flights.one.waiting).toBe(0);
});

it('does not reserve or launch aid when the request cannot be saved', async () => {
  const c = useColonyStore();
  const write = failRecord();
  try {
    await c.setRoute('pad', 'iron');
    expect(c.data.aidState).toBe('available');
    expect(c.data.flights.pad).toBeUndefined();
    expect(c.message).toMatch(/save failed/);
  } finally {
    write.mockRestore();
  }
});
it('allows only the lowest stable legacy flight to finish, even after reload', async () => {
  localStorage.setItem(
    key,
    JSON.stringify({
      flights: {
        z: { item: 'wire', enabled: true, elapsed: 20, waiting: 0 },
        a: { item: 'iron', enabled: true, elapsed: 30, waiting: 0 },
      },
    })
  );
  await hydrateRecords();
  setActivePinia(createPinia());
  const c = useColonyStore();
  expect(c.data.aidPadId).toBe('a');
  expect(c.data.flights.z.enabled).toBe(false);
  await seedColony();
  setActivePinia(createPinia());
  const restored = useColonyStore();
  for (let i = 0; i < 60; i++) await restored.tick([pad('a'), pad('z')], new Map(), 1, 0);
  expect(restored.data.flights.a.waiting).toBe(4);
  expect(restored.data.flights.z.waiting).toBe(0);
  expect(restored.data.aidState).toBe('used');
});

it.each(['aid', 'trade'])(
  'uses both durable rows when another store reserved %s first',
  async (first) => {
    const { useProductionStore } = await import('@/stores/productionStore');
    const { useBuildingStore } = await import('@/stores/buildingStore');
    const a = useColonyStore(),
      b = createPinia();
    setActivePinia(b);
    usePlayerStore().setPlayerId('aid-test');
    await useInventoryStore().initializeInventory('aid-test');
    const p = useProductionStore();
    await p.load();
    useBuildingStore().placedBuildings = ['pad', 'source', 'dest'].map((id) => ({
      ...pad(id),
      blueprintId: id === 'pad' ? 'landing_pad_01' : 'storage_depot_01',
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'aid-test',
    }));
    const trade = () => p.configureTrade('pad', 'silicon', 'source', 'dest', true);
    if (first === 'aid') {
      expect(await a.setRoute('pad', 'iron')).toBe(true);
      expect(await trade()).toBe(false);
      expect(await a.toggleRoute('pad')).toBe(true);
      expect(await trade()).toBe(true);
      expect(await a.toggleRoute('pad')).toBe(false);
    } else {
      expect(await trade()).toBe(true);
      expect(await a.setRoute('pad', 'iron')).toBe(false);
      expect(await p.pauseTrade('pad')).toBe(true);
      expect(await a.setRoute('pad', 'iron')).toBe(true);
      expect(await p.pauseTrade('pad')).toBe(false);
    }
    await hydrateRecords();
    await p.load();
    setActivePinia(createPinia());
    expect(useColonyStore().data.flights.pad.enabled).toBe(first === 'trade');
    expect(p.data.trades?.pad.enabled).toBe(first === 'aid');
  }
);
