import { usePlaytestStore } from '@/stores/playtestStore';
import { useColonyStore } from '@/stores/colonyStore';
import { gameSaves } from './GameSaves';

const retries = new WeakMap<ReturnType<typeof gameSaves>, () => void>();

// Navigation is allowed only after all writes, including actions queued
// while the position and colony checkpoints were pending, have settled.
export async function checkpoint(savePosition: () => Promise<void> | void) {
  const client = gameSaves();
  const colony = useColonyStore(),
    playtest = usePlaytestStore();
  const resume = playtest.pauseSamples();
  try {
    await savePosition();
    await playtest.drainSamples();
    if (client !== gameSaves()) throw Error('Save connection changed.');
    if (!(await colony.save())) throw Error('Colony checkpoint failed.');
    if (client !== gameSaves()) throw Error('Save connection changed.');
    retries.get(client)?.();
    await client.flush();
    retries.delete(client);
  } catch (error) {
    retries.set(client, client.checkpointRetry());
    throw error;
  } finally {
    resume();
  }
}
