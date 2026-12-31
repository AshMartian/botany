import { openDB as nativeOpenDB, type IDBPDatabase } from 'idb';
import {
  assertSharedWrite,
  dirtyRecord,
  sharedActive,
  trackSharedTask,
  worldDatabaseName,
} from './WorldScope';
export type { IDBPDatabase } from 'idb';

const wrapped = new WeakMap<object, object>();
function wrapDatabase(database: IDBPDatabase, name: string): IDBPDatabase {
  if (!sharedActive() || worldDatabaseName(name) === name) return database;
  const prior = wrapped.get(database);
  if (prior) return prior as IDBPDatabase;
  const store = (target: any) =>
    new Proxy(target, {
      get(target, field) {
        const fn = target[field];
        if (['put', 'add', 'delete', 'clear'].includes(String(field)))
          return (...args: any[]) => {
            assertSharedWrite();
            const keys = field === 'clear' ? target.getAllKeys() : null;
            const promise = Promise.resolve(fn.apply(target, args)).then(async (result) => {
              for (const key of keys ? await keys : [field === 'delete' ? args[0] : result])
                dirtyRecord(name, target.name, key);
              return result;
            });
            return trackSharedTask(promise, false);
          };
        return typeof fn === 'function' ? fn.bind(target) : fn;
      },
    });
  const proxy = new Proxy(database, {
    get(target, field) {
      if (field === 'transaction')
        return (...args: any[]) => {
          if (args[1] === 'readwrite') assertSharedWrite();
          const tx = (target.transaction as any)(...args);
          if (args[1] === 'readwrite') trackSharedTask(tx.done, false);
          return new Proxy(tx, {
            get(transaction, key) {
              if (key === 'objectStore')
                return (name: string) => store(transaction.objectStore(name));
              if (key === 'store') return transaction.store && store(transaction.store);
              const value = transaction[key];
              return typeof value === 'function' ? value.bind(transaction) : value;
            },
          });
        };
      if (['put', 'add', 'delete', 'clear'].includes(String(field)))
        return async (...args: any[]) => {
          assertSharedWrite();
          const keys = field === 'clear' ? await target.getAllKeys(args[0]) : null;
          const promise = Promise.resolve((target as any)[field](...args)).then((result) => {
            for (const key of keys ?? [field === 'delete' ? args[1] : result])
              dirtyRecord(name, args[0], key);
            return result;
          });
          return trackSharedTask(promise, false);
        };
      const value = (target as any)[field];
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  wrapped.set(database, proxy);
  return proxy;
}
export const openDB: typeof nativeOpenDB = ((name: string, version: number, options: any) =>
  nativeOpenDB(worldDatabaseName(name), version, options).then((db) =>
    wrapDatabase(db, name)
  )) as typeof nativeOpenDB;

export const schemas = {
  'game-inventory': { version: 3, stores: { 'player-inventories': null, 'polar-deposits': null } },
  'game-buildings': { version: 1, stores: { 'placed-structures': 'id' } },
  'game-terrain': { version: 1, stores: { 'terrain-chunks': null } },
} as const;
const databases = new Map<string, Promise<IDBPDatabase>>();
export function replicaDatabase(name: string): Promise<IDBPDatabase> {
  if (!databases.has(name)) {
    const schema = schemas[name as keyof typeof schemas];
    if (!schema) throw Error('Unknown shared save database');
    databases.set(
      name,
      nativeOpenDB(worldDatabaseName(name), schema.version, {
        upgrade(db) {
          for (const [store, keyPath] of Object.entries(schema.stores))
            if (!db.objectStoreNames.contains(store))
              db.createObjectStore(store, keyPath ? { keyPath } : undefined);
        },
      })
    );
  }
  return databases.get(name)!;
}

const arrays = {
  Float32Array,
  Float64Array,
  Uint8Array,
  Uint16Array,
  Uint32Array,
  Int8Array,
  Int16Array,
  Int32Array,
};
export function encodeRecord(value: any): any {
  if (ArrayBuffer.isView(value)) {
    const data = new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    let binary = '';
    for (let i = 0; i < data.length; i += 8192)
      binary += String.fromCharCode(...data.subarray(i, i + 8192));
    return { $colonyArray: value.constructor.name, bytes: btoa(binary) };
  }
  if (value instanceof ArrayBuffer) return encodeRecord(new Uint8Array(value));
  if (Array.isArray(value)) return value.map(encodeRecord);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encodeRecord(v)]));
  return value;
}
export function decodeRecord(value: any): any {
  if (value?.$colonyArray) {
    const Type = arrays[value.$colonyArray as keyof typeof arrays];
    if (!Type || typeof value.bytes !== 'string') throw Error('Invalid shared terrain buffer');
    const bytes = Uint8Array.from(atob(value.bytes), (c) => c.charCodeAt(0));
    return new Type(bytes.buffer);
  }
  if (Array.isArray(value)) return value.map(decodeRecord);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decodeRecord(v)]));
  return value;
}
