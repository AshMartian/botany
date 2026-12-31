import { sharedActive } from './shared/WorldScope';
import { resetRecords } from './GameRecords';
import { createSaveClient, type SaveClient, type SaveTransaction } from './saves';

export { inventorySchema, buildingSchema, terrainSchema } from './saves/gameSchemas';

// Only a journaled inventory command supplies this one-shot proof writer.
export type RecordTerrainChange = (tx: SaveTransaction) => Promise<void>;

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
