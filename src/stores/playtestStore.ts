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
type Sample = { seconds: number; reason: string; previous: string; completed: string[] };
type Periodic = { inFlight?: Promise<boolean>; pending?: Sample };
const samples = new WeakMap<object, Periodic>();

function measurement() {
  const baseline = useQuestStore()
    .objectives.filter((q) => q.complete)
    .map((q) => q.id);
  return newPlaytest(
    generateUUID(),
    new Date().toISOString(),
    useAppStore().isMobile ? 'touch' : 'keyboard',
    baseline
  );
}
export const usePlaytestStore = defineStore('playtest', {
  state: () => ({
    record: savedRecord<PlaytestRecord>(KEY) ?? null,
    previousReason: '',
    storageMessage: '',
  }),
  actions: {
    start() {
      const periodic = samples.get(this.$state);
      if (periodic) periodic.pending = undefined;
      this.record = measurement();
      this.previousReason = '';
      const { id, started, controlMode, baseline } = this.record;
      return this.persist(() => newPlaytest(id, started, controlMode, baseline), 'replace');
    },
    async persist(
      edit?: (record: PlaytestRecord) => void | PlaytestRecord,
      mode: 'edit' | 'create' | 'replace' = 'edit'
    ) {
      const client = gameSaves();
      const record = this.record;
      if (!record) return false;
      const { id, feedback } = record;
      try {
        const next = await updateRecord<PlaytestRecord>(KEY, (previous) => {
          if (mode !== 'replace' && previous?.id !== id && (mode !== 'create' || previous))
            return previous;
          const value =
            previous ?? newPlaytest(id, record.started, record.controlMode, record.baseline);
          if (edit) return edit(value) ?? value;
          value.feedback = feedback;
          return value;
        });
        if (client !== gameSaves() || this.record?.id !== id) return false;
        if (!next || next.id !== id) {
          this.storageMessage = 'Another measurement is active. Start a new one to continue.';
          return false;
        }
        // Preserve unsent text being typed while a sample was committing.
        this.record = { ...next, feedback: this.record.feedback };
        this.storageMessage = '';
        return true;
      } catch {
        if (client === gameSaves() && this.record?.id === id)
          this.storageMessage = 'Could not save this measurement. Check storage and try again.';
        return false;
      }
    },
    tick(seconds: number, active: boolean) {
      if (!active || !Number.isFinite(seconds) || seconds <= 0) {
        this.previousReason = '';
        return;
      }
      const periodic = samples.get(this.$state) ?? {};
      samples.set(this.$state, periodic);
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
      // Cap each timer interval, not the sum of delayed foreground samples.
      // Retain only the latest observation while the worker is busy.
      periodic.pending = {
        seconds: (periodic.pending?.seconds ?? 0) + Math.min(5, seconds),
        reason,
        completed,
        previous: periodic.pending?.previous ?? this.previousReason,
      };
      this.previousReason = reason;
      if (!periodic.inFlight) return this.saveSample();
    },
    saveSample() {
      const periodic = samples.get(this.$state);
      if (!periodic || periodic.inFlight || !periodic.pending) return;
      const { seconds, reason, completed, previous } = periodic.pending;
      periodic.pending = undefined;
      const first = !this.record;
      if (first) this.record = measurement();
      // Timer callbacks and explicit drains are the only schedulers. A slow
      // acknowledgement cannot recursively start another save.
      periodic.inFlight = this.persist(
        (record) => {
          samplePlaytest(record, seconds, true, completed, reason, previous);
        },
        first ? 'create' : 'edit'
      ).finally(() => {
        periodic.inFlight = undefined;
      });
      return periodic.inFlight;
    },
    async drainSamples() {
      const client = gameSaves();
      const periodic = samples.get(this.$state);
      if (!periodic) return;
      await periodic.inFlight;
      if (client !== gameSaves()) throw Error('Save connection changed.');
      await (periodic.inFlight ?? this.saveSample());
    },
    note(kind: string, name: string) {
      if (!this.record) this.start();
      return this.persist((record) => recordObservation(record, kind, name));
    },
    async download() {
      await this.drainSamples();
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
