import 'fake-indexeddb/auto';
import { beforeEach, expect, it, vi } from 'vitest';
import { openDB } from 'idb';
import { withConstructionMutex } from '@/models/machines/ConstructionMutex';
const CONSTRUCTION_MUTEX_DB = 'terraform-save-mutex-v1';
const CONSTRUCTION_OWNER_PREFIX = 'terraform-save-owner-v1-';
const key = 'terraform-save:command:construction';
beforeEach(async () => {
  vi.restoreAllMocks();
  const db = await openDB(CONSTRUCTION_MUTEX_DB, 1, {
    upgrade(db) {
      db.createObjectStore('owners');
    },
  });
  await db.clear('owners');
  db.close();
});
it('releases after callback failure and serializes competing contexts without leases', async () => {
  let release!: () => void, entered!: () => void;
  const gate = new Promise<void>((r) => (release = r)),
    started = new Promise<void>((r) => (entered = r)),
    order: string[] = [];
  const a = withConstructionMutex('a', async () => {
    order.push('a-start');
    entered();
    await gate;
    order.push('a-end');
    throw Error('persistence failed');
  });
  const aHandled = a.catch((error) => error.message);
  await started;
  const b = withConstructionMutex('b', async () => {
    order.push('b');
    return 7;
  });
  await new Promise((r) => setTimeout(r, 20));
  expect(order).toEqual(['a-start']);
  release();
  expect(await aHandled).toBe('persistence failed');
  expect(await b).toBe(7);
  expect(order).toEqual(['a-start', 'a-end', 'b']);
});
it('aborted claim transaction never starts critical work, then another owner can proceed', async () => {
  const put = IDBObjectStore.prototype.put;
  let once = true;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value: any,
    key?: IDBValidKey
  ) {
    const request = put.call(this, value, key as any);
    if (this.name === 'owners' && once) {
      once = false;
      this.transaction.abort();
    }
    return request;
  });
  const operation = vi.fn(async () => 7);
  await expect(withConstructionMutex('a', operation)).rejects.toThrow();
  expect(operation).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  expect(await withConstructionMutex('b', async () => 8)).toBe(8);
});
it('failed release retains a stale owner record and closes liveness only after work settles', async () => {
  const del = IDBObjectStore.prototype.delete;
  let once = true;
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementation(function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange
  ) {
    if (this.name === 'owners' && once) {
      once = false;
      throw new DOMException('release failed', 'UnknownError');
    }
    return del.call(this, key);
  });
  expect(await withConstructionMutex('a', async () => 42)).toBe(42);
  const registry = await openDB(CONSTRUCTION_MUTEX_DB);
  expect(await registry.get('owners', key)).toBeTruthy();
  registry.close();
  vi.restoreAllMocks();
  expect(await withConstructionMutex('b', async () => 43)).toBe(43);
  const after = await openDB(CONSTRUCTION_MUTEX_DB);
  expect(await after.get('owners', key)).toBeUndefined();
  after.close();
});
it('reclaims a dead context through native closed-connection proof, not elapsed wall time', async () => {
  const token = crypto.randomUUID(),
    database = CONSTRUCTION_OWNER_PREFIX + token;
  const lifetime = await openDB(database, 1);
  lifetime.close();
  const registry = await openDB(CONSTRUCTION_MUTEX_DB);
  await registry.put('owners', token, key);
  registry.close();
  expect(await withConstructionMutex('same-player', async () => true)).toBe(true);
});
it('atomic claims and compare-release prevent stale contenders from clearing a newer owner', async () => {
  let active = 0,
    peak = 0;
  const result: number[] = [];
  await Promise.all(
    [1, 2, 3, 4].map((n) =>
      withConstructionMutex('p', async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((r) => setTimeout(r, 5));
        result.push(n);
        active--;
        return n;
      })
    )
  );
  expect(peak).toBe(1);
  expect(result.sort()).toEqual([1, 2, 3, 4]);
});
