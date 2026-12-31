import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { reactive, toRaw } from 'vue';
import { SaveClient } from '@/services/saves';
import { chunks, type SnapshotChunk } from '@/services/saves/snapshot';
import { createTestSaveClient, TestSavePort } from './testTransport';

const schema = {
  name: 'worker-transport',
  version: 1,
  stores: { stock: {}, kv: {} },
  jsonStore: 'kv',
};
afterEach(() => {
  vi.restoreAllMocks();
});

it('bounds and backpressures requests and replies, including strings, arrays and sliced live geometry', async () => {
  const port = new TestSavePort(),
    db = new SaveClient(port).database(schema);
  let outstanding = 0,
    maxOutstanding = 0,
    inputs = 0,
    outputs = 0;
  const check = (chunk: SnapshotChunk) => {
    expect(chunk.tokens.length).toBeLessThanOrEqual(1024);
    for (const token of chunk.tokens) {
      if (token[0] === 'bytes' && token[1].buffer.byteLength > 8192)
        throw Error('Oversize binary.');
      if (token[0] === 'text' && token[1].length > 8192) throw Error('Oversize text.');
      if (token[0] === 'value' && typeof token[2] === 'string' && token[2].length > 8192)
        throw Error('Oversize string.');
    }
  };
  const send = port.postMessage.bind(port),
    respond = port.respond.bind(port);
  vi.spyOn(port, 'postMessage').mockImplementation((frame) => {
    maxOutstanding = Math.max(maxOutstanding, ++outstanding);
    if (frame.kind === 'input') {
      inputs++;
      check(frame.chunk);
    }
    send(frame);
  });
  vi.spyOn(port, 'respond').mockImplementation((reply) => {
    outstanding--;
    if (reply.kind === 'output') {
      outputs++;
      check(reply.chunk);
    }
    respond(reply);
  });
  const geometry = new Float32Array(150001).fill(2.5);
  const data = reactive({
    grid: geometry.subarray(1),
    text: '🌍'.repeat(50000),
    samples: Array.from({ length: 10000 }, (_, i) => ({
      height: i,
      flags: reactive({ active: false }),
    })),
  });
  await db.put('stock', data, 'terrain');
  expect(geometry.byteLength).toBe(600004);
  geometry.fill(1);
  const stored = await db.get('stock', 'terrain');
  expect(stored.grid).toBeInstanceOf(Float32Array);
  expect(stored.grid.length).toBe(150000);
  expect(stored.grid.every((n: number) => n === 2.5)).toBe(true);
  expect(stored.text).toBe(data.text);
  expect(stored.samples.length).toBe(10000);
  expect(stored.samples.at(-1)).toEqual({ height: 9999, flags: { active: false } });
  // Each sample has at least six tokens, split at 1024 tokens per chunk.
  const minimum = Math.ceil((data.samples.length * 6) / 1024);
  expect(inputs).toBeGreaterThanOrEqual(minimum);
  expect(outputs).toBeGreaterThanOrEqual(minimum);
  expect(outstanding).toBe(0);
  expect(maxOutstanding).toBe(1);
});

it('rejects cycles after partial upload and permits a new snapshot without stale tokens', async () => {
  const db = createTestSaveClient().database(schema);
  await db.saveJSON('cycle', 1);
  const cycle: unknown[] = Array(2000).fill(2);
  cycle.push(cycle);
  await expect(db.saveJSON('cycle', cycle)).rejects.toThrow('Circular');
  await expect(
    db.saveJSON('cycle', {
      fn() {
        return 1;
      },
    })
  ).rejects.toThrow('Unsupported');
  await expect(db.saveJSON('cycle', new Set())).rejects.toThrow('Unsupported');
  expect(await db.readJSON('cycle')).toBe(1);
});

it('does not acknowledge a successful put request when the native transaction aborts afterward', async () => {
  const client = createTestSaveClient(),
    db = client.database(schema);
  const put = IDBObjectStore.prototype.put;
  let requestSucceeded = false;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    const request = put.call(this, value, key);
    if (this.name === 'stock')
      request.addEventListener('success', () => {
        requestSucceeded = true;
        this.transaction.abort();
      });
    return request;
  });
  const save = db.put('stock', 5, 'abort');
  const flushing = client.flush();
  await Promise.all([expect(save).rejects.toThrow(), expect(flushing).rejects.toThrow()]);
  expect(requestSucceeded).toBe(true);
  expect(await db.get('stock', 'abort')).toBeUndefined();
});

it.each(['error', 'messageerror', 'close'])(
  'rejects pending callbacks and queued work on %s',
  async (failure) => {
    const port = new TestSavePort(),
      client = new SaveClient(port),
      db = client.database(schema);
    let enter!: () => void;
    const started = new Promise<void>((resolve) => {
      enter = resolve;
    });
    const first = db.transaction(async (tx) => {
      await tx.saveJSON('failure', 1);
      enter();
      await new Promise(() => undefined);
    });
    const second = db.saveJSON('failure', 2);
    await started;
    if (failure === 'error') port.onerror?.(new ErrorEvent('error'));
    if (failure === 'messageerror') port.onmessageerror?.(new MessageEvent('messageerror'));
    if (failure === 'close') client.close();
    await Promise.all(
      [first, second, client.flush()].map((result) => expect(result).rejects.toThrow('Reload'))
    );
    client.acknowledgeFailure();
    await expect(db.saveJSON('failure', 3)).rejects.toThrow('Reload');
    expect(port.closed).toBe(true);
    expect(await createTestSaveClient().database(schema).readJSON('failure')).toBeUndefined();
  }
);

it('terminates after losing the commit reply and recovers the acknowledged native state on reload', async () => {
  const port = new TestSavePort(),
    client = new SaveClient(port, 250),
    db = client.database(schema);
  const put = IDBObjectStore.prototype.put;
  let committed = false;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    if (this.name === 'kv')
      this.transaction.addEventListener('complete', () => {
        committed = true;
      });
    return put.call(this, value, key);
  });
  const respond = port.respond.bind(port);
  vi.spyOn(port, 'respond').mockImplementation((reply) => {
    if (!committed) respond(reply);
  });
  const first = db.saveJSON('lost', 1),
    stale = db.saveJSON('lost', 2);
  await Promise.all([first, stale].map((result) => expect(result).rejects.toThrow('Reload')));
  expect(port.closed).toBe(true);
  expect(committed).toBe(true);
  expect(await createTestSaveClient().database(schema).readJSON('lost')).toBe(1);
});

it('treats a damaged commit acknowledgment as terminal', async () => {
  const port = new TestSavePort(),
    client = new SaveClient(port),
    db = client.database(schema);
  const respond = port.respond.bind(port);
  vi.spyOn(port, 'respond').mockImplementation((reply) => {
    if (
      reply.kind === 'output' &&
      reply.chunk.tokens.some((token) => token[0] === 'value' && token[2] === 'committed')
    )
      reply.chunk.tokens = [];
    respond(reply);
  });
  await expect(db.saveJSON('damaged', 4)).rejects.toThrow('Reload');
  await expect(db.saveJSON('damaged', 5)).rejects.toThrow('Reload');
  expect(await createTestSaveClient().database(schema).readJSON('damaged')).toBe(4);
});

it('fences queued writes if delivering a completed commit throws', async () => {
  const port = new TestSavePort(),
    client = new SaveClient(port),
    db = client.database(schema);
  const respond = port.respond.bind(port);
  let threw = false;
  vi.spyOn(port, 'respond').mockImplementation((reply) => {
    if (
      !threw &&
      reply.kind === 'output' &&
      reply.chunk.tokens.some((token) => token[0] === 'value' && token[2] === 'committed')
    ) {
      threw = true;
      throw Error('Cannot post completed commit.');
    }
    respond(reply);
  });
  const initial = db.saveJSON('uncertain', 1),
    stale = db.saveJSON('uncertain', 2);
  const results = await Promise.allSettled([initial, stale, client.flush()]);
  expect(threw).toBe(true);
  expect(results.map((result) => result.status)).toEqual(['rejected', 'rejected', 'rejected']);
  expect(port.closed).toBe(true);
  client.acknowledgeFailure();
  await expect(client.flush()).rejects.toThrow('Reload');
  expect(await createTestSaveClient().database(schema).readJSON('uncertain')).toBe(1);
});

it.each(['plain', 'nested reactive'])(
  'rejects ambiguous __v_raw on a %s record without replacing the save',
  async (shape) => {
    const db = createTestSaveClient().database(schema);
    const record = { water: 9, __v_raw: { water: 0 } };
    const value = shape === 'plain' ? record : reactive({ colony: reactive(record) });
    await db.saveJSON('ambiguous', { water: 7 });
    await expect(db.saveJSON('ambiguous', value)).rejects.toThrow('__v_raw');
    expect(await db.readJSON('ambiguous')).toEqual({ water: 7 });
  }
);

it('discards a partially sent BEGIN descriptor even before a session opens', async () => {
  const client = createTestSaveClient();
  const stores = Object.fromEntries(Array.from({ length: 1500 }, (_, i) => ['row' + i, {}]));
  const bad = { ...schema, stores: { ...stores, ['x'.repeat(4097)]: {} } };
  await expect(client.database(bad).get('stock', 'k')).rejects.toThrow('property name too long');
  const db = client.database(schema);
  await db.put('stock', 42, 'after-rejection');
  expect(await db.get('stock', 'after-rejection')).toBe(42);
});

it('tracks wide owned tables across Vue edits, native commits and JSON reloads without rescanning keys', async () => {
  const client = createTestSaveClient();
  const db = client.database(schema);
  const original = Object.fromEntries(
    Array.from({ length: 6000 }, (_, i) => ['receipt:' + i, { quantity: i }])
  );
  const table = reactive(await db.importJSON('receipts', JSON.stringify(original)));
  const raw = toRaw(table);
  const keys = Object.keys;
  const trap = vi.spyOn(Object, 'keys').mockImplementation((value) => {
    if (value === raw) throw Error('Rescanned the whole table.');
    return keys(value);
  });
  try {
    delete table['receipt:1'];
    delete table['receipt:2'];
    table['receipt:1'] = { quantity: 100 };
    table.added = reactive({ quantity: 40 });
    table.added.quantity++;
    table['receipt:5999'].quantity++;
    Object.defineProperty(table, 'defined', { enumerable: true, value: { quantity: 7 } });
    Object.defineProperty(table, 'receipt:3', { enumerable: false });
    Object.defineProperty(table, 'receipt:4', { enumerable: false });
    Object.defineProperty(table, 'receipt:4', { enumerable: true });
    Object.defineProperty(table, '__proto__', { enumerable: true, value: { quantity: 2 } });
    await db.put('stock', { table }, 'receipts');
    await db.saveJSON('receipts', table);
  } finally {
    trap.mockRestore();
    client.close();
  }
  const next = createTestSaveClient().database(schema);
  for (const saved of [
    (await next.get('stock', 'receipts')).table,
    await next.readJSON('receipts'),
  ]) {
    expect(saved['receipt:1']).toEqual({ quantity: 100 });
    expect(saved['receipt:2']).toBeUndefined();
    expect(saved['receipt:3']).toBeUndefined();
    expect(saved['receipt:4']).toEqual({ quantity: 4 });
    expect(saved.added).toEqual({ quantity: 41 });
    expect(saved['receipt:5999']).toEqual({ quantity: 6000 });
    expect(saved.defined).toEqual({ quantity: 7 });
    expect(Object.hasOwn(saved, '__proto__')).toBe(true);
    expect(Object.keys(saved)).toHaveLength(6001);
  }
});

it('refuses unsafe table mutations, cycles and changed in-flight owned inputs', async () => {
  const db = createTestSaveClient().database(schema);
  const table = await db.importJSON(
    'wide',
    JSON.stringify(Object.fromEntries(Array.from({ length: 5000 }, (_, i) => [i, true])))
  );
  expect(() => Object.defineProperty(table, 'get', { get: () => 2 })).toThrow('Unsupported');
  expect(Reflect.setPrototypeOf(table, null)).toBe(false);
  const frames = chunks(table);
  expect(frames.next().value.last).toBe(false);
  table[1] = false;
  expect(() => frames.next()).toThrow('changed during upload');
  table.cycle = table;
  await expect(db.saveJSON('wide', table)).rejects.toThrow('Circular');
  delete table.cycle;
  table.unsupported = new Set();
  await expect(db.saveJSON('wide', table)).rejects.toThrow('Unsupported');
  expect((await db.readJSON('wide'))[1]).toBe(true);
});

it('keeps bounded rows cloneable and honors table property invariants on both sides of a page boundary', async () => {
  const db = createTestSaveClient().database(schema);
  const plain = Object.fromEntries(Array.from({ length: 4096 }, (_, i) => ['key' + i, i]));
  const bounded = await db.importJSON('small', JSON.stringify(plain));
  expect(structuredClone(bounded).key4095).toBe(4095);
  const table = await db.importJSON(
    'large',
    JSON.stringify({ ...plain, constructor: 'own', hasOwnProperty: 7 })
  );
  expect(table.constructor).toBe('own');
  expect(table.hasOwnProperty).toBe(7);
  expect(Reflect.preventExtensions(table)).toBe(false);
  expect(() => Object.freeze(table)).toThrow();
  expect(Object.isExtensible(table)).toBe(true);
  expect(() => Object.defineProperty(table, Symbol(), { value: true })).toThrow('Unsupported');
  Object.defineProperty(table, 'key1023', { configurable: false, writable: false, value: 9 });
  expect(Reflect.deleteProperty(table, 'key1023')).toBe(false);
  expect(Reflect.set(table, 'key1023', 3)).toBe(false);
  Object.defineProperty(table, 'key1024', { configurable: false, writable: true });
  table.key1024 = 91;
  expect(Object.getOwnPropertyDescriptor(table, 'key1024')).toMatchObject({
    configurable: false,
    value: 91,
  });
  delete table.key0;
  table.key0 = 'again';
  expect(Object.keys(table).at(-1)).toBe('key0');
  await db.saveJSON('large', table);
  const reloaded = await db.readJSON('large');
  expect(reloaded.key0).toBe('again');
  expect(reloaded.key1023).toBe(9);
  expect(reloaded.key1024).toBe(91);
});
