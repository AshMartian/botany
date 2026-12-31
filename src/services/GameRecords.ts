import { deviceSaves, gameSaves, inventorySchema } from './GameSaves';
import { deviceKeys, validatorFor, legacyStrings } from './saves/gameKeys';
import type { RoomOwner } from './saves';
import { COLONY_KEY } from './saves/gameKeys';

const MIGRATION = 'legacy-import-complete-v1';
const PREFERENCES = 'device-import-complete-v1';
export function recordClient(key: string) {
  return deviceKeys.has(key) ? deviceSaves() : gameSaves();
}
let records = new Map<string, unknown>();

// Reads used by synchronous Pinia initializers. Boot publishes a complete
// cache only after its migration transaction commits. Do not create a worker
// at module evaluation or when running an isolated headless simulation.
export function savedRecord<T = any>(key: string): T | undefined {
  return records.get(key) as T | undefined;
}
export function publishRecord(key: string, value: unknown, client = recordClient(key)) {
  if (client !== recordClient(key)) return;
  if (value === undefined) records.delete(key);
  else records.set(key, value);
}
export function resetRecords() {
  records = new Map();
}

// Preference-only migration is independent of solo gameplay migration. A full
// import implies both, even in previous builds which only wrote MIGRATION.
export async function hydrateRecords(
  scope: 'solo' | 'device' | 'room' = 'solo',
  owner?: RoomOwner
) {
  const client = scope === 'device' ? deviceSaves() : gameSaves();
  if (
    (scope === 'room') !== (client.roomRevision !== undefined) ||
    (scope === 'room' && owner?.kind !== 'read')
  )
    throw Error('Invalid hydration scope.');
  const next = await client.database(inventorySchema, owner).transaction(async (tx) => {
    async function complete(key: string) {
      const marker = await tx.readJSON(key);
      if (marker !== undefined && marker !== true) throw Error('Invalid save migration record.');
      return marker === true;
    }
    const full = scope === 'room' || (await complete(MIGRATION));
    const preferences = full || (await complete(PREFERENCES));
    const loaded = new Map<string, unknown>();
    for (const key of scope === 'device'
      ? deviceKeys
      : await tx.objectStore('game-json').getAllKeys()) {
      if (typeof key !== 'string') throw Error('Invalid game record key.');
      const validator = validatorFor(key);
      if (!validator || (scope === 'room' && deviceKeys.has(key))) continue;
      const value = await tx.readJSON(key, validator);
      if (value !== undefined) loaded.set(key, value);
    }
    if (!(scope === 'device' ? preferences : full)) {
      const keys =
        scope === 'device'
          ? deviceKeys
          : Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
      for (const key of keys) {
        if (key && preferences && deviceKeys.has(key)) continue;
        if (!key || loaded.has(key)) continue;
        const validator = validatorFor(key);
        if (!validator) continue;
        const raw = localStorage.getItem(key);
        if (raw === null && scope === 'device') continue;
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
      await tx.saveJSON(scope === 'device' ? PREFERENCES : MIGRATION, true);
    }
    return loaded;
  });
  if (client !== (scope === 'device' ? deviceSaves() : gameSaves()))
    throw Error('Save connection changed during loading.');
  if (scope !== 'solo') {
    for (const [key, value] of records)
      if (deviceKeys.has(key) === (scope === 'room')) next.set(key, value);
  }
  records = next;
}

// Pass immutable inputs or compute a change from the latest owned snapshot.
// A deletion remains authoritative because migration is never rerun.
export const unchangedRecord = Symbol('unchanged record');
export async function updateRecord<T>(
  key: string,
  edit: (saved?: T) => T | undefined | typeof unchangedRecord
) {
  const validator = validatorFor(key);
  if (!validator || key === COLONY_KEY || validator === 'starship')
    throw Error('Invalid game record key.');
  const client = recordClient(key);
  return client.withRoomCommand(async (owner) => {
    const result = await client.database(inventorySchema, owner).transaction(async (tx) => {
      const previous = await tx.readJSON<T>(key, validator);
      const value = edit(previous);
      if (value === unchangedRecord) return previous;
      if (value === undefined) {
        if (previous !== undefined) await tx.deleteJSON(key);
      } else if (value !== previous || typeof value === 'object') {
        await tx.saveJSON(key, value, validator);
      }
      return value;
    });
    if (owner) owner.afterCommit(() => publishRecord(key, result, client));
    else publishRecord(key, result, client);
    return result;
  });
}

export function saveRecord<T>(key: string, value: T) {
  return updateRecord<T>(key, () => value);
}
