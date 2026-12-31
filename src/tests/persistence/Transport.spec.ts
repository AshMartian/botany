import 'fake-indexeddb/auto';
import { afterEach, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import { SaveClient } from '@/services/saves';
import type { SnapshotChunk } from '@/services/saves/snapshot';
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
