import { openDB, deleteDB, type IDBPDatabase } from 'idb';
import { v4 as uuid } from 'uuid';
import { withSharedMutation } from '@/services/shared/SharedClient';

/** Separate from game-inventory: no resource database version/schema change. */
export const CONSTRUCTION_MUTEX_DB = 'terraform-construction-mutex-v1';
export const CONSTRUCTION_OWNER_PREFIX = 'terraform-construction-owner-v1-';
const STORE = 'owners';
const KEY = 'world';
interface Owner {
  token: string;
  database: string;
  playerId: string;
}
function ownerRecord(value: unknown): Owner | undefined {
  if (value === undefined) return undefined;
  const owner = value as Owner;
  if (
    !owner ||
    typeof owner.token !== 'string' ||
    !owner.token ||
    owner.database !== CONSTRUCTION_OWNER_PREFIX + owner.token ||
    typeof owner.playerId !== 'string'
  )
    throw new Error('Invalid construction mutex ownership record.');
  return owner;
}
async function registryChange(
  database: IDBPDatabase,
  owner: Owner,
  release: boolean
): Promise<Owner | undefined> {
  const tx = database.transaction(STORE, 'readwrite');
  const done = tx.done;
  void done.catch(() => undefined);
  try {
    const current = ownerRecord(await tx.store.get(KEY));
    if (release) {
      if (current?.token === owner.token) await tx.store.delete(KEY);
    } else if (!current) await tx.store.put(owner, KEY);
    await done;
    return current;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /* Already aborted. */
    }
    await done.catch(() => undefined);
    throw error;
  }
}
/** Universal same-origin mutex, also on HTTP without Web Locks.
 * Short registry claims commit before critical work. The dedicated owner DB
 * connection then stays open until payment/save/compensation settles. A contender
 * can reclaim only after deleteDB(owner.database) succeeds; native context death
 * closes the connection. No transaction keepalive, polling, timer lease or timeout. */
export async function withConstructionMutex<T>(
  playerId: string,
  operation: () => Promise<T>
): Promise<T> {
  return withSharedMutation(() => localConstructionMutex(playerId,operation));
}
async function localConstructionMutex<T>(playerId: string, operation: () => Promise<T>): Promise<T> {
  if (!globalThis.indexedDB) throw new Error('Construction storage locking is unavailable.');
  const registry = await openDB(CONSTRUCTION_MUTEX_DB, 1, {
    upgrade(database) {
      database.createObjectStore(STORE);
    },
  });
  const token = uuid(),
    owner: Owner = {
      token,
      database: CONSTRUCTION_OWNER_PREFIX + token,
      playerId,
    };
  let lifetime: IDBPDatabase | undefined;
  let claimed = false;
  try {
    lifetime = await openDB(owner.database, 1, {
      // Do not honor a contender's delete until our critical work settles.
      blocking() {
        /* Released only by finally below. */
      },
    });
    for (;;) {
      const current = await registryChange(registry, owner, false);
      if (!current) {
        claimed = true;
        break;
      }
      await deleteDB(current.database);
      // Another contender may already have claimed; never clear its ownership.
      await registryChange(registry, current, true);
    }
    return await operation();
  } finally {
    if (claimed) {
      try {
        await registryChange(registry, owner, true);
      } catch (error) {
        // Work settled. A stale record can be reclaimed only after the next
        // contender proves our connection closed, preserving receipt recovery.
        console.warn('Construction mutex release retained stale ownership:', error);
      }
    }
    lifetime?.close();
    registry.close();
    // Metadata only. A failed cleanup leaves an empty owner DB, not a live lease.
    try {
      await deleteDB(owner.database);
    } catch (error) {
      console.warn('Construction owner metadata cleanup failed:', error);
    }
  }
}
