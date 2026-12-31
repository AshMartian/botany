import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it, vi } from 'vitest';
import Game, { PLAYER_ID_STORAGE_KEY } from '@/models/Game';
import Canvas from '@/models/scene/Canvas';
import { gainExperience, onExperienceGain } from '@/services/Experience';
import { checkpoint } from '@/services/MissionCheckpoint';
import * as saves from '@/services/GameSaves';
import { hydrateRecords, savedRecord, updateRecord } from '@/services/GameRecords';
import { COLONY_KEY } from '@/services/saves/gameKeys';
import { useColonyStore } from '@/stores/colonyStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { createTestGameClient } from './testTransport';
import { failRecord, freshStorage } from './gameStorage';

vi.mock('@babylonjs/inspector', () => ({}));
freshStorage();
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

async function restart() {
  saves.setGameSaveClient(createTestGameClient());
  await hydrateRecords();
  setActivePinia(createPinia());
}

it('imports only once, leaving deleted keys absent, backups unchanged and reserved keys intact', async () => {
  const db = saves.gameSaves().database(saves.inventorySchema);
  await db.saveJSON('inventory-revision:test', 'protected');
  localStorage.setItem('inventory-revision:test', 'old-revision');
  localStorage.setItem(PLAYER_ID_STORAGE_KEY, 'old-player');
  localStorage.setItem(COLONY_KEY, '{"xp":12}');
  localStorage.setItem('replicator:recipe:one', '{"recipe":"wire"}');
  await hydrateRecords();
  expect(savedRecord('replicator:recipe:one')).toEqual({ recipe: 'wire' });
  expect(savedRecord(PLAYER_ID_STORAGE_KEY)).toBe('old-player');
  expect(await db.readJSON('inventory-revision:test')).toBe('protected');
  expect(await useColonyStore().earn(4)).toBe(true);
  await updateRecord(PLAYER_ID_STORAGE_KEY, () => undefined);
  await restart();
  expect(savedRecord(PLAYER_ID_STORAGE_KEY)).toBeUndefined();
  expect(useColonyStore().data.xp).toBe(16);
  expect(localStorage.getItem(COLONY_KEY)).toBe('{"xp":12}');
  expect(localStorage.getItem(PLAYER_ID_STORAGE_KEY)).toBe('old-player');
});

it('rolls back the entire import on a malformed record and refuses a corrupt authoritative save', async () => {
  localStorage.setItem(PLAYER_ID_STORAGE_KEY, 'old-player');
  localStorage.setItem(COLONY_KEY, 'not json');
  await expect(hydrateRecords()).rejects.toThrow();
  const db = saves.gameSaves().database(saves.inventorySchema);
  expect(await db.readJSON(PLAYER_ID_STORAGE_KEY)).toBeUndefined();
  localStorage.setItem(COLONY_KEY, '{"xp":5}');
  await restart();
  await saves.gameSaves().database(saves.inventorySchema).saveJSON(COLONY_KEY, { xp: -2 });
  await expect(restart()).rejects.toThrow();
  expect(savedRecord(COLONY_KEY)).toBeUndefined();
  expect(localStorage.getItem(COLONY_KEY)).toBe('{"xp":5}');
});

it('serializes first-use identity creation even across independent clients', async () => {
  const first = saves.gameSaves();
  const second = createTestGameClient();
  try {
    vi.spyOn(saves, 'gameSaves').mockReturnValueOnce(first).mockReturnValueOnce(second);
    const [a, b] = await Promise.all([new Game().getPlayerId(), new Game().getPlayerId()]);
    expect(a).toBe(b);
    expect(await first.database(saves.inventorySchema).readJSON(PLAYER_ID_STORAGE_KEY)).toBe(a);
  } finally {
    second.close();
  }
});

it('combines concurrent gains and deduplicates receipts without notifying before acknowledgement', async () => {
  const event = vi.fn(),
    stop = onExperienceGain(event);
  const once = { source: 'paid', amount: 7, once: { key: 'receipt' } };
  try {
    const gains = Promise.all([
      gainExperience(once),
      gainExperience({ source: 'other', amount: 3 }),
      gainExperience(once),
    ]);
    expect(event).not.toHaveBeenCalled();
    expect(await gains).toEqual(['awarded', 'awarded', 'already-awarded']);
    expect(event).toHaveBeenCalledTimes(2);
    await restart();
    expect(useColonyStore().data.xp).toBe(10);
    expect(await gainExperience(once)).toBe('already-awarded');
  } finally {
    stop();
  }
});

it('keeps failed tick changes out of live actors and reconciles references on retry', async () => {
  const colony = useColonyStore();
  await colony.edit((d) => {
    d.settlers = 1;
    d.food = 4;
  });
  const sites = [{ id: 'home', blueprintId: 'habitat_dome_01', position: { x: 0, y: 0, z: 0 } }];
  await colony.tick(sites, new Map(), 1, 0);
  const live = colony.data,
    resident = live.residents[0];
  expect(resident).toBeDefined();
  const before = JSON.parse(JSON.stringify(live));
  const fail = failRecord();
  await colony.tick([], new Map(), 0, 2);
  expect(live).toEqual(before);
  expect(live.residents[0]).toBe(resident);
  fail.mockRestore();
  await colony.tick([], new Map(), 0, 2);
  expect(colony.data).toBe(live);
  expect(live.clock).toBe(before.clock + 1);
  expect(live.residents[0]).toBe(resident);
});

it('only clears a confirmed quota abort after a successful checkpoint retry', async () => {
  const fail = failRecord();
  await expect(checkpoint(() => undefined)).rejects.toThrow();
  fail.mockRestore();
  await expect(saves.gameSaves().flush()).rejects.toThrow();
  await expect(checkpoint(() => undefined)).resolves.toBeUndefined();
  await expect(saves.gameSaves().flush()).resolves.toBeUndefined();
});

it('rejects a newer error and never recovers a dead client with a checkpoint retry', async () => {
  const first = failRecord();
  await expect(checkpoint(() => undefined)).rejects.toThrow();
  first.mockRestore();
  failRecord();
  expect(await useColonyStore().earn(9)).toBe(false);
  await expect(checkpoint(() => undefined)).rejects.toThrow();
  saves.gameSaves().close();
  await expect(checkpoint(() => undefined)).rejects.toThrow();
  await expect(saves.gameSaves().flush()).rejects.toThrow();
});

it('cannot spawn after an in-flight start is cancelled', async () => {
  const game = new Game();
  let ready!: (id: string) => void;
  vi.spyOn(game, 'getPlayerId').mockImplementation(
    () =>
      new Promise((resolve) => {
        ready = resolve;
      })
  );
  const canvas = vi.spyOn(Canvas, 'setCanvas');
  const enter = game.init();
  game.cleanup();
  ready('cancelled');
  await enter;
  expect(usePlayerStore().selfPlayerId).not.toBe('cancelled');
  expect(canvas).not.toHaveBeenCalled();
});

it('refuses to initialize a scene if building hydration fails', async () => {
  const game = new Game();
  const canvas = vi.spyOn(Canvas, 'setCanvas');
  vi.spyOn(useBuildingStore(), 'initializeBuildingStore').mockRejectedValue(Error('Cannot load'));
  try {
    await expect(game.init()).rejects.toThrow('Cannot load');
    expect(canvas).not.toHaveBeenCalled();
  } finally {
    game.cleanup();
  }
});
