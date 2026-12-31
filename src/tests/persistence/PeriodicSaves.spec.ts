import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { gameSaves, inventorySchema } from '@/services/GameSaves';
import { checkpoint } from '@/services/MissionCheckpoint';
import { startOnboarding } from '@/services/OnboardingService';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { usePlaytestStore } from '@/stores/playtestStore';
import { useProductionStore } from '@/stores/productionStore';
import { freshStorage, failRecord } from './gameStorage';

freshStorage();

it('coalesces scheduled foreground samples and lets preferences and checkpoints pass a slow worker', async () => {
  setActivePinia(createPinia());
  const app = useAppStore(),
    playtest = usePlaytestStore(),
    quality = usePerformanceStore();
  useProductionStore().ready = true;
  const db = gameSaves().database(inventorySchema);
  let sample!: () => void,
    dispose!: () => void,
    release!: () => void,
    now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void) => {
    sample = fn;
    return 123;
  }) as typeof setInterval);
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const writes: string[] = [];
  const put = IDBObjectStore.prototype.put;
  vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
    this: IDBObjectStore,
    value,
    key
  ) {
    if (this.name === 'game-json') writes.push(String(key));
    return put.call(this, value, key);
  });
  startOnboarding({
    onDisposeObservable: {
      addOnce(fn: () => void) {
        dispose = fn;
      },
    },
  } as never);
  const run = (seconds: number) => {
    for (let i = 0; i < seconds; i++) {
      now += 1000;
      sample();
    }
  };
  run(12);
  await gameSaves().flush();
  expect(writes).toEqual([]);
  app.isPlayerSpawned = true;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocked = db.transaction(() => gate);
  run(45);
  document.dispatchEvent(new Event('visibilitychange'));
  const preference = quality.setMode('high');
  const update = checkpoint(() => undefined);
  expect(writes).toEqual([]);
  release();
  await Promise.all([blocked, preference, update]);
  const key = 'terraform-playtest-v1';
  expect(writes.slice(0, 2)).toEqual([key, 'terraform-performance-v1']);
  expect(writes.filter((k) => k === key)).toHaveLength(2);
  expect((await db.readJSON(key)).foregroundSeconds).toBe(45);
  run(13);
  await gameSaves().flush();
  expect(writes.filter((k) => k === key)).toHaveLength(3);
  await playtest.note('event', 'manual');
  playtest.record!.feedback = 'retained';
  await playtest.persist();
  run(1);
  await gameSaves().flush();
  expect(await db.readJSON(key)).toMatchObject({
    foregroundSeconds: 59,
    events: [{ kind: 'event', name: 'manual' }],
    feedback: 'retained',
  });
  run(10);
  await playtest.start();
  run(1);
  await gameSaves().flush();
  expect((await db.readJSON(key)).foregroundSeconds).toBe(1);
  app.isPlayerSpawned = false;
  const before = writes.length;
  run(45);
  dispose();
  await gameSaves().flush();
  expect(writes).toHaveLength(before);
});

it('keeps one position sample behind a slow save and checkpoints the latest owned location', async () => {
  const { default: Game } = await import('@/models/Game');
  const { default: PlayerSpawner } = await import('@/models/playerOnline/PlayerSpawner');
  const { default: WorldManager } = await import('@/models/terrain/WorldManager');
  const { usePlayerStore } = await import('@/stores/playerStore');
  const { Vector3 } = await import('@babylonjs/core');
  setActivePinia(createPinia());
  const db = gameSaves().database(inventorySchema);
  const player = usePlayerStore();
  player.setPlayerId('original');
  const position = new Vector3(0, 0, 0);
  const scene = { getMeshByName: () => ({ position }) } as never;
  WorldManager.initialize(new Vector3(3744, 0, 3744));
  const spawner = new PlayerSpawner(scene);
  const save = vi.spyOn(spawner, 'savePlayerPosition');
  const game = new Game();
  Object.assign(game, { scene, playerSpawner: spawner });
  let sample!: () => void, release!: () => void;
  vi.spyOn(window, 'setInterval').mockImplementation(((fn: () => void) => {
    sample = fn;
    return 123;
  }) as typeof setInterval);
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocked = db.transaction(() => gate);
  game['startPositionPersistence']();
  for (let i = 0; i < 40; ++i) {
    position.x += 2;
    sample();
  }
  expect(save).toHaveBeenCalledTimes(1);
  const expected = WorldManager.toGlobal(position);
  const update = game.saveForUpdate();
  release();
  await Promise.all([blocked, update]);
  expect(save).toHaveBeenCalledTimes(2);
  const location = {
    x: expected.x / WorldManager.WORLD_WIDTH,
    z: expected.z / WorldManager.WORLD_HEIGHT,
  };
  expect((await db.readJSON('playerGlobalPosition')).position).toEqual(location);
  expect(player.globalPosition).toEqual(location);
  position.x += 100;
  sample();
  player.setPlayerId('replacement');
  await gameSaves().flush();
  expect((await db.readJSON('playerGlobalPosition')).position).toEqual(location);
  expect(player.globalPosition).toEqual(location);
}, 120000);

it('drains all coalesced observations when stopped before the first reply', async () => {
  setActivePinia(createPinia());
  const playtest = usePlaytestStore(),
    db = gameSaves().database(inventorySchema);
  let dispose!: () => void, release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocker = db.transaction(() => gate);
  startOnboarding({
    onDisposeObservable: {
      addOnce(fn: () => void) {
        dispose = fn;
      },
    },
  } as never);
  for (let i = 0; i < 45; i++) playtest.tick(1, true);
  dispose();
  release();
  await blocker;
  await gameSaves().flush();
  expect((await db.readJSON('terraform-playtest-v1')).foregroundSeconds).toBe(45);
});

it('pauses admission during the last delayed drain and resumes on continued play', async () => {
  setActivePinia(createPinia());
  const playtest = usePlaytestStore();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const persist = playtest.persist;
  let calls = 0;
  vi.spyOn(playtest, 'persist').mockImplementation(async (...args) => {
    if (++calls === 2) await gate;
    return persist(...args);
  });
  playtest.tick(1, true);
  playtest.tick(3, true);
  const saving = checkpoint(() => undefined);
  await vi.waitFor(() => expect(calls).toBe(2));
  for (let i = 0; i < 20; i++) playtest.tick(1, true);
  release();
  await saving;
  expect(playtest.record?.foregroundSeconds).toBe(4);
  await playtest.tick(1, true);
  expect(playtest.record?.foregroundSeconds).toBe(5);
});

it.each([true, false])(
  'restores only confirmed aborted intervals through checkpoint retry (create=%s)',
  async (first) => {
    setActivePinia(createPinia());
    const store = usePlaytestStore(),
      db = gameSaves().database(inventorySchema);
    if (!first) await store.tick(1, true);
    failRecord('terraform-playtest-v1');
    const attempt = store.tick(2, true);
    store.tick(3, true);
    await expect(checkpoint(() => {})).rejects.toThrow();
    expect(await attempt).toBe(false);
    await checkpoint(() => {});
    await checkpoint(() => {});
    expect((await db.readJSON('terraform-playtest-v1')).foregroundSeconds).toBe(first ? 5 : 6);
  }
);
