import { usePlaytestStore } from '@/stores/playtestStore';
import { useColonyStore } from '@/stores/colonyStore';
import { gameSaves, flushSaves, saveClients, pausePeriodicWrites } from './GameSaves';

const retries = new WeakMap<ReturnType<typeof gameSaves>, () => void>();

// Navigation is allowed only after all writes, including actions queued
// while the position and colony checkpoints were pending, have settled.
export async function checkpoint(savePosition: () => Promise<void> | void) {
  const client = gameSaves();
  const colony = useColonyStore(),
    playtest = usePlaytestStore();
  const clients = saveClients();
  const unpause = pausePeriodicWrites();
  const resume = playtest.pauseSamples();
  try {
    await savePosition();
    await playtest.drainSamples();
    if (client !== gameSaves()) throw Error('Save connection changed.');
    if (!(await colony.save())) throw Error('Colony checkpoint failed.');
    if (client !== gameSaves()) throw Error('Save connection changed.');
    for (const c of clients) retries.get(c)?.();
    await flushSaves(clients);
    for (const c of clients) retries.delete(c);
  } catch (error) {
    for (const c of clients) retries.set(c, c.checkpointRetry());
    throw error;
  } finally {
    unpause();
    resume();
  }
}
