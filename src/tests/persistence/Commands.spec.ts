import { expect, it, vi } from 'vitest';
import { SaveClient } from '@/services/saves';
import { openDB } from 'idb';
import { inventorySchema, terrainSchema, buildingSchema } from '@/services/GameSaves';
import { createTestSaveClient, TestSavePort } from './testTransport';
import { freshStorage } from './gameStorage';

freshStorage();
function gate() {
  let signal!: () => void;
  const wait = new Promise<void>((resolve) => {
    signal = resolve;
  });
  return { wait, signal };
}

it('holds command ownership across acknowledged debit, external work and compensation', async () => {
  const first = createTestSaveClient(),
    second = createTestSaveClient();
  const a = first.database(inventorySchema),
    b = second.database(inventorySchema);
  const paid = gate(),
    external = gate();
  const order: string[] = [];
  const purchase = first.withCommand('inventory', async () => {
    await a.saveJSON('stock', 4);
    paid.signal();
    await external.wait;
    await a.saveJSON('stock', 7);
    order.push('compensated');
    throw Error('structure failed');
  });
  const rejected = expect(purchase).rejects.toThrow('structure failed');
  await paid.wait;
  const pickup = second.withCommand('inventory', async () => {
    order.push('pickup');
    const stock = await b.readJSON<number>('stock');
    if (stock === undefined) throw Error('Lost stock.');
    await b.saveJSON('stock', stock + 1);
  });
  const flush = second.flush().then(() => {
    order.push('flushed');
  });
  // A pending lock request never blocks unrelated sessions on its client.
  expect(await b.readJSON('stock')).toBe(4);
  expect(order).toEqual([]);
  external.signal();
  await Promise.all([rejected, pickup, flush]);
  expect(order).toEqual(['compensated', 'pickup', 'flushed']);
  expect(await b.readJSON('stock')).toBe(8);
  await expect(first.flush()).rejects.toThrow('structure failed');
  first.acknowledgeFailure();
  expect(await first.withCommand('inventory', async () => true)).toBe(true);
});

it('a dead owner rejects active work, queued commands and flush, and a new client can enter', async () => {
  const first = createTestSaveClient(),
    second = createTestSaveClient();
  const entered = gate(),
    wait = gate(),
    stale = vi.fn(async () => 0);
  const active = first.withCommand('inventory', async () => {
    entered.signal();
    await wait.wait;
  });
  await entered.wait;
  const pending = Promise.allSettled([
    active,
    first.withCommand('inventory', stale),
    first.flush(),
  ]);
  const next = second.withCommand('inventory', async () => true);
  first.close();
  expect((await pending).map((r) => r.status)).toEqual(['rejected', 'rejected', 'rejected']);
  expect(stale).not.toHaveBeenCalled();
  expect(await next).toBe(true);
  wait.signal();
});

it('fails closed when a release acknowledgment is lost after native completion', async () => {
  const port = new TestSavePort(),
    first = new SaveClient(port);
  const respond = port.respond.bind(port);
  vi.spyOn(port, 'respond').mockImplementation((reply) => {
    if (reply.kind === 'released') throw Error('lost release');
    respond(reply);
  });
  const command = first.withCommand('inventory', () =>
    first.database(inventorySchema).saveJSON('paid', true)
  );
  const stale = vi.fn(async () => 0);
  const queued = first.withCommand('inventory', stale);
  await Promise.all([
    expect(command).rejects.toThrow('Reload'),
    expect(queued).rejects.toThrow('Reload'),
  ]);
  expect(stale).not.toHaveBeenCalled();
  first.acknowledgeFailure();
  await expect(first.flush()).rejects.toThrow('Reload');
  const second = createTestSaveClient();
  expect(
    await second.withCommand('inventory', () => second.database(inventorySchema).readJSON('paid'))
  ).toBe(true);
});

it('upgrades the populated game databases and fences prior writers', async () => {
  const client = createTestSaveClient();
  for (const [schema, table, record] of [
    [inventorySchema, 'player-inventories', [{ id: 'legacy', quantity: 2 }]],
    [terrainSchema, 'terrain-chunks', { chunkId: 'tile', baseGrid: new Float32Array([2, 3]) }],
    [buildingSchema, 'placed-structures', { id: 'site', blueprintId: 'dome' }],
  ] as const) {
    const legacy = await openDB(schema.name, schema.version - 1, {
      upgrade(db) {
        db.createObjectStore(table, schema.stores[table]);
        if (schema === inventorySchema) db.createObjectStore('polar-deposits');
      },
    });
    await legacy.put(table, record, schema === buildingSchema ? undefined : 'old');
    if (schema === inventorySchema) await legacy.put('polar-deposits', { spent: 4 }, 'polar');
    legacy.close();
    const db = client.database(schema);
    expect(await db.get(table, schema === buildingSchema ? 'site' : 'old')).toEqual(record);
    if (schema === inventorySchema) {
      expect(await db.get('polar-deposits', 'polar')).toEqual({ spent: 4 });
      await db.saveJSON('migrated', true);
    }
    await expect(openDB(schema.name, schema.version - 1)).rejects.toMatchObject({
      name: 'VersionError',
    });
  }
});
