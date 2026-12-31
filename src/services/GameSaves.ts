import { sharedActive } from './shared/WorldScope';
import { resetRecords } from './GameRecords';
import { createSaveClient, type SaveClient, type SaveSchema, type SaveTransaction } from './saves';

export const inventorySchema: SaveSchema = {
  name: 'game-inventory',
  version: 4,
  stores: { 'player-inventories': {}, 'polar-deposits': {}, 'game-json': {} },
  jsonStore: 'game-json',
};
export const buildingSchema: SaveSchema = {
  name: 'game-buildings',
  version: 2,
  stores: { 'placed-structures': { keyPath: 'id' } },
};
// Only a journaled inventory command supplies this one-shot proof writer.
export type RecordTerrainChange = (tx: SaveTransaction) => Promise<void>;
export const terrainSchema: SaveSchema = {
  name: 'game-terrain',
  version: 3,
  stores: { 'terrain-chunks': {}, 'terrain-metadata': {} },
};

let client: SaveClient | undefined;
export function gameSaves() {
  if (sharedActive()) throw Error('Shared saves require a room-scoped worker.');
  return (client ??= createSaveClient());
}

// Inject the same worker protocol over a test port. Production never
// substitutes synchronous storage when the module worker is unavailable.
export function setGameSaveClient(replacement: SaveClient | undefined) {
  client?.close();
  client = replacement;
  resetRecords();
}
if (import.meta.hot) import.meta.hot.dispose(() => setGameSaveClient(undefined));
