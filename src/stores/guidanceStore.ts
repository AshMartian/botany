import { defineStore } from 'pinia';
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
    journalView: 'detail' as 'detail' | 'list',
    selectedQuestId: null as string | null,
    storageMessage: '',
  }),
  getters: {
    trackedObjective(): QuestObjective | undefined {
      const quests = useQuestStore();
      return quests.objectives.find((row) => row.id === this.trackedQuestId) ?? quests.next;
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
      const rows = useQuestStore().objectives;
      const selected =
        rows.find((row) => row.id === id) ??
        rows.find((row) => row.id === this.selectedQuestId) ??
        this.trackedObjective ??
        rows[0];
      this.selectedQuestId = selected?.id ?? null;
      this.journalView = view;
      this.journalOpen = true;
    },
    closeJournal() {
      this.journalOpen = false;
    },
    track(id: string | null): boolean {
      if (id !== null && !useQuestStore().objectives.some((row) => row.id === id)) return false;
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
      if (
        this.submittedIds.includes(id) ||
        !quests.objectives.some((row) => row.id === id && row.complete)
      )
        return false;
      quests.remember();
      this.submittedIds.push(id);
      this.persist();
      return true;
    },
  },
});
