import { defineStore } from 'pinia';
import performanceService from '@/services/PerformanceService';
import { v4 as generateUUID } from 'uuid';
import {
  newPlaytest,
  restorePlaytest,
  samplePlaytest,
  recordObservation,
  type PlaytestRecord,
} from '@/models/machines/OnboardingMetrics';
import { useQuestStore } from './questStore';
import { useBuildingStore } from './buildingStore';
import { useColonyStore } from './colonyStore';
import { useAppStore } from './appStore';
const KEY = 'terraform-playtest-v1';
function read(): PlaytestRecord | null {
  try {
    return restorePlaytest(JSON.parse(localStorage.getItem(KEY) ?? 'null'));
  } catch {
    return null;
  }
}
export const usePlaytestStore = defineStore('playtest', {
  state: () => ({ record: read(), previousReason: '', storageMessage: '' }),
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
      this.persist();
    },
    persist() {
      try {
        performanceService.measure('save.playtest', () =>
          localStorage.setItem(KEY, JSON.stringify(this.record))
        );
        this.storageMessage = '';
      } catch {
        this.storageMessage =
          'Local playtest storage unavailable; the current record can still be exported.';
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
      samplePlaytest(
        this.record!,
        seconds,
        active,
        useQuestStore()
          .objectives.filter((q) => q.complete)
          .map((q) => q.id),
        reason,
        this.previousReason
      );
      this.previousReason = active ? reason : '';
      this.persist();
    },
    note(kind: string, name: string) {
      if (!this.record) this.start();
      recordObservation(this.record!, kind, name);
      this.persist();
    },
    download() {
      if (!this.record) this.start();
      this.persist();
      const blob = new Blob([JSON.stringify(this.record, null, 2)], { type: 'application/json' }),
        url = URL.createObjectURL(blob),
        a = document.createElement('a');
      a.href = url;
      a.download = 'terraform-playtest-' + this.record!.id + '.json';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  },
});
