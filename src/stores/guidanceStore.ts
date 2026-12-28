import { useColonyStore } from './colonyStore';
import { activeOrder, questReward } from '@/models/QuestProgress';
import { defineStore } from 'pinia';
import { watch } from 'vue';
import { useNavigationStore } from './navigationStore';
import { useQuestStore, type QuestObjective } from './questStore';

export const GUIDANCE_STORAGE_KEY = 'terraform-guidance-v1';
export type GuidanceVisibility = 'quests' | 'waypoints' | 'entrances';
const validId = (id: unknown): id is string =>
  typeof id === 'string' && id.length > 0 && id.length <= 240;

function restore() {
  const defaults = {
    trackedQuestId: null as string | null,
    questsVisible: true,
    waypointsVisible: true,
    entrancesVisible: true,
    submittedIds: [] as string[],
  };
  try {
    const value = JSON.parse(localStorage.getItem(GUIDANCE_STORAGE_KEY) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
    if (value.version !== undefined && value.version !== 1) return defaults;
    return {
      trackedQuestId: validId(value.trackedQuestId) ? value.trackedQuestId : null,
      questsVisible: typeof value.questsVisible === 'boolean' ? value.questsVisible : true,
      waypointsVisible: typeof value.waypointsVisible === 'boolean' ? value.waypointsVisible : true,
      entrancesVisible: typeof value.entrancesVisible === 'boolean' ? value.entrancesVisible : true,
      submittedIds: Array.isArray(value.submittedIds)
        ? [...new Set<string>(value.submittedIds.filter(validId))].slice(0, 256)
        : [],
    };
  } catch {
    return defaults;
  }
}

/** Presentation choices only. Existing colony/production stores own progression and resources. */
export const useGuidanceStore = defineStore('guidance', {
  state: () => ({
    ...restore(),
    journalOpen: false,
    journalRequest: 0,
    journalPage: 'quests' as 'quests' | 'progress',
    journalView: 'detail' as 'detail' | 'list',
    selectedQuestId: null as string | null,
    storageMessage: '',
  }),
  getters: {
    trackedObjective(): QuestObjective | undefined {
      const quests = useQuestStore();
      return (
        quests.objectives.find((row) => row.id === this.trackedQuestId && !row.complete) ??
        quests.next
      );
    },
    selectedObjective(): QuestObjective | undefined {
      return (
        useQuestStore().objectives.find((row) => row.id === this.selectedQuestId) ??
        this.trackedObjective
      );
    },
  },
  actions: {
    persist() {
      try {
        localStorage.setItem(
          GUIDANCE_STORAGE_KEY,
          JSON.stringify({
            version: 1,
            trackedQuestId: this.trackedQuestId,
            questsVisible: this.questsVisible,
            waypointsVisible: this.waypointsVisible,
            entrancesVisible: this.entrancesVisible,
            submittedIds: this.submittedIds,
          })
        );
        this.storageMessage = '';
      } catch {
        this.storageMessage =
          'Guidance changes are available for this session; browser storage could not save them.';
      }
    },
    openJournal(id?: string, view: 'detail' | 'list' = 'detail') {
      const quests = useQuestStore(),
        rows = quests.objectives;
      const [oldest] = activeOrder(rows, quests.next, quests.activated);
      const selected =
        rows.find((row) => row.id === id) ??
        rows.find((row) => row.id === this.trackedQuestId && !row.complete) ??
        rows.find((row) => row.id === oldest) ??
        rows.find((row) => row.id === quests.completed?.at(-1)) ??
        rows[0];
      this.selectedQuestId = selected?.id ?? null;
      this.journalPage = 'quests';
      this.journalView = view;
      // A direct link can replace an already-open, filtered journal.
      this.journalRequest++;
      this.journalOpen = true;
    },
    openProgress() {
      this.openJournal();
      this.journalPage = 'progress';
    },
    closeJournal() {
      this.journalOpen = false;
    },
    // Mount once alongside the game-wide event feed. Completion happens before
    // turn-in, including while drone mode has unmounted the walking HUD.
    watchCompletedTracking() {
      const quests = useQuestStore(),
        colony = useColonyStore();
      return watch(
        () => {
          const id = this.trackedQuestId;
          if (!id) return null;
          const done =
            this.submittedIds.includes(id) ||
            Object.hasOwn(colony.data.questAwards, id) ||
            quests.completed.includes(id) ||
            quests.objectives.some((row) => row.id === id && row.complete);
          return done ? id : null;
        },
        (id) => {
          if (!id) return;
          this.releaseTracking(id);
          this.persist();
        },
        { immediate: true }
      );
    },
    releaseTracking(id: string) {
      if (this.trackedQuestId !== id) return;
      this.trackedQuestId = null;
      const navigation = useNavigationStore();
      if (navigation.waypointQuestId === id) navigation.setWaypoint(null);
    },
    track(id: string | null): boolean {
      if (id !== null && !useQuestStore().objectives.some((row) => row.id === id && !row.complete))
        return false;
      this.trackedQuestId = id;
      this.persist();
      return true;
    },
    setVisibility(kind: GuidanceVisibility, visible: boolean) {
      if (typeof visible !== 'boolean') return;
      if (kind === 'quests') this.questsVisible = visible;
      else if (kind === 'waypoints') this.waypointsVisible = visible;
      else if (kind === 'entrances') this.entrancesVisible = visible;
      else return;
      this.persist();
    },
    submit(id: string): boolean {
      const quests = useQuestStore();
      const row = quests.objectives.find((q) => q.id === id && q.complete);
      if (!row || this.submittedIds.includes(id)) return false;
      const colony = useColonyStore();
      const award = questReward(row);
      // Save the receipt and XP together, even if preferences cannot be written.
      if (colony.data.questAwards[id]) return false;
      if (
        !colony.savePatch({
          xp: colony.data.xp + award,
          questAwards: { ...colony.data.questAwards, [id]: award },
        })
      ) {
        this.storageMessage = 'Could not save XP. Free browser storage and try again.';
        return false;
      }
      quests.remember();
      this.releaseTracking(id);
      this.submittedIds.push(id);
      this.persist();
      return true;
    },
  },
});
