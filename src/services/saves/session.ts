import { openDB, type IDBPDatabase, type IDBPTransaction } from 'idb';
import type { Operation, SaveKey, SaveSchema, Validators } from './protocol';

type Write =
  | { op: 'put' | 'add'; store: string; key: SaveKey; value: unknown }
  | { op: 'delete'; store: string; key: SaveKey }
  | { op: 'clear'; store: string };

export async function openSchema(schema: SaveSchema, lost: () => void) {
  const stores = Object.entries(schema.stores);
  if (
    !stores.length ||
    (schema.jsonStore !== undefined &&
      (!Object.hasOwn(schema.stores, schema.jsonStore) ||
        schema.stores[schema.jsonStore].keyPath !== undefined))
  )
    throw Error('Invalid save schema.');
  function check(tx: IDBPTransaction<unknown, string[], 'readonly' | 'versionchange'>) {
    const upgrading = tx.mode === 'versionchange';
    for (const [name, config] of stores) {
      if (upgrading && !tx.db.objectStoreNames.contains(name))
        tx.db.createObjectStore(name, { keyPath: config.keyPath });
      const store = tx.objectStore(name);
      if (store.keyPath !== (config.keyPath ?? null) || store.autoIncrement)
        throw Error('Incompatible save key path.');
      for (const [key, index] of Object.entries(config.indexes ?? {})) {
        if (upgrading && store.createIndex && !store.indexNames.contains(key))
          store.createIndex(key, index.keyPath, { unique: index.unique });
        const existing = store.index(key);
        if (
          existing.keyPath !== index.keyPath ||
          existing.unique !== !!index.unique ||
          existing.multiEntry
        )
          throw Error('Incompatible save index.');
      }
    }
  }
  let error: unknown;
  let upgraded = false;
  const db = await openDB(schema.name, schema.version, {
    upgrade(db, _old, _next, tx) {
      void tx.done.catch(() => undefined);
      try {
        check(tx);
        upgraded = true;
      } catch (cause) {
        error = cause;
        tx.abort();
      }
    },
  }).catch((cause) => {
    throw error ?? cause;
  });
  // Cooperate with subsequent schema upgrades. A planner working against
  // this version must be discarded before any more commands can be issued.
  db.addEventListener('versionchange', () => {
    db.close();
    lost();
  });
  db.addEventListener('close', lost);
  if (!upgraded) {
    try {
      const tx = db.transaction(Object.keys(schema.stores), 'readonly');
      void tx.done.catch(() => undefined);
      check(tx);
      await tx.done;
    } catch (error) {
      db.close();
      throw error;
    }
  }
  return db;
}

function saveKey(key: unknown): SaveKey {
  if (typeof key === 'string' || (typeof key === 'number' && Number.isFinite(key))) return key;
  throw Error('Missing or invalid save key.');
}

function encodeJSON(value: unknown) {
  const json = JSON.stringify(value, (_key, item) => {
    if (
      (typeof item === 'number' && !Number.isFinite(item)) ||
      item instanceof ArrayBuffer ||
      ArrayBuffer.isView(item)
    )
      throw Error('Invalid JSON save value.');
    return item;
  });
  if (json === undefined) throw Error('Missing JSON save value.');
  return json;
}

// All members live in the worker. A session holds a logical mutex, not an
// IndexedDB transaction. Writes remain private until the single final commit.
export class SaveSession {
  private readonly writes: Write[] = [];

  constructor(
    private readonly db: IDBPDatabase,
    private readonly schema: SaveSchema,
    private readonly validators: Validators
  ) {}

  private validate(value: unknown, name?: string) {
    if (name === undefined) return value;
    if (!Object.hasOwn(this.validators, name)) throw Error('Unknown save validator.');
    const checked = this.validators[name](value);
    if (checked === undefined) throw Error('Missing validated save value.');
    return checked;
  }

  private async get(store: string, key: SaveKey) {
    for (let i = this.writes.length - 1; i >= 0; i--) {
      const write = this.writes[i];
      if (store !== write.store) continue;
      if (write.op === 'clear') return undefined;
      if (key === write.key) return write.op === 'delete' ? undefined : write.value;
    }
    // get() conflates an absent key with an invalid stored undefined.
    // A cursor checks both presence and value in the same native read.
    const tx = this.db.transaction(store);
    const [row] = await Promise.all([tx.store.openCursor(key), tx.done]);
    if (row && row.value === undefined) throw Error('Corrupt save record contains undefined.');
    return row?.value;
  }

  private async all(store: string, keysOnly: boolean) {
    const pending = this.writes.filter((write) => write.store === store);
    if (!pending.length) return keysOnly ? this.db.getAllKeys(store) : this.db.getAll(store);
    const [keys, values] = await Promise.all([
      this.db.getAllKeys(store),
      keysOnly ? [] : this.db.getAll(store),
    ]);
    const entries = new Map(keys.map((key, i) => [saveKey(key), values[i]]));
    for (const write of pending) {
      if (write.op === 'clear') entries.clear();
      else if (write.op === 'delete') entries.delete(write.key);
      else entries.set(write.key, write.value);
    }
    const sorted = [...entries.keys()].sort((a, b) => indexedDB.cmp(a, b));
    return keysOnly ? sorted : sorted.map((key) => entries.get(key));
  }

  async execute(command: Operation) {
    const store = 'store' in command ? command.store : this.schema.jsonStore;
    if (store === undefined || !Object.hasOwn(this.schema.stores, store))
      throw Error('Unknown save store.');
    switch (command.op) {
      case 'get':
      case 'readJSON': {
        const value = await this.get(store, saveKey(command.key));
        if (value === undefined) return undefined;
        if (command.op === 'readJSON' && typeof value !== 'string')
          throw Error('Corrupt JSON save.');
        return this.validate(
          command.op === 'readJSON' ? JSON.parse(value) : value,
          command.validator
        );
      }
      case 'polarLedger': {
        const [keys, rows] = await Promise.all([this.all(store, true), this.all(store, false)]);
        return this.validate({ keys, rows }, 'deposits');
      }
      case 'getAll':
        return this.validate(await this.all(store, false), command.validator);
      case 'getAllKeys':
        return this.all(store, true);
      case 'delete':
      case 'deleteJSON':
        this.writes.push({ op: 'delete', store, key: saveKey(command.key) });
        return;
      case 'clear':
        this.writes.push({ op: 'clear', store });
        return;
      case 'importJSON':
      case 'saveJSON': {
        if (command.op === 'importJSON' && typeof command.value !== 'string')
          throw Error('Invalid legacy JSON.');
        const value = this.validate(
          command.op === 'importJSON' ? JSON.parse(command.value as string) : command.value,
          command.validator
        );
        this.writes.push({ op: 'put', store, key: saveKey(command.key), value: encodeJSON(value) });
        if (command.op === 'importJSON') return value;
        return;
      }
      case 'put':
      case 'add': {
        const value = this.validate(command.value, command.validator);
        if (value === undefined) throw Error('Missing save value.');
        const { keyPath } = this.schema.stores[store];
        if (keyPath !== undefined && command.key !== undefined)
          throw Error('Unexpected key for inline save store.');
        const key = saveKey(
          keyPath === undefined
            ? command.key
            : keyPath.split('.').reduce((obj: any, path) => obj?.[path], value)
        );
        if (command.op === 'add' && (await this.get(store, key)) !== undefined)
          throw new DOMException('Duplicate save key.', 'ConstraintError');
        this.writes.push({ op: command.op, store, key, value });
        return key;
      }
    }
  }

  // Compute tombstones before native clear destroys old keys. The room
  // worker captures the final value only, even across several DB sessions.
  async changes() {
    const rows = new Map<string, { store: string; key: SaveKey; value?: unknown }>();
    for (const write of this.writes) {
      if (write.op === 'clear') {
        for (const row of rows.values()) if (row.store === write.store) delete row.value;
        for (const key of await this.db.getAllKeys(write.store)) {
          rows.set(JSON.stringify([write.store, key]), { store: write.store, key: saveKey(key) });
        }
      } else {
        rows.set(JSON.stringify([write.store, write.key]), {
          store: write.store,
          key: write.key,
          value: write.op === 'delete' ? undefined : write.value,
        });
      }
    }
    return rows.values();
  }

  async commit() {
    if (!this.writes.length) return;
    const names = [...new Set(this.writes.map((write) => write.store))];
    const tx = this.db.transaction(names, 'readwrite', { durability: 'strict' });
    const done = tx.done;
    void done.catch(() => undefined);
    try {
      // Issue all native requests before awaiting anything. A synchronous
      // exception after a successful put must still abort the entire batch.
      const pending = this.writes.map((write) => {
        const store = tx.objectStore(write.store);
        const request =
          write.op === 'clear'
            ? store.clear()
            : write.op === 'delete'
              ? store.delete(write.key)
              : store.keyPath === null
                ? store[write.op](write.value, write.key)
                : store[write.op](write.value);
        void request.catch(() => undefined);
        return request;
      });
      await Promise.all(pending);
      await done;
    } catch (error) {
      try {
        tx.abort();
      } catch {
        /* already aborted */
      }
      await done.catch(() => undefined);
      throw error;
    }
  }
}
