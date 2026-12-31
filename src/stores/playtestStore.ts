import { savedRecord, updateRecord } from '@/services/GameRecords';
import { gameSaves, inventorySchema } from '@/services/GameSaves';
import { defineStore } from 'pinia';
import { v4 as generateUUID } from 'uuid';
import {
  newPlaytest,
  samplePlaytest,
  recordObservation,
  type PlaytestRecord,
} from '@/models/machines/OnboardingMetrics';
import { useQuestStore } from './questStore';
import { useBuildingStore } from './buildingStore';
import { useColonyStore } from './colonyStore';
import { useAppStore } from './appStore';
const KEY = 'terraform-playtest-v1';
export const usePlaytestStore = defineStore('playtest', {
  state: () => ({
    record: savedRecord<PlaytestRecord>(KEY) ?? null,
    previousReason: '',
    storageMessage: '',
  }),
  actions: {
    start() {
      const baseline = useQuestStore()
        .objectives.filter((q) => q.complete)
        .map((q) => q.id);
      this.record = newPlaytest(
        generateUUID(),
        new Date().toISOString(),
        useAppStore().isMobile ? 'touch' : 'keyboard',
        baseline
      );
      this.previousReason = '';
      const { id, started, controlMode } = this.record;
      return this.persist(() => newPlaytest(id, started, controlMode, baseline), true);
    },
    async persist(edit?: (record: PlaytestRecord) => void | PlaytestRecord, replace = false) {
      const record = this.record;
      if (!record) return false;
      const { id, feedback } = record;
      try {
        const next = await updateRecord<PlaytestRecord>(KEY, (previous) => {
          if (!replace && previous?.id !== id) return previous;
          const value =
            previous ?? newPlaytest(id, record.started, record.controlMode, record.baseline);
          if (edit) return edit(value) ?? value;
          value.feedback = feedback;
          return value;
        });
        if (this.record?.id !== id) return false;
        if (!next || next.id !== id) {
          this.storageMessage = 'Another measurement is active. Start a new one to continue.';
          return false;
        }
        // Preserve unsent text being typed while a sample was committing.
        this.record = { ...next, feedback: this.record.feedback };
        this.storageMessage = '';
        return true;
      } catch {
        if (this.record?.id === id)
          this.storageMessage = 'Could not save this measurement. Check storage and try again.';
        return false;
      }
    },
    tick(seconds: number, active: boolean) {
      if (!this.record) this.start();
      const b = useBuildingStore(),
        c = useColonyStore();
      const reason =
        b.placementError ||
        (b.isPlacing && !b.canPlace
          ? 'Placement range, clearance or materials'
          : c.data.shortage.active
            ? 'Essential shortage: ' + c.data.shortageReasons.join(', ')
            : '');
      const completed = useQuestStore()
        .objectives.filter((q) => q.complete)
        .map((q) => q.id);
      const previous = this.previousReason;
      this.previousReason = active ? reason : '';
      return this.persist((record) =>
        samplePlaytest(record, seconds, active, completed, reason, previous)
      );
    },
    note(kind: string, name: string) {
      if (!this.record) this.start();
      return this.persist((record) => recordObservation(record, kind, name));
    },
    async download() {
      if (!this.record) await this.start();
      const id = this.record?.id;
      if (!id || !(await this.persist())) return;
      let encoded: string | undefined;
      try {
        encoded = await gameSaves()
          .database(inventorySchema)
          .transaction(async (tx) => {
            const current = await tx.readJSON<PlaytestRecord>(KEY, 'playtest');
            if (current?.id === id) return tx.objectStore('game-json').get<string>(KEY);
          });
      } catch {
        this.storageMessage = 'Could not export this measurement. Try again.';
      }
      if (!encoded || this.record?.id !== id) return;
      const blob = new Blob([encoded], { type: 'application/json' }),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'terraform-playtest-' + this.record!.id + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  },
});
