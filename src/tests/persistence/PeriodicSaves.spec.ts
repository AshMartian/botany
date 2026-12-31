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
import { freshStorage } from './gameStorage';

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
