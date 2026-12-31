import { gameSaves } from '@/services/GameSaves';
import { hydrateRecords, savedRecord } from '@/services/GameRecords';
import { seedColony, failRecord, freshStorage } from '../persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { nextTick } from 'vue';
import { useNavigationStore } from '@/stores/navigationStore';
import { beforeEach, it, expect, vi } from 'vitest';
import { levelCost, levelStart, levelProgress, legacyLevelCredit } from '@/models/ColonyLevels';
import { useColonyStore } from '@/stores/colonyStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { useQuestStore } from '@/stores/questStore';
import { journalOrder, activeIds, questReward } from '@/models/QuestProgress';

freshStorage();

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
it('scales costs from the base and handles large saves without looping per level', () => {
  expect([1, 2, 3, 4, 5, 6].map(levelCost)).toEqual([10, 12, 14, 17, 21, 25]);
  for (const level of [1, 2, 5, 8, 26, 27, 100000]) {
    const cost = levelCost(level);
    expect(levelProgress(levelStart(level) + cost - 1)).toEqual({
      level,
      current: cost - 1,
      required: cost,
    });
    expect(levelProgress(levelStart(level) + cost).level).toBe(level + 1);
  }
  expect(levelCost(99)).toBe(1000);
  expect(levelProgress(9876 + legacyLevelCredit(9876))).toEqual({
    level: 988,
    current: 600,
    required: 1000,
  });
});
it('preserves legacy levels, spent points and progress through spending and reload', async () => {
  localStorage.setItem('terraform-colony-v1', JSON.stringify({ xp: 73, upgrades: ['mining'] }));
  await hydrateRecords();
  const colony = useColonyStore();
  expect(colony.progress).toEqual({ level: 8, current: 28, required: 36 });
  expect(colony.data.xp).toBe(73);
  await colony.upgrade('prospecting');
  expect(colony.data.xp).toBe(68);
  await colony.earn(8);
  setActivePinia(createPinia());
  expect(useColonyStore().progress).toEqual({ level: 9, current: 0, required: 43 });
  expect(useColonyStore().data.xp).toBe(76);
});
it('turns in once even if the preferences are lost and never credits a failed write', async () => {
  const c = useColonyStore(),
    q = useQuestStore(),
    g = useGuidanceStore();
  expect(await g.submit('splice')).toBe(false);
  q.completed = ['gather'];
  failRecord();
  expect(await g.submit('gather')).toBe(false);
  expect(c.data.xp).toBe(0);
  expect(await g.submit('gather')).toBe(true);
  expect(await g.submit('gather')).toBe(false);
  expect(c.data.xp).toBe(2);
  await gameSaves()
    .database((await import('@/services/GameSaves')).inventorySchema)
    .deleteJSON('terraform-guidance-v1');
  await hydrateRecords();
  setActivePinia(createPinia());
  useQuestStore().completed = ['gather'];
  expect(await useGuidanceStore().submit('gather')).toBe(false);
  expect(useColonyStore().data.xp).toBe(2);
});
it('lists open objectives by activation, then recent completions, then future goals', async () => {
  const q = useQuestStore();
  q.completed = ['starter-shovel', 'replicator', 'water'];
  await q.remember();
  const active = activeIds(q.objectives, q.next);
  expect(active).toContain('gather');
  expect(active).not.toContain('splice');
  const order = journalOrder(q.objectives, active.slice().reverse(), q.completed).map(
    (row) => row.id
  );
  expect(order.slice(0, active.length)).toEqual(active.slice().reverse());
  expect(order.indexOf('water')).toBeLessThan(order.indexOf('replicator'));
  expect(order.indexOf('replicator')).toBeLessThan(order.indexOf('splice'));
  const splice = q.objectives.find((row) => row.id === 'splice');
  if (!splice) throw new Error('Missing splice milestone');
  expect(questReward(splice)).toBe(20);
  setActivePinia(createPinia());
  expect(useQuestStore().activated).toEqual(active);
});

it('untracks a completed quest and its own pin before turn-in without paying XP', async () => {
  const g = useGuidanceStore(),
    q = useQuestStore(),
    nav = useNavigationStore();
  const stop = g.watchCompletedTracking();
  try {
    expect(await g.track('gather')).toBe(true);
    await nav.setWaypoint({ x: 2, z: 4 }, 'Quest', 'gather');
    q.completed.push('gather');
    await nextTick();
    await gameSaves().flush();
    expect(g.trackedQuestId).toBeNull();
    expect(g.trackedObjective?.id).toBe('replicator');
    expect(await g.track('gather')).toBe(false);
    expect(nav.waypoint).toBeNull();
    expect(g.submittedIds).toEqual([]);
    expect(useColonyStore().data.xp).toBe(0);
    expect(savedRecord('terraform-guidance-v1').trackedQuestId).toBeNull();
  } finally {
    stop();
  }
});

it('clears stale tracking after reload even when storage fails and preserves other pins', async () => {
  localStorage.setItem('terraform-guidance-v1', JSON.stringify({ trackedQuestId: 'gather' }));
  localStorage.setItem('terraform-objectives-v1', JSON.stringify(['gather']));
  await hydrateRecords();
  const nav = useNavigationStore(),
    g = useGuidanceStore();
  await nav.setWaypoint({ x: 5, z: 9 }, 'Other goal', 'power');
  const write = failRecord('terraform-guidance-v1');
  try {
    const stop = g.watchCompletedTracking();
    stop();
    expect(g.trackedQuestId).toBeNull();
    await vi.waitFor(() => expect(g.storageMessage).toContain('Could not save'));
    expect(nav.waypointQuestId).toBe('power');
  } finally {
    write.mockRestore();
  }
});

it('reopens at the oldest active goal or the tracked goal, while explicit links still win', async () => {
  const q = useQuestStore(),
    g = useGuidanceStore();
  q.completed = ['replicator'];
  expect(activeIds(q.objectives, q.next)).not.toContain('recycling');
  q.completed.push('storage');
  expect(activeIds(q.objectives, q.next)).toContain('recycling');
  q.activated = ['recycling', 'gather'];
  g.openJournal('splice');
  g.closeJournal();
  g.openJournal();
  expect(g.selectedQuestId).toBe('recycling');
  await g.track('power');
  g.openJournal('replicator');
  expect(g.selectedQuestId).toBe('replicator');
  g.closeJournal();
  g.openJournal();
  expect(g.selectedQuestId).toBe('power');
});

it('keeps a previously claimed optional reward and pays a new difficult milestone only once', async () => {
  const c = useColonyStore();
  c.data.xp = 5;
  c.data.questAwards['paid-trade'] = 5;
  await seedColony();
  setActivePinia(createPinia());
  const q = useQuestStore(),
    g = useGuidanceStore(),
    restored = useColonyStore();
  q.completed = ['paid-trade', 'borer-kit'];
  expect(await g.submit('paid-trade')).toBe(false);
  expect(restored.data.xp).toBe(5);
  expect(await g.submit('borer-kit')).toBe(true);
  expect(restored.data.xp).toBe(25);
  expect(await g.submit('borer-kit')).toBe(false);
  setActivePinia(createPinia());
  expect(useColonyStore().data.xp).toBe(25);
  expect(useColonyStore().data.questAwards).toMatchObject({ 'paid-trade': 5, 'borer-kit': 20 });
});

it('atomically saves refundable-work receipts with XP and never credits a failed write', async () => {
  const c = useColonyStore();
  const write = failRecord();
  expect(await c.creditActivity('factory:a:starter-line', 5, ['factory:a:bay:0'])).toBe(false);
  expect(c.data.xp).toBe(0);
  expect(c.data.activityAwards).toEqual({});
  write.mockRestore();
  expect(await c.creditActivity('factory:a:starter-line', 5, ['factory:a:bay:0'])).toBe(true);
  expect(c.data.xp).toBe(5);
  setActivePinia(createPinia());
  const restored = useColonyStore();
  expect(await restored.creditActivity('factory:a:starter-line', 5)).toBe(false);
  expect(await restored.creditActivity('factory:a:bay:0', 3)).toBe(false);
  expect(restored.data.xp).toBe(5);
});
