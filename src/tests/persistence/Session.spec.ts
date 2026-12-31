import 'fake-indexeddb/auto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import type { SaveSchema } from '@/services/saves';
import { createTestSaveClient } from './testTransport';

let count = 0;
let schema: SaveSchema;
beforeEach(() => {
  schema = {
    name: 'worker-session-' + count++,
    version: 2,
    stores: {
      stock: {},
      ledger: {},
      kv: {},
      buildings: { keyPath: 'id', indexes: { byName: { keyPath: 'name', unique: true } } },
    },
    jsonStore: 'kv',
  };
});
afterEach(() => {
  vi.restoreAllMocks();
});

it('preserves old data during a blocked upgrade and fences older clients', async () => {
  let blocked!: () => void;
  const waiting = new Promise<void>((resolve) => {
    blocked = resolve;
  });
  const old = await openDB(schema.name, 1, {
    upgrade(db) {
      db.createObjectStore('stock');
    },
    blocking() {
      blocked();
    },
  });
  await old.put('stock', [1, 2, 3], 'player');
  const db = createTestSaveClient().database(schema);
  let finished = false;
  const loaded = db.get('stock', 'player').then((value) => {
    finished = true;
    return value;
  });
  await waiting;
  expect(finished).toBe(false);
  expect(await old.get('stock', 'player')).toEqual([1, 2, 3]);
  old.close();
  expect(await loaded).toEqual([1, 2, 3]);
  await expect(openDB(schema.name, 1)).rejects.toMatchObject({ name: 'VersionError' });
});

it('overlays staged inline and out-of-line records, orders keys and commits across stores', async () => {
  const db = createTestSaveClient().database(schema);
  await db.put('stock', 5, 'b');
  await db.transaction(async (tx) => {
    const stock = tx.objectStore('stock'),
      buildings = tx.objectStore('buildings');
    await Promise.all([stock.put(3, 'a'), stock.put(7, 'c'), stock.delete('b')]);
    expect(await stock.getAll()).toEqual([3, 7]);
    expect(await stock.getAllKeys()).toEqual(['a', 'c']);
    expect(await buildings.add({ id: 'x', name: 'tank' })).toBe('x');
    expect(await buildings.get('x')).toEqual({ id: 'x', name: 'tank' });
    await stock.clear();
    expect(await stock.get('a')).toBeUndefined();
    await stock.add(8, 'b');
    await tx.saveJSON('settings', { speed: 1 });
    expect(await tx.readJSON('settings')).toEqual({ speed: 1 });
    await tx.deleteJSON('settings');
    expect(await tx.readJSON('settings')).toBeUndefined();
    void stock.put(9, 'c');
  });
  const reopened = createTestSaveClient().database(schema);
  expect(await reopened.getAll('stock')).toEqual([8, 9]);
  expect(await reopened.getAllKeys('buildings')).toEqual(['x']);
  expect(await reopened.readJSON('settings')).toBeUndefined();
});

it('holds independent clients across planning without an open game write transaction', async () => {
  const a = createTestSaveClient().database(schema),
    b = createTestSaveClient().database(schema);
  await a.put('stock', 10, 'p');
  let resume!: () => void, enter!: () => void;
  const gate = new Promise<void>((r) => {
      resume = r;
    }),
    started = new Promise<void>((r) => {
      enter = r;
    });
  const one = a.transaction(async (tx) => {
    const store = tx.objectStore('stock');
    await store.put((await store.get('p')) - 3, 'p');
    enter();
    await gate;
    await tx.saveJSON('colony', { water: 2 });
  });
  await started;
  const raw = await openDB(schema.name, 2);
  const noLiveWriter = raw.transaction('stock', 'readwrite');
  expect(await noLiveWriter.store.get('p')).toBe(10);
  await noLiveWriter.done;
  raw.close();
  let secondEntered = false;
  const two = b.transaction(async (tx) => {
    secondEntered = true;
    const store = tx.objectStore('stock');
    expect(await tx.readJSON('colony')).toEqual({ water: 2 });
    await store.put((await store.get('p')) - 2, 'p');
  });
  await new Promise((r) => setTimeout(r, 20));
  expect(secondEntered).toBe(false);
  resume();
  await Promise.all([one, two]);
  expect(await a.get('stock', 'p')).toBe(5);
});

it('aborts an entire batch on a native unique index failure or a caught staging failure', async () => {
  const client = createTestSaveClient(),
    db = client.database(schema);
  await db.add('buildings', { id: 'a', name: 'tank' });
  await expect(
    db.transaction(async (tx) => {
      await tx.objectStore('stock').put(123, 'p');
      await tx.saveJSON('colony', { water: 1 });
      await tx.objectStore('buildings').add({ id: 'b', name: 'tank' });
    })
  ).rejects.toThrow();
  await expect(client.flush()).rejects.toThrow();
  await expect(client.flush()).rejects.toThrow();
  expect(await db.get('stock', 'p')).toBeUndefined();
  expect(await db.readJSON('colony')).toBeUndefined();
  await expect(
    db.transaction(async (tx) => {
      await tx.saveJSON('colony', { water: 1 });
      await tx
        .objectStore('buildings')
        .add({ id: 'a', name: 'tank' })
        .catch(() => undefined);
    })
  ).rejects.toMatchObject({ name: 'ConstraintError' });
  expect(await db.readJSON('colony')).toBeUndefined();
  client.acknowledgeFailure();
  await expect(client.flush()).resolves.toBeUndefined();
});

it('rolls back staged values if the planner throws, and on quota error after issuing a native put', async () => {
  const db = createTestSaveClient().database(schema);
  await db.saveJSON('colony', { water: 2 });
  await expect(
    db.transaction(async (tx) => {
      await tx.saveJSON('colony', { water: 1 });
      throw Error('conflict');
    })
  ).rejects.toThrow('conflict');
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    if (this.name === 'ledger') throw new DOMException('Disk full', 'QuotaExceededError');
    return put.call(this, value, key);
  });
  await expect(
    db.transaction(async (tx) => {
      await tx.saveJSON('colony', { water: 0 });
      await tx.objectStore('ledger').put(2, 'spent');
    })
  ).rejects.toMatchObject({ name: 'QuotaExceededError' });
  const reopened = createTestSaveClient().database(schema);
  expect(await reopened.readJSON('colony')).toEqual({ water: 2 });
  expect(await reopened.get('ledger', 'spent')).toBeUndefined();
});

it('parses and validates legacy JSON and current writes on the host', async () => {
  const db = createTestSaveClient({
    finite(value) {
      if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('Expected number.');
      return value;
    },
  }).database(schema);
  expect(await db.importJSON('counter', '12', 'finite')).toBe(12);
  await expect(db.importJSON('counter', '{')).rejects.toThrow();
  await expect(db.saveJSON('counter', 'bad', 'finite')).rejects.toThrow('Expected number.');
  await expect(db.saveJSON('counter', NaN)).rejects.toThrow();
  await expect(db.readJSON('counter', 'unknown')).rejects.toThrow('Unknown save validator.');
  expect(await db.readJSON('counter', 'finite')).toBe(12);
  await db.put('stock', 12, 'p', 'finite');
  await expect(db.put('stock', 'bad', 'p', 'finite')).rejects.toThrow('Expected number.');
  expect(await db.get('stock', 'p', 'finite')).toBe(12);
  const raw = await openDB(schema.name, 2);
  expect(await raw.get('kv', 'counter')).toBe('12');
  raw.close();
});

it('rejects incompatible store metadata and rolls back an attempted schema upgrade', async () => {
  const raw = await openDB(schema.name, 2, {
    upgrade(db) {
      for (const name of Object.keys(schema.stores)) db.createObjectStore(name);
    },
  });
  await raw.put('stock', 7, 'p');
  raw.close();
  const client = createTestSaveClient();
  await expect(client.database(schema).get('stock', 'p')).rejects.toThrow('key path');
  await expect(client.database({ ...schema, version: 3 }).get('stock', 'p')).rejects.toThrow(
    'key path'
  );
  const retained = await openDB(schema.name, 2);
  expect(await retained.get('stock', 'p')).toBe(7);
  retained.close();
});

it('closes the worker database on versionchange and discards the active draft', async () => {
  const client = createTestSaveClient(),
    db = client.database(schema);
  await db.saveJSON('counter', 1);
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const result = db.transaction(async (tx) => {
    await tx.saveJSON('counter', 2);
    entered();
    await new Promise(() => undefined);
  });
  await started;
  const [newer] = await Promise.all([
    openDB(schema.name, 3),
    expect(result).rejects.toThrow('Reload'),
  ]);
  expect(await newer.get('kv', 'counter')).toBe('1');
  newer.close();
  await expect(client.flush()).rejects.toThrow('Reload');
});

it('distinguishes an invalid stored undefined from absence and staged removals', async () => {
  const db = createTestSaveClient({ checked: (value) => value }).database(schema);
  expect(await db.get('stock', 'absent', 'checked')).toBeUndefined();
  expect(await db.readJSON('absent', 'checked')).toBeUndefined();
  const raw = await openDB(schema.name, schema.version);
  await raw.put('stock', undefined, 'invalid');
  await raw.put('kv', undefined, 'invalid');
  raw.close();
  await expect(db.get('stock', 'invalid', 'checked')).rejects.toThrow('undefined');
  await expect(db.readJSON('invalid')).rejects.toThrow('undefined');
  await db.transaction(async (tx) => {
    const stock = tx.objectStore('stock');
    await stock.clear();
    await tx.deleteJSON('invalid');
    expect(await stock.get('invalid', 'checked')).toBeUndefined();
    expect(await tx.readJSON('invalid')).toBeUndefined();
  });
});
