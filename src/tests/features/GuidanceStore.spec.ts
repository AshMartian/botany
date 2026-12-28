import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { reactive } from 'vue';
import { useGuidanceStore } from '@/stores/guidanceStore';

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
  it('persists the three independent visibility choices and manual tracking without changing mission/navigation saves', () => {
    const before = snapshotOtherKeys(), g = useGuidanceStore();
    expect(g.track('power')).toBe(true);
    g.setVisibility('quests', false); g.setVisibility('waypoints', false); g.setVisibility('entrances', true); g.persist();
    const restored = restart();
    expect([restored.questsVisible, restored.waypointsVisible, restored.entrancesVisible]).toEqual([false, false, true]);
    expect(restored.trackedQuestId).toBe('power'); expect(restored.trackedObjective?.id).toBe('power');
    expect(snapshotOtherKeys()).toEqual(before); expect(questFixture.remember).not.toHaveBeenCalled();
  });
  it('recovers malformed preference JSON and ignores wrong value types without overwriting unrelated keys', () => {
    const before = snapshotOtherKeys(); localStorage.setItem(KEY, '{broken');
    let g = restart(); expect([g.questsVisible, g.waypointsVisible, g.entrancesVisible]).toEqual([true, true, true]);
    localStorage.setItem(KEY, JSON.stringify({ version: 1, questsVisible: 'false', waypointsVisible: false, entrancesVisible: 0, submittedIds: 'processing' }));
    g = restart(); expect(g.questsVisible).toBe(true); expect(g.waypointsVisible).toBe(false); expect(g.entrancesVisible).toBe(true); expect(g.submittedIds).toEqual([]);
    expect(snapshotOtherKeys()).toEqual(before);
  });
  it('keeps in-memory preferences usable when browser persistence rejects writes', () => {
    const g = useGuidanceStore(), write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Storage full', 'QuotaExceededError'); });
    try { expect(() => g.setVisibility('quests', false)).not.toThrow(); expect(g.questsVisible).toBe(false); }
    finally { write.mockRestore(); }
  });
});

describe('quest selection, tracking and submission eligibility', () => {
  it('keeps list/details entry presentation transient and independent of tracking or mission saves', () => {
    const g = useGuidanceStore(), before = snapshotOtherKeys();
    g.openJournal('power', 'list'); expect(g.journalView).toBe('list');
    g.closeJournal(); g.openJournal('gather'); expect(g.journalView).toBe('detail');
    expect(g.selectedQuestId).toBe('gather'); expect(g.trackedQuestId).toBeNull();
    g.persist(); expect(JSON.parse(localStorage.getItem(KEY) || '{}').journalView).toBeUndefined();
    expect(snapshotOtherKeys()).toEqual(before);
  });
  it('opens/selects and closes the journal without completing, tracking or paying for the selected objective', () => {
    const before = snapshotOtherKeys(), g = useGuidanceStore();
    g.openJournal('power'); expect(g.journalOpen).toBe(true); expect(g.selectedQuestId).toBe('power'); expect(g.selectedObjective?.id).toBe('power');
    expect(g.trackedObjective?.id).toBe('gather'); expect(g.submittedIds).toEqual([]); expect(questFixture.current!.objectives[1].complete).toBe(false);
    g.closeJournal(); expect(g.journalOpen).toBe(false); expect(snapshotOtherKeys()).toEqual(before); expect(questFixture.remember).not.toHaveBeenCalled();
  });
  it('tracks only an existing objective; clearing manual tracking resumes the live recommendation', () => {
    const g = useGuidanceStore(); expect(g.track('power')).toBe(true); expect(g.trackedObjective?.id).toBe('power');
    expect(g.track('unknown-objective')).toBe(false); expect(g.trackedQuestId).toBe('power');
    expect(g.track(null)).toBe(true); expect(g.trackedObjective?.id).toBe('gather');
    questFixture.current!.next = questFixture.current!.objectives[2]; expect(g.trackedObjective?.id).toBe('processing');
    expect(questFixture.remember).not.toHaveBeenCalled();
  });
  it('falls back to the live recommendation if a tracked dynamic objective disappears', () => {
    const g = useGuidanceStore(); expect(g.track('power')).toBe(true);
    questFixture.current!.objectives.splice(1, 1); expect(g.trackedObjective?.id).toBe('gather');
  });
  it('rejects unknown and incomplete submissions even when they are selected or tracked', () => {
    const before = snapshotOtherKeys(), g = useGuidanceStore(); g.openJournal('power'); g.track('power');
    expect(g.submit('unknown-objective')).toBe(false); expect(g.submit('power')).toBe(false); expect(g.submittedIds).toEqual([]);
    expect(questFixture.remember).not.toHaveBeenCalled(); expect(snapshotOtherKeys()).toEqual(before);
  });
  it('requires live eligibility, records one acknowledgment, and preserves it across reload without duplicate effects', () => {
    const g = useGuidanceStore(); expect(g.submit('power')).toBe(false);
    questFixture.current!.objectives[1].complete = true;
    expect(g.submit('power')).toBe(true); expect(g.submittedIds.filter((id) => id === 'power')).toHaveLength(1); expect(questFixture.remember).toHaveBeenCalledTimes(1);
    expect(g.submit('power')).toBe(false); expect(questFixture.remember).toHaveBeenCalledTimes(1);
    const restored = restart(); expect(restored.submittedIds.filter((id) => id === 'power')).toHaveLength(1); expect(restored.submit('power')).toBe(false); expect(questFixture.remember).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('mission-resource-sentinel')!)).toEqual({ xp: 17, iron: 2, paidInputs: 3 });
  });
});
