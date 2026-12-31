import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { useInventoryStore } from '@/stores/inventoryStore';
import { Regolith } from '@/models/inventory/items';
import { unitFor } from '@/models/machines/Production';

let player: string;
beforeEach(async () => {
  setActivePinia(createPinia());
  player = `production-${Math.random()}`;
  await useInventoryStore().initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
});
it('commits inventory, machine buffers and depletion together and restores a new store', async () => {
  const inventory = useInventoryStore();
  await inventory.addItem(player, new Regolith(3));
  const result = await inventory.productionTransaction(player, (draft) => {
    draft.items = [];
    unitFor(draft.production, 'b').stock.regolith = 3;
    draft.production.groundCapacity = { 'regolith-v1:0:0': 360 };
    draft.production.groundSpent['regolith-v1:0:0'] = 1;
    draft.polarSpent['polar-v1:water_ice:0:0'] = 1;
    return 'Loaded';
  });
  expect(result.success).toBe(true);
  expect(inventory.items).toEqual([]);
  setActivePinia(createPinia());
  const restored = useInventoryStore();
  await restored.initializeInventory(player);
  const load = await restored.productionTransaction(player, () => '');
  expect(load.production?.units.b.stock.regolith).toBe(3);
  expect(load.production?.groundCapacity?.['regolith-v1:0:0']).toBe(360);
  expect(load.production?.groundSpent['regolith-v1:0:0']).toBe(1);
  expect(restored.items).toEqual([]);
  expect(restored.polarSpent['polar-v1:water_ice:0:0']).toBe(1);
});
it('snapshots plain production without a JSON round trip and detaches the persisted draft', async () => {
  const inventory = useInventoryStore();
  let draftState: unknown;
  const stringify = vi.spyOn(JSON, 'stringify');
  let result;
  try {
    result = await inventory.productionTransaction(player, (draft) => {
      draftState = draft.production;
      unitFor(draft.production, 'b').stock.regolith = 3;
      return '';
    });
    expect(stringify.mock.calls.some(([value]) => value === draftState)).toBe(false);
  } finally {
    stringify.mockRestore();
  }
  expect(result.success).toBe(true);
  result.production!.units.b.stock.regolith = 99;
  const db = await openDB('game-inventory');
  expect(
    (await db.get('player-inventories', 'terraform-production-v1')).units.b.stock.regolith
  ).toBe(3);
  db.close();
});
it('retains nested reactive action data through the compatibility conversion', async () => {
  const inventory = useInventoryStore();
  const stock = reactive({ regolith: 3 });
  const result = await inventory.productionTransaction(player, (draft) => {
    unitFor(draft.production, 'b').stock = stock;
    return '';
  });
  expect(result.success).toBe(true);
  stock.regolith = 99;
  const reloaded = await inventory.productionTransaction(player, () => '');
  expect(reloaded.success).toBe(true);
  expect(reloaded.production!.units.b.stock.regolith).toBe(3);
});
it('does not publish a draft or retry a failed storage write as a proxy conversion', async () => {
  const inventory = useInventoryStore();
  await inventory.addItem(player, new Regolith(3));
  const nativePut = IDBObjectStore.prototype.put;
  let attempts = 0;
  const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key
  ) {
    if (this.name === 'player-inventories') {
      attempts++;
      throw new DOMException('Full', 'QuotaExceededError');
    }
    return nativePut.call(this, value, key);
  });
  try {
    const result = await inventory.productionTransaction(player, (draft) => {
      draft.items = [];
      unitFor(draft.production, 'b').stock.regolith = 3;
      return '';
    });
    expect(result.success).toBe(false);
    expect(attempts).toBe(1);
    expect(inventory.items[0].quantity).toBe(3);
  } finally {
    put.mockRestore();
  }
  const reloaded = await inventory.productionTransaction(player, () => '');
  expect(reloaded.production?.units.b).toBeUndefined();
});
it('a failed transaction leaves all three durable stores unchanged', async () => {
  const inventory = useInventoryStore();
  await inventory.addItem(player, new Regolith(3));
  const result = await inventory.productionTransaction(player, (draft) => {
    draft.items = [];
    unitFor(draft.production, 'b').stock.regolith = 3;
    draft.polarSpent['polar-v1:water_ice:0:0'] = 100;
    draft.production.groundCapacity = { 'regolith-v1:0:0': 360 };
    throw new Error('Injected failure after draft mutation');
  });
  expect(result.success).toBe(false);
  expect(inventory.items[0].quantity).toBe(3);
  const reload = await inventory.productionTransaction(player, () => '');
  expect(reload.production?.units.b).toBeUndefined();
  expect(reload.production?.groundCapacity?.['regolith-v1:0:0']).toBeUndefined();
  expect(inventory.items[0].quantity).toBe(3);
});
it('serializes a pickup with a machine transfer and refuses to overwrite an unsupported save', async () => {
  const inventory = useInventoryStore();
  await inventory.addItem(player, new Regolith(3));
  await Promise.all([
    inventory.productionTransaction(player, (draft) => {
      draft.items[0].quantity -= 1;
      unitFor(draft.production, 'b').stock.regolith = 1;
      return 'Loaded';
    }),
    inventory.addItem(player, new Regolith(2)),
  ]);
  expect(inventory.items[0].quantity).toBe(4);
  const db = await openDB('game-inventory');
  const future = { version: 99, precious: 'retained' };
  await db.put('player-inventories', future, 'terraform-production-v1');
  const result = await inventory.productionTransaction(player, () => '');
  expect(result.success).toBe(false);
  expect(await db.get('player-inventories', 'terraform-production-v1')).toEqual(future);
  db.close();
});
it('aborts writes already queued if the final depletion update is invalid', async () => {
  const inventory = useInventoryStore();
  await inventory.addItem(player, new Regolith(3));
  const result = await inventory.productionTransaction(player, (draft) => {
    draft.items = [];
    unitFor(draft.production, 'b').stock.regolith = 3;
    // Validated after the inventory and machine records have been put in the transaction.
    draft.polarSpent['polar-v1:water_ice:0:0'] = -1;
    return 'must abort';
  });
  expect(result.success).toBe(false);
  const reload = await inventory.productionTransaction(player, () => '');
  expect(reload.production?.units.b).toBeUndefined();
  expect(reload.production?.groundCapacity?.['regolith-v1:0:0']).toBeUndefined();
  expect(inventory.items[0].quantity).toBe(3);
});
it('rejects malformed machine telemetry before it reaches the quest and machine panels', async () => {
  const db = await openDB('game-inventory');
  await db.put(
    'player-inventories',
    {
      version: 1,
      units: { b: { stock: {}, batches: 0, progress: 0, status: {} } },
      groundSpent: {},
      completed: {},
      hauled: 0,
    },
    'terraform-production-v1'
  );
  const result = await useInventoryStore().productionTransaction(player, () => '');
  expect(result.success).toBe(false);
  db.close();
});

it('publishes the normalized staged production record after native completion', async () => {
  const result = await useInventoryStore().productionTransaction(player, (draft) => {
    draft.production.quarries = {} as never;
    return '';
  });
  expect(result.success).toBe(true);
  expect(result.production).not.toHaveProperty('quarries');
  const db = await openDB('game-inventory');
  expect(await db.get('player-inventories', 'terraform-production-v1')).toEqual(result.production);
  db.close();
});

it('edits one of 20,000 polar cells without enumerating the paged draft and writes only that row', async () => {
  const db = await openDB('game-inventory');
  const seed = db.transaction('polar-deposits', 'readwrite');
  const cell = (i: number) => 'polar-v1:water_ice:' + (i % 1000) + ':' + (1 + Math.floor(i / 1000));
  for (let i = 0; i < 20000; i++) {
    const key = cell(i);
    void seed.store.put({ key, spent: 2 }, key);
  }
  await seed.done;
  const inventory = useInventoryStore();
  const writes: unknown[] = [];
  const put = IDBObjectStore.prototype.put;
  const watch = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key
  ) {
    if (this.name === 'polar-deposits') writes.push(key);
    return put.call(this, value, key);
  });
  // Only explicit enumeration of the client-side table joins page keys.
  // Native getAll and worker validation see ordinary rows and dictionaries.
  const flatMap = Array.prototype.flatMap;
  const scans = vi.spyOn(Array.prototype, 'flatMap').mockImplementation(function (
    this: unknown[],
    callback,
    arg
  ) {
    if (
      this.length >= 19 &&
      this[0] &&
      typeof this[0] === 'object' &&
      Object.getPrototypeOf(this[0]) === null
    )
      throw Error('Unexpected bulk polar enumeration');
    return flatMap.call(this, callback, arg);
  });
  try {
    const result = await inventory.productionTransaction(player, (draft) => {
      draft.polarSpent[cell(19999)]++;
      draft.polarSpent[cell(10000)] = 2;
      return '';
    });
    expect(result.success).toBe(true);
    expect(writes).toEqual([cell(19999)]);
    expect(inventory.polarSpent[cell(19999)]).toBe(3);
    const revision = inventory.polarRevision;
    expect((await inventory.productionTransaction(player, () => '')).success).toBe(true);
    expect(inventory.polarRevision).toBe(revision);
    expect(
      (
        await inventory.productionTransaction(player, (draft) => {
          draft.polarSpent[cell(19999)] = 1;
          return '';
        })
      ).success
    ).toBe(false);
    expect(
      (
        await inventory.productionTransaction(player, (draft) => {
          delete draft.polarSpent[cell(100)];
          return '';
        })
      ).success
    ).toBe(false);
    expect(writes).toEqual([cell(19999)]);
    expect((await db.get('polar-deposits', cell(19999))).spent).toBe(3);
    expect((await db.get('polar-deposits', cell(100))).spent).toBe(2);
  } finally {
    scans.mockRestore();
    watch.mockRestore();
    await db.clear('polar-deposits');
    db.close();
  }
}, 30000);
