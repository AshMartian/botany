import { openDB, deleteDB, type IDBPDatabase } from 'idb';
import { v4 as uuid } from 'uuid';

const REGISTRY = 'terraform-save-mutex-v1';
const PREFIX = 'terraform-save-owner-v1-';

// Compare-and-release prevents a late contender from clearing a newer owner's claim.
async function claim(registry: IDBPDatabase, key: string, token: string, release = false) {
  const tx = registry.transaction('owners', 'readwrite');
  const done = tx.done;
  void done.catch(() => undefined);
  try {
    const owner: unknown = await tx.store.get(key);
    if (owner !== undefined && (typeof owner !== 'string' || !/^[a-f0-9-]{36}$/.test(owner)))
      throw Error('Invalid save mutex owner.');
    if (release) {
      if (owner === token) await tx.store.delete(key);
    } else if (owner === undefined) await tx.store.put(token, key);
    await done;
    return owner;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* already finished */
    }
    await done.catch(() => undefined);
    throw error;
  }
}

// Same connection-lifetime proof as ConstructionMutex. A dedicated, empty DB
// stays open during planning, with no native transaction kept alive.
async function withConnection(key: string, run: () => Promise<void>, lost: () => void) {
  const token = uuid();
  const registry = await openDB(REGISTRY, 1, {
    upgrade(db) {
      db.createObjectStore('owners');
    },
  });
  let lifetime: IDBPDatabase | undefined;
  try {
    lifetime = await openDB(PREFIX + token, 1, { terminated: lost });
    for (;;) {
      const current = await claim(registry, key, token);
      if (!current) break;
      await deleteDB(PREFIX + current);
      await claim(registry, key, current, true);
    }
    await run();
    // A failed release leaves a stale claim. The next contender can prove
    // our connection closed even when quota prevents registry cleanup.
    await claim(registry, key, token, true).catch(() => undefined);
  } finally {
    lifetime?.close();
    registry.close();
    await deleteDB(PREFIX + token).catch(() => undefined);
  }
}

export async function acquire(name: string, lost: () => void) {
  let entered!: () => void, release!: () => void;
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const run = () => {
    entered();
    return hold;
  };
  const key = 'terraform-save:' + name;
  const locks = globalThis.navigator?.locks;
  const finished = locks ? locks.request(key, run) : withConnection(key, run, lost);
  await Promise.race([ready, finished]);
  // A rejected lock request after entry means ownership was revoked.
  let releasing = false;
  void finished.catch(() => {
    if (!releasing) lost();
  });
  return async () => {
    releasing = true;
    release();
    await finished;
  };
}
