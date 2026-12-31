import { savedRecord, unchangedRecord, updateRecord } from '@/services/GameRecords';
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
type Periodic = {
  client: ReturnType<typeof gameSaves>;
  inFlight?: Promise<boolean>;
  feedback?: { id: string; text: string; done: Promise<boolean> };
  pending?: Sample;
  creating?: boolean;
  paused: number;
};
const samples = new WeakMap<object, Periodic>();

function periodicFor(state: object) {
  let periodic = samples.get(state);
  if (!periodic || periodic.client !== gameSaves()) {
    periodic = { client: gameSaves(), paused: 0 };
    samples.set(state, periodic);
  }
  return periodic;
}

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
  state: () => {
    const saved = savedRecord<PlaytestRecord>(KEY);
    // Keep the editable string off the authoritative cache object.
    return {
      record: saved ? { ...saved } : null,
      feedbackBase: saved?.feedback ?? '',
      conflict: null as string | null,
      priorDraft: null as { id: string; feedback: string } | null,
      starting: false,
      previousReason: '',
      storageMessage: '',
    };
  },
  actions: {
    reloadSharedSnapshot() {
      const saved = savedRecord<PlaytestRecord>(KEY);
      if (!saved && samples.get(this.$state)?.creating) return;
      this.acceptRecord(saved);
    },
    acceptRecord(saved?: PlaytestRecord) {
      const draft = this.record;
      const pending = draft && periodicFor(this.$state).feedback?.id === draft.id;
      // Room hydration can run before our local receipt. An edit back to
      // feedbackBase is still a draft until the outstanding writes settle.
      if (saved && pending && draft.id === saved.id) {
        this.record = { ...saved, feedback: draft.feedback };
        return;
      }
      const dirty =
        draft && (pending || this.conflict !== null || draft.feedback !== this.feedbackBase);
      if (saved && draft?.id === saved.id && dirty && draft.feedback !== saved.feedback) {
        this.record = { ...saved, feedback: draft.feedback };
        this.conflict = saved.feedback === this.feedbackBase ? null : saved.feedback;
        return;
      }
      if (draft?.id !== saved?.id) {
        if (draft && dirty) this.priorDraft = { id: draft.id, feedback: draft.feedback };
        const periodic = periodicFor(this.$state);
        periodic.pending = undefined;
        periodic.creating = false;
        this.previousReason = '';
      }
      this.feedbackBase = saved?.feedback ?? '';
      this.record = saved ? { ...saved } : null;
      this.conflict = null;
    },
    editFeedback(text: string) {
      if (!this.record) return;
      // A new edit after the competing text is displayed acknowledges that base.
      if (this.conflict !== null) this.feedbackBase = this.conflict;
      this.conflict = null;
      this.record.feedback = text;
    },
    async start() {
      if (this.starting) return false;
      this.starting = true;
      const client = gameSaves();
      const expected = this.record?.id;
      const candidate = measurement();
      try {
        const next = await updateRecord<PlaytestRecord>(KEY, (previous) =>
          previous?.id === expected ? candidate : unchangedRecord
        );
        if (client !== gameSaves()) return false;
        const current = savedRecord<PlaytestRecord>(KEY);
        this.acceptRecord(current);
        const ok = current?.id === candidate.id && next?.id === candidate.id;
        this.storageMessage = ok ? '' : 'The measurement changed. Review it before restarting.';
        return ok;
      } catch {
        if (client === gameSaves())
          this.storageMessage = 'Could not start a measurement. Try again.';
        return false;
      } finally {
        this.starting = false;
      }
    },
    async persistFeedback() {
      const { record } = this;
      if (!record || this.conflict !== null) return false;
      const { id, feedback } = record;
      const state = periodicFor(this.$state);
      const { client } = state;
      const previous = state.feedback?.id === id ? state.feedback : undefined;
      if (previous?.text === feedback) return previous.done;
      if (!previous && feedback === this.feedbackBase) return true;

      // Only this player's confirmed predecessor can advance the CAS base.
      // Keep deferred writes visible to flush even before they enter the client.
      const base = previous?.text ?? this.feedbackBase;
      const finish = client.trackAction();
      const save = async () => {
        if (previous && !(await previous.done)) return false;
        if (client !== gameSaves() || this.record?.id !== id) return false;
        try {
          const next = await updateRecord<PlaytestRecord>(KEY, (value) => {
            if (value?.id !== id || value.feedback !== base) return unchangedRecord;
            value.feedback = feedback;
            return value;
          });
          if (client !== gameSaves() || this.record?.id !== id) return false;
          // A replay can already have hydrated a newer peer record.
          const latest = savedRecord<PlaytestRecord>(KEY);
          this.acceptRecord(latest);
          if (latest?.id !== id) return false;
          if (next?.id !== id || next.feedback !== feedback || latest.feedback !== feedback) {
            this.conflict = latest.feedback;
            return false;
          }
          this.feedbackBase = feedback;
          this.conflict = null;
          this.storageMessage = '';
          return true;
        } catch {
          if (client === gameSaves() && this.record?.id === id)
            this.storageMessage = 'Could not save this measurement. Check storage and try again.';
          return false;
        }
      };
      const done = save().finally(() => {
        if (state.feedback?.done === done) state.feedback = undefined;
        finish();
      });
      state.feedback = { id, text: feedback, done };
      return done;
    },
    async persist(
      edit?: (record: PlaytestRecord) => void | PlaytestRecord,
      mode: 'edit' | 'create' = 'edit',
      onAbort?: () => void
    ) {
      if (!edit) return this.persistFeedback();
      const client = gameSaves();
      const record = this.record;
      if (!record) return false;
      const { id } = record;
      try {
        const next = await updateRecord<PlaytestRecord>(KEY, (previous) => {
          if (previous?.id !== id && (mode !== 'create' || previous)) return unchangedRecord;
          const value =
            previous ?? newPlaytest(id, record.started, record.controlMode, record.baseline);
          return edit(value) ?? value;
        });
        if (client !== gameSaves()) return false;
        // A replay may already have hydrated a newer peer record.
        const latest = savedRecord<PlaytestRecord>(KEY);
        if (this.record?.id === id) this.acceptRecord(latest);
        if (!next || next.id !== id || latest?.id !== id) return false;
        if (mode === 'create') this.storageMessage = '';
        return true;
      } catch (error) {
        if (client === gameSaves() && this.record?.id === id) {
          if (client.isConfirmedAbort(error)) onAbort?.();
          this.storageMessage = 'Could not save this measurement. Check storage and try again.';
        }
        return false;
      }
    },
    tick(seconds: number, active: boolean) {
      if (!active || !Number.isFinite(seconds) || seconds <= 0) {
        this.previousReason = '';
        return;
      }
      const periodic = periodicFor(this.$state);
      if (periodic.paused || this.starting) return;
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
      const sample = periodic.pending;
      const { seconds, reason, completed, previous } = sample;
      periodic.pending = undefined;
      if (!this.record) {
        this.record = measurement();
        periodic.creating = true;
      }
      const id = this.record.id;
      // Timer callbacks and explicit drains are the only schedulers. A slow
      // acknowledgement cannot recursively start another save.
      periodic.inFlight = this.persist(
        (record) => {
          samplePlaytest(record, seconds, true, completed, reason, previous);
        },
        periodic.creating ? 'create' : 'edit',
        () => {
          // The worker proved rollback. Restore elapsed once, keeping the
          // latest observation. An uncertain commit is never replayed.
          const later = periodic.pending;
          periodic.pending = later
            ? { ...later, seconds: later.seconds + seconds, previous }
            : sample;
        }
      )
        .then((ok) => {
          // A replacement retires the queued intervals of the previous ID.
          if (this.record?.id !== id) return true;
          if (ok) periodic.creating = false;
          return ok;
        })
        .finally(() => {
          periodic.inFlight = undefined;
        });
      return periodic.inFlight;
    },
    pauseSamples() {
      const periodic = periodicFor(this.$state);
      periodic.paused++;
      return () => {
        periodic.paused--;
      };
    },
    async drainSamples() {
      const periodic = samples.get(this.$state);
      if (!periodic || periodic.client !== gameSaves()) return;
      const resume = this.pauseSamples();
      try {
        if ((await periodic.inFlight) === false) throw Error('Measurement save failed.');
        if (periodic.client !== gameSaves()) throw Error('Save connection changed.');
        if (periodic !== samples.get(this.$state)) return;
        if ((await (periodic.inFlight ?? this.saveSample())) === false)
          throw Error('Measurement save failed.');
      } finally {
        resume();
      }
    },
    async note(kind: string, name: string) {
      if (this.starting || (!this.record && !(await this.start()))) return false;
      return this.persist((record) => recordObservation(record, kind, name));
    },
    async download() {
      const id = this.record?.id;
      if (!id || this.starting || this.conflict !== null) return;
      const state = periodicFor(this.$state);
      const { client } = state;
      if (state.feedback?.id === id || this.record?.feedback !== this.feedbackBase) {
        if (!(await this.persist())) return;
        // A later blur may have queued another save during the first receipt.
        while (state.feedback?.id === id) {
          if (!(await state.feedback.done)) return;
        }
        if (client !== gameSaves() || this.record?.id !== id) return;
      }
      let encoded: string | undefined;
      try {
        if (client.roomRevision !== undefined) await client.refreshRoom();
        if (client !== gameSaves() || this.record?.id !== id) return;
        encoded = await client.database(inventorySchema).transaction(async (tx) => {
          const current = await tx.readJSON<PlaytestRecord>(KEY, 'playtest');
          if (current?.id === id) return tx.objectStore('game-json').get<string>(KEY);
        });
      } catch {
        if (client === gameSaves() && this.record?.id === id)
          this.storageMessage = 'Could not export this measurement. Try again.';
      }
      if (!encoded || client !== gameSaves() || this.record?.id !== id || this.conflict !== null)
        return;
      const blob = new Blob([encoded], { type: 'application/json' }),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'terraform-playtest-' + id + '.json';
      a.click();
      // Release through the same URL implementation that created the blob.
      setTimeout(URL.revokeObjectURL.bind(URL), 1000, url);
    },
  },
});
