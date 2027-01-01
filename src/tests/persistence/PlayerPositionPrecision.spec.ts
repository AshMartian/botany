import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { PLANET_HEIGHT, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { hydrateRecords } from '@/services/GameRecords';
import * as saves from '@/services/GameSaves';
import { usePlayerStore } from '@/stores/playerStore';
import { failRecord, freshStorage, observeWrites } from './gameStorage';
import { createTestGameClient } from './testTransport';

freshStorage();
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

const key = 'playerGlobalPosition';
const start = { x: 3746.6513 / PLANET_WIDTH, z: 3740.4218 / PLANET_HEIGHT };
const displaced = (x: number, z: number) => ({
  x: start.x + x / PLANET_WIDTH,
  z: start.z + z / PLANET_HEIGHT,
});
const read = () => saves.gameSaves().database(saves.inventorySchema).readJSON(key);

async function coldPlayer() {
  saves.setGameSaveClient(createTestGameClient());
  await hydrateRecords();
  setActivePinia(createPinia());
  return usePlayerStore();
}

it('commits an ordinary short walk and restores that location through a new host and Pinia', async () => {
  const player = usePlayerStore();
  await player.setPlayerGlobalPosition(start);
  const walked = displaced(4.0961, 3.5546);
  expect(Math.abs(walked.x - start.x)).toBeLessThan(0.001);
  expect(Math.abs(walked.z - start.z)).toBeLessThan(0.001);
  await player.setPlayerGlobalPosition(walked);
  expect((await read()).position).toEqual(walked);
  expect((await coldPlayer()).getPlayerGlobalPosition()).toEqual(walked);
});

it('filters identical and submillimetre jitter but accumulates diagonal motion from the last commit', async () => {
  const player = usePlayerStore();
  await player.setPlayerGlobalPosition(start);
  let writes = 0;
  observeWrites((_database, store) => {
    if (store === 'game-json') writes++;
  });
  await player.setPlayerGlobalPosition(start);
  await player.setPlayerGlobalPosition(displaced(0.0004, 0.0004));
  expect(writes).toBe(0);
  expect(player.globalPosition).toEqual(start);
  // Each axis is below 1 mm, but the combined displacement exceeds 1 mm.
  const diagonal = displaced(0.0008, 0.0008);
  await player.setPlayerGlobalPosition(diagonal);
  expect(writes).toBe(1);
  expect((await coldPlayer()).getPlayerGlobalPosition()).toEqual(diagonal);
});

it('still writes a forced sample even when its position is unchanged', async () => {
  const player = usePlayerStore();
  await player.setPlayerGlobalPosition(start);
  let writes = 0;
  observeWrites((_database, store) => {
    if (store === 'game-json') writes++;
  });
  await player.setPlayerGlobalPosition(start, true);
  expect(writes).toBe(1);
  expect((await read()).position).toEqual(start);
});

it('does not publish a short walk whose epoch expires while waiting for storage ownership', async () => {
  const player = usePlayerStore();
  await player.setPlayerGlobalPosition(start);
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocked = saves.gameSaves().database(saves.inventorySchema).transaction(() => gate);
  let current = true;
  const saving = player.setPlayerGlobalPosition(displaced(4, 3), false, () => current);
  current = false;
  release();
  await Promise.all([blocked, saving]);
  expect(player.globalPosition).toEqual(start);
  expect((await coldPlayer()).getPlayerGlobalPosition()).toEqual(start);
});

it('keeps a stale captured client from writing a short walk into the replacement client', async () => {
  const player = usePlayerStore();
  await player.setPlayerGlobalPosition(start);
  const previousClient = saves.gameSaves();
  saves.setGameSaveClient(createTestGameClient());
  // Model replacement immediately after the action captures its original client.
  // All database work still goes through the replacement's real native host.
  const capture = vi.spyOn(saves, 'gameSaves').mockReturnValueOnce(previousClient);
  try {
    await player.setPlayerGlobalPosition(displaced(4, 3), true);
    expect(player.globalPosition).toEqual(start);
    expect((await read()).position).toEqual(start);
  } finally {
    capture.mockRestore();
  }
  expect((await coldPlayer()).getPlayerGlobalPosition()).toEqual(start);
});

it('rejects invalid positions without writes and retains normalized clamping', async () => {
  const player = usePlayerStore();
  await player.setPlayerGlobalPosition(start);
  let writes = 0;
  observeWrites((_database, store) => {
    if (store === 'game-json') writes++;
  });
  for (const position of [{ x: NaN, z: 0 }, { x: 0, z: Infinity }])
    await expect(player.setPlayerGlobalPosition(position)).rejects.toThrow('invalid position');
  expect(writes).toBe(0);
  expect(player.globalPosition).toEqual(start);
  await player.setPlayerGlobalPosition({ x: -1, z: 2 });
  expect((await coldPlayer()).getPlayerGlobalPosition()).toEqual({ x: 0, z: 1 });
});

it('propagates a failed short-walk commit and retains the previous durable position for retry', async () => {
  const player = usePlayerStore();
  await player.setPlayerGlobalPosition(start);
  const fail = failRecord(key);
  const walked = displaced(4, 3);
  await expect(player.setPlayerGlobalPosition(walked)).rejects.toThrow();
  expect(player.globalPosition).toEqual(start);
  await expect(saves.gameSaves().flush()).rejects.toThrow();
  fail.mockRestore();
  expect((await coldPlayer()).getPlayerGlobalPosition()).toEqual(start);
  await usePlayerStore().setPlayerGlobalPosition(walked);
  expect((await coldPlayer()).getPlayerGlobalPosition()).toEqual(walked);
});
