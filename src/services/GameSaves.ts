import { sharedActive } from './shared/WorldScope';
import { resetRecords } from './GameRecords';
import { createSaveClient, type SaveClient, type SaveTransaction } from './saves';

export { inventorySchema, buildingSchema, terrainSchema } from './saves/gameSchemas';
export type RecordTerrainChange = (tx: SaveTransaction) => Promise<void>;

let client: SaveClient | undefined;
let device: SaveClient | undefined;
let checkpoints = 0;
let clientGeneration = 0;
/** Increases on every explicit client replacement, including reused objects. */
export const saveClientGeneration = () => clientGeneration;
/** Fired before replacing the active save clients, so personal UI can clear. */
export const SAVE_CLIENT_CHANGING = 'terraform-save-client-changing';
export const checkpointActive = () => checkpoints > 0;
export function pausePeriodicWrites() {
  checkpoints++;
  return () => {
    checkpoints--;
  };
}
export function gameSaves() {
  if (!client && sharedActive()) throw Error('Join a colony before playing.');
  return (client ??= createSaveClient());
}
export function deviceSaves() {
  return device ?? gameSaves();
}
export function saveClients() {
  const world = gameSaves();
  return device && device !== world ? [world, device] : [world];
}
export async function flushSaves(clients = saveClients()) {
  // An action on one client may finish by starting work on the other.
  // Drain both together and verify a stable generation before navigation.
  for (;;) {
    const marks = clients.map((c) => c.activity);
    const results = await Promise.allSettled(clients.map((c) => c.flush()));
    for (const result of results) if (result.status === 'rejected') throw result.reason;
    if (clients[0] !== gameSaves() || clients.at(-1) !== deviceSaves())
      throw Error('Save connection changed.');
    if (clients.every((c, i) => c.activity === marks[i])) return;
  }
}

export function setGameSaveClient(replacement: SaveClient | undefined, preferences?: SaveClient) {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(SAVE_CLIENT_CHANGING));
  clientGeneration++;
  client?.close();
  device?.close();
  client = replacement;
  device = preferences;
  resetRecords();
}
if (import.meta.hot) import.meta.hot.dispose(() => setGameSaveClient(undefined));
