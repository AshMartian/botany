import { validatorFor, COLONY_KEY } from './gameKeys';
import type { SaveKey, Validators } from './protocol';
import type { RoomChange } from './roomProtocol';

export const migration = 'legacy-import-complete-v1';
export const identity = 'terraform_together_player_id';
const sharedJSON = [COLONY_KEY, 'terraform-guidance-v1', 'terraform-playtest-v1'];
const privateJSON = [
  'playerGlobalPosition',
  'terraform-personal-starship-v1',
  'terraform-pioneer-wrecks-v1',
  'terraform-navigation-v1',
  'terraform-objectives-v1',
  'terraform-objectives-v1-active',
  'completedLevelsIds',
  'lastCompletedLevelsId',
  'pending-shovel',
  migration,
];
const polarRevision = 'polar-revision-v1';
const arrays = {
  Float32Array,
  Float64Array,
  Uint8Array,
  Uint8ClampedArray,
  Uint16Array,
  Uint32Array,
  Int8Array,
  Int16Array,
  Int32Array,
};

function encode(value: unknown): unknown {
  if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer) {
    const bytes =
      value instanceof ArrayBuffer
        ? new Uint8Array(value)
        : new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192)
      binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return { $colonyArray: value.constructor.name, bytes: btoa(binary) };
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw Error('Invalid colony number.');
  if (Array.isArray(value)) return value.map(encode);
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value, '$colonyArray')) throw Error('Reserved colony field.');
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, encode(v)]));
  }
  return value;
}
function decode(value: any): any {
  if (Array.isArray(value)) return value.map(decode);
  if (value && typeof value === 'object') {
    if (Object.hasOwn(value, '$colonyArray')) {
      const name = value.$colonyArray;
      if (
        typeof value.bytes !== 'string' ||
        typeof name !== 'string' ||
        Object.keys(value).length !== 2 ||
        (name !== 'ArrayBuffer' && !Object.hasOwn(arrays, name))
      )
        throw Error('Invalid colony buffer.');
      const bytes = Uint8Array.from(atob(value.bytes), (c) => c.charCodeAt(0));
      if (name === 'ArrayBuffer') return bytes.buffer;
      return new arrays[name as keyof typeof arrays](bytes.buffer);
    }
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, decode(v)]));
  }
  if (typeof value === 'number' && !Number.isFinite(value)) throw Error('Invalid colony number.');
  return value;
}
export interface Row {
  db: string;
  store: string;
  key: SaveKey;
  value?: unknown;
}
export interface Patch extends Row {
  delete?: boolean;
}
export interface Update {
  revision: number;
  reset: boolean;
  patches: Patch[];
}

function route(player: string, store: string, key: SaveKey) {
  if (typeof key !== 'string' || !key || key.length > 180) throw Error('Invalid colony key.');
  const personal = player + '/' + key;
  switch (store) {
    case 'game-json':
      if (sharedJSON.includes(key)) return { db: 'local', store: 'state', key };
      if (key === polarRevision) return { db: 'game-inventory', store, key };
      if (
        privateJSON.includes(key) ||
        key === 'inventory-revision:' + player ||
        key.startsWith('replicator:recipe:') ||
        key.startsWith('terraform.storage.slots.v1.')
      )
        return { db: 'game-inventory', store, key: personal };
      break;
    case 'player-inventories':
      if ([player, 'terraform-production-v1', 'terraform-construction-payments-v1'].includes(key))
        return { db: 'game-inventory', store, key };
      break;
    case 'polar-deposits':
      return { db: 'game-inventory', store, key };
    case 'placed-structures':
      return { db: 'game-buildings', store, key };
    case 'terrain-chunks':
      return { db: 'game-terrain', store, key };
    case 'terrain-metadata':
      if (key === 'last-shovel' || key === 'last-pioneer-crash')
        return { db: 'game-terrain', store, key: personal };
  }
  throw Error('Unknown or foreign colony record.');
}

function validate(
  validators: Validators,
  player: string,
  store: string,
  key: string,
  value: any,
  legacy = false
) {
  switch (store) {
    case 'game-json': {
      if (typeof value !== 'string') throw Error('Invalid JSON record.');
      const parsed = JSON.parse(value);
      if (key === migration) {
        if (parsed !== true) throw Error('Invalid migration marker.');
      } else if (key === 'pending-shovel') {
        validators.pendingShovel(parsed);
        if (parsed.player !== player) throw Error('Foreign shovel claim.');
      } else if (key === polarRevision || key === 'inventory-revision:' + player)
        validators.identity(parsed);
      else if (key === 'terraform-pioneer-wrecks-v1') {
        validators.pioneerWrecks(parsed);
        if (
          parsed.wrecks.some((wreck: { owner?: string }) => wreck.owner && wreck.owner !== player)
        )
          throw Error('Foreign Pioneer wreck.');
      } else if (key === COLONY_KEY && legacy)
        return JSON.stringify(validators.legacyColony(parsed));
      else {
        const validator = validatorFor(key);
        if (!validator) throw Error('Unknown colony validator.');
        validators[validator](parsed);
      }
      break;
    }
    case 'player-inventories':
      // Keep missing legacy stack IDs visible to inventoryLoad so the
      // gameplay migration durably writes them exactly once.
      if (key === player) validators.inventory(structuredClone(value));
      else if (key === 'terraform-production-v1') validators.production(value);
      else validators.constructionPayments(value);
      break;
    case 'polar-deposits':
      validators.polar(value);
      if (key !== value.key) throw Error('Mismatched polar record.');
      break;
    case 'terrain-metadata':
      validators.identity(value);
      if (key === 'last-pioneer-crash' && !/^[\w-]{1,120}$/.test(value))
        throw Error('Invalid Pioneer crash receipt.');
      break;
    case 'terrain-chunks':
      if (
        value?.chunkId !== key ||
        !Array.isArray(value.vertexData) ||
        !Array.isArray(value.resourceNodes) ||
        (value.baseGrid !== undefined && !(value.baseGrid instanceof Float32Array))
      )
        throw Error('Invalid colony terrain.');
      break;
    case 'placed-structures':
      if (value?.id !== key) throw Error('Invalid colony structure.');
      validators.buildings([value]);
      break;
  }
  return value;
}

export function toPatch(row: Row, player: string, validators: Validators): Patch {
  const path = route(player, row.store, row.key);
  if (row.value === undefined) {
    if (row.store === 'game-json' && row.key === COLONY_KEY) throw Error('Missing colony.');
    return { ...path, delete: true };
  }
  const value = encode(validate(validators, player, row.store, String(row.key), row.value));
  // Legacy local/state was a raw string or the server's initial waterFrame
  // object. Version new snapshots to preserve strict validation on reload.
  return {
    ...path,
    value: path.db === 'local' && row.key === COLONY_KEY ? { workerSaves: 2, json: value } : value,
  };
}
export function fromPatch(patch: Patch, player: string, validators: Validators): Row | undefined {
  if (
    !patch ||
    typeof patch.key !== 'string' ||
    (patch.delete !== undefined && patch.delete !== true) ||
    Object.hasOwn(patch, 'value') === !!patch.delete
  )
    throw Error('Invalid colony patch.');
  if (
    patch.db === 'local' &&
    patch.store === 'state' &&
    /^terraform-(quests?|experience)/.test(patch.key)
  )
    return; // Historical unused records remain intact in SQLite.
  const store = patch.db === 'local' ? 'game-json' : patch.store;
  const key =
    (patch.store === 'game-json' || patch.store === 'terrain-metadata') &&
    patch.key.startsWith(player + '/')
      ? patch.key.slice(player.length + 1)
      : patch.key;
  const path = route(player, store, key);
  if (path.db !== patch.db || path.store !== patch.store || path.key !== patch.key)
    throw Error('Invalid colony record path.');
  const db = patch.db === 'local' ? 'game-inventory' : patch.db;
  if (patch.delete) {
    if (store === 'game-json' && (key === migration || key === COLONY_KEY))
      throw Error('Missing colony metadata.');
    return { db, store, key };
  }
  const current =
    patch.db === 'local' &&
    key === COLONY_KEY &&
    (patch.value as { workerSaves?: number })?.workerSaves === 2;
  const raw = current
    ? (patch.value as { json: string }).json
    : patch.db === 'local' && typeof patch.value !== 'string'
      ? JSON.stringify(patch.value)
      : decode(patch.value);
  return {
    db,
    store,
    key,
    value: validate(validators, player, store, key, raw, patch.db === 'local' && !current),
  };
}
export function notification(rows: Iterable<Row>, revision: number, reset: boolean): RoomChange {
  const stores = new Set<string>(),
    terrainKeys: string[] = [];
  for (const row of rows) {
    stores.add(row.store);
    if (!reset && row.store === 'terrain-chunks') {
      if (terrainKeys.length === 64) reset = true;
      else terrainKeys.push(String(row.key));
    }
  }
  return { revision, reset, stores: [...stores], terrainKeys: reset ? [] : terrainKeys };
}
