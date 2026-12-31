import { hydrateRecords, savedRecord } from '@/services/GameRecords';
import { failRecord, freshStorage } from '../persistence/gameStorage';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import { useGuidanceStore } from '@/stores/guidanceStore';

freshStorage();

interface Objective { id: string; title: string; detail: string; complete: boolean; optional?: boolean }
const questFixture = vi.hoisted(() => ({ current: null as null | { objectives: Objective[]; next: Objective | undefined; remember: () => void }, remember: vi.fn() }));
vi.mock('@/stores/questStore', () => ({ useQuestStore: () => questFixture.current }));
const KEY = 'terraform-guidance-v1';
const LEGACY = 'terraform-objectives-v1';
const NAVIGATION = 'terraform-navigation-v1';
function snapshotOtherKeys() {
  return Object.fromEntries(Object.keys(localStorage).filter((k) => k !== KEY).sort().map((k) => [k, localStorage.getItem(k)]));
}
function restart() { setActivePinia(createPinia()); return useGuidanceStore(); }

beforeEach(() => {
  localStorage.clear(); vi.clearAllMocks(); setActivePinia(createPinia());
  const rows: Objective[] = [
    { id: 'gather', title: 'Gather feedstock', detail: 'Collect three regolith', complete: false },
    { id: 'power', title: 'Fund power', detail: 'Provide actual generation', complete: false },
    { id: 'processing', title: 'Run a batch', detail: 'Observe actual output', complete: true, optional: true },
  ];
  questFixture.current = reactive({ objectives: rows, next: rows[0], remember: questFixture.remember });
  localStorage.setItem(LEGACY, JSON.stringify(['older-lesson']));
  localStorage.setItem(NAVIGATION, JSON.stringify({ waypoint: { x: 100, z: 200 }, planningWaterLevel: 256 }));
  localStorage.setItem('mission-resource-sentinel', JSON.stringify({ xp: 17, iron: 2, paidInputs: 3 }));
});

describe('guidance presentation preferences', () => {
  it('starts visible and follows the live recommendation without opening a blocking journal', () => {
    const g = useGuidanceStore();
    expect(g.journalOpen).toBe(false);
    expect([g.questsVisible, g.waypointsVisible, g.entrancesVisible]).toEqual([true, true, true]);
    expect(g.trackedObjective?.id).toBe('gather');
  });
  it('persists the three independent visibility choices and manual tracking without changing mission/navigation saves', async () => {
    const before = snapshotOtherKeys(), g = useGuidanceStore();
    expect(await g.track('power')).toBe(true);
    await g.setVisibility('quests', false); await g.setVisibility('waypoints', false); await g.setVisibility('entrances', true); await g.persist();
    const restored = restart();
    expect([restored.questsVisible, restored.waypointsVisible, restored.entrancesVisible]).toEqual([false, false, true]);
    expect(restored.trackedQuestId).toBe('power'); expect(restored.trackedObjective?.id).toBe('power');
    expect(snapshotOtherKeys()).toEqual(before); expect(questFixture.remember).not.toHaveBeenCalled();
  });
  it('rejects malformed preference JSON and wrong value types without overwriting unrelated keys', async () => {
    const before = snapshotOtherKeys();
    localStorage.setItem(KEY, '{broken');
    await expect(hydrateRecords()).rejects.toThrow();
    localStorage.setItem(KEY, JSON.stringify({ version: 1, questsVisible:'false' }));
    await expect(hydrateRecords()).rejects.toThrow();
    expect(snapshotOtherKeys()).toEqual(before);
  });
  it('restores the confirmed value when persistence rejects a preference', async () => {
    const g=useGuidanceStore();
    failRecord(KEY);
    await g.setVisibility('quests',false);
    expect(g.questsVisible).toBe(true);
    expect(g.storageMessage).toMatch(/try again/i);
  });
});

describe('quest selection, tracking and submission eligibility', () => {
  it('keeps list/details entry presentation transient and independent of tracking or mission saves', async () => {
    const g = useGuidanceStore(), before = snapshotOtherKeys();
    g.openJournal('power', 'list'); expect(g.journalView).toBe('list');
    g.closeJournal(); g.openJournal('gather'); expect(g.journalView).toBe('detail');
    expect(g.selectedQuestId).toBe('gather'); expect(g.trackedQuestId).toBeNull();
    await g.persist(); expect(savedRecord(KEY).journalView).toBeUndefined();
    expect(snapshotOtherKeys()).toEqual(before);
  });
  it('opens/selects and closes the journal without completing, tracking or paying for the selected objective', () => {
    const before = snapshotOtherKeys(), g = useGuidanceStore();
    g.openJournal('power'); expect(g.journalOpen).toBe(true); expect(g.selectedQuestId).toBe('power'); expect(g.selectedObjective?.id).toBe('power');
    expect(g.trackedObjective?.id).toBe('gather'); expect(g.submittedIds).toEqual([]); expect(questFixture.current!.objectives[1].complete).toBe(false);
    g.closeJournal(); expect(g.journalOpen).toBe(false); expect(snapshotOtherKeys()).toEqual(before); expect(questFixture.remember).not.toHaveBeenCalled();
  });
  it('tracks only an existing objective; clearing manual tracking resumes the live recommendation', async () => {
    const g = useGuidanceStore(); expect(await g.track('power')).toBe(true); expect(g.trackedObjective?.id).toBe('power');
    expect(await g.track('unknown-objective')).toBe(false); expect(g.trackedQuestId).toBe('power');
    expect(await g.track(null)).toBe(true); expect(g.trackedObjective?.id).toBe('gather');
    questFixture.current!.next = questFixture.current!.objectives[2]; expect(g.trackedObjective?.id).toBe('processing');
    expect(questFixture.remember).not.toHaveBeenCalled();
  });
  it('falls back to the live recommendation if a tracked dynamic objective disappears', async () => {
    const g = useGuidanceStore(); expect(await g.track('power')).toBe(true);
    questFixture.current!.objectives.splice(1, 1); expect(g.trackedObjective?.id).toBe('gather');
  });
  it('rejects unknown and incomplete submissions even when they are selected or tracked', async () => {
    const before = snapshotOtherKeys(), g = useGuidanceStore(); g.openJournal('power'); await g.track('power');
    expect(await g.submit('unknown-objective')).toBe(false); expect(await g.submit('power')).toBe(false); expect(g.submittedIds).toEqual([]);
    expect(questFixture.remember).not.toHaveBeenCalled(); expect(snapshotOtherKeys()).toEqual(before);
  });
  it('requires live eligibility, records one acknowledgment, and preserves it across reload without duplicate effects', async () => {
    const g = useGuidanceStore(); expect(await g.submit('power')).toBe(false);
    questFixture.current!.objectives[1].complete = true;
    expect(await g.submit('power')).toBe(true); expect(g.submittedIds.filter((id) => id === 'power')).toHaveLength(1); expect(questFixture.remember).toHaveBeenCalledTimes(1);
    expect(await g.submit('power')).toBe(false); expect(questFixture.remember).toHaveBeenCalledTimes(1);
    const restored = restart(); expect(restored.submittedIds.filter((id) => id === 'power')).toHaveLength(1); expect(await restored.submit('power')).toBe(false); expect(questFixture.remember).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('mission-resource-sentinel')!)).toEqual({ xp: 17, iron: 2, paidInputs: 3 });
  });
});
