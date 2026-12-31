import { validQuestId as validId } from '@/models/ControlBindings';
import { savedRecord, updateRecord } from '@/services/GameRecords';
import { useColonyStore } from './colonyStore';
import { activeOrder, questReward } from '@/models/QuestProgress';
import { defineStore } from 'pinia';
import { watch } from 'vue';
import { useNavigationStore } from './navigationStore';
import { useQuestStore, type QuestObjective } from './questStore';

export const GUIDANCE_STORAGE_KEY = 'terraform-guidance-v1';
export type GuidanceVisibility = 'quests' | 'waypoints' | 'entrances';

function restore() {
  const defaults = {
    trackedQuestId: null as string | null,
    questsVisible: true,
    waypointsVisible: true,
    entrancesVisible: true,
    submittedIds: [] as string[],
  };
  try {
    const value = savedRecord(GUIDANCE_STORAGE_KEY) ?? {};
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
    submitting: '',
    saving: 0,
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
    reloadSharedSnapshot() {
      if (!this.saving) Object.assign(this, restore());
    },
    async persist(
      field:
        | 'trackedQuestId'
        | 'questsVisible'
        | 'waypointsVisible'
        | 'entrancesVisible' = 'trackedQuestId'
    ) {
      const snapshot = {
        version: 1,
        trackedQuestId: this.trackedQuestId,
        questsVisible: this.questsVisible,
        waypointsVisible: this.waypointsVisible,
        entrancesVisible: this.entrancesVisible,
        submittedIds: this.submittedIds.slice(),
      };
      this.saving++;
      try {
        await updateRecord<typeof snapshot>(GUIDANCE_STORAGE_KEY, (saved) => ({
          ...snapshot,
          ...saved,
          [field]: snapshot[field],
          submittedIds: [...new Set([...(saved?.submittedIds ?? []), ...snapshot.submittedIds])],
        }));
        this.storageMessage = '';
        return true;
      } catch {
        this.storageMessage = 'Could not save guidance. Try again.';
        return false;
      } finally {
        this.saving--;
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
    async track(id: string | null) {
      if (id !== null && !useQuestStore().objectives.some((row) => row.id === id && !row.complete))
        return false;
      if (this.trackedQuestId === id) return true;
      this.trackedQuestId = id;
      if (await this.persist()) return true;
      if (this.trackedQuestId === id) this.trackedQuestId = restore().trackedQuestId;
      return false;
    },
    async setVisibility(kind: GuidanceVisibility, visible: boolean) {
      if (typeof visible !== 'boolean' || !['quests', 'waypoints', 'entrances'].includes(kind))
        return;
      const field = `${kind}Visible` as const;
      if (this[field] === visible) return;
      this[field] = visible;
      if (!(await this.persist(field)) && this[field] === visible) this[field] = restore()[field];
    },
    async submit(id: string): Promise<boolean> {
      const quests = useQuestStore();
      const row = quests.objectives.find((q) => q.id === id && q.complete);
      if (!row || this.submitting || this.submittedIds.includes(id)) return false;
      const colony = useColonyStore();
      const award = questReward(row);
      this.submitting = id;
      try {
        const credited = await colony.edit((d) => {
          if (Object.hasOwn(d.questAwards, id)) return false;
          d.xp += award;
          d.questAwards[id] = award;
        });
        if (!credited) {
          if (!colony.data.questAwards[id])
            this.storageMessage = 'Could not save XP. Free browser storage and try again.';
          return false;
        }
        await quests.remember();
        this.releaseTracking(id);
        this.submittedIds.push(id);
        await this.persist();
        return true;
      } finally {
        this.submitting = '';
      }
    },
  },
});
