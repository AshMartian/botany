import { gameSaves, inventorySchema } from './GameSaves';
import { validatorFor, legacyStrings } from './saves/gameKeys';
import type { SaveClient } from './saves';
import { COLONY_KEY } from './saves/gameKeys';

const MIGRATION = 'legacy-import-complete-v1';
let owner: SaveClient | undefined;
let records = new Map<string, unknown>();

// Reads used by synchronous Pinia initializers. Boot publishes a complete
// cache only after its migration transaction commits. Do not create a worker
// at module evaluation or when running an isolated headless simulation.
export function savedRecord<T = any>(key: string): T | undefined {
  return records.get(key) as T | undefined;
}
export function publishRecord(key: string, value: unknown, client = gameSaves()) {
  if (client !== gameSaves()) return;
  if (owner !== client) {
    owner = client;
    records = new Map();
  }
  if (value === undefined) records.delete(key);
  else records.set(key, value);
}
export function resetRecords() {
  owner = undefined;
  records = new Map();
}

export async function hydrateRecords() {
  const client = gameSaves();
  const next = await client.database(inventorySchema).transaction(async (tx) => {
    const marker = await tx.readJSON(MIGRATION);
    if (marker !== undefined && marker !== true) throw Error('Invalid save migration record.');
    const loaded = new Map<string, unknown>();
    for (const key of await tx.objectStore('game-json').getAllKeys()) {
      if (typeof key !== 'string') throw Error('Invalid game record key.');
      const validator = validatorFor(key);
      if (validator) loaded.set(key, await tx.readJSON(key, validator));
    }
    if (!marker) {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || loaded.has(key)) continue;
        const validator = validatorFor(key);
        if (!validator) continue;
        const raw = localStorage.getItem(key);
        if (raw === null) throw Error('Legacy save changed during migration.');
        if (legacyStrings.has(validator)) {
          await tx.saveJSON(key, raw, validator);
          loaded.set(key, raw);
        } else {
          const value = await tx.importJSON(
            key,
            raw,
            key === COLONY_KEY
              ? 'legacyColony'
              : validator === 'starship'
                ? 'legacyShip'
                : validator
          );
          loaded.set(key, value);
        }
      }
      await tx.saveJSON(MIGRATION, true);
    }
    return loaded;
  });
  if (client !== gameSaves()) throw Error('Save connection changed during loading.');
  owner = client;
  records = next;
}

// Pass immutable inputs or compute a change from the latest owned snapshot.
// A deletion remains authoritative because migration is never rerun.
export async function updateRecord<T>(key: string, edit: (saved?: T) => T | undefined) {
  const validator = validatorFor(key);
  if (!validator || key === COLONY_KEY || validator === 'starship')
    throw Error('Invalid game record key.');
  const client = gameSaves();
  const result = await client.database(inventorySchema).transaction(async (tx) => {
    const previous = await tx.readJSON<T>(key, validator);
    const value = edit(previous);
    if (value === undefined) {
      if (previous !== undefined) await tx.deleteJSON(key);
    } else if (value !== previous || typeof value === 'object') {
      await tx.saveJSON(key, value, validator);
    }
    return value;
  });
  publishRecord(key, result, client);
  return result;
}

export function saveRecord<T>(key: string, value: T) {
  return updateRecord<T>(key, () => value);
}
