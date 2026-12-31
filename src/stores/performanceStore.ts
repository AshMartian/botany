import { savedRecord, saveRecord } from '@/services/GameRecords';
import { defineStore } from 'pinia';
import {
  isQualityMode,
  resolveQuality,
  type QualityMode,
} from '@/models/performance/QualityProfiles';
import { useAppStore } from './appStore';
const KEY = 'terraform-performance-v1';
const detailKey = 'terraform-supersample-v1';
function detailPreference() {
  try {
    return savedRecord(detailKey) === '1';
  } catch {
    return false;
  }
}
function preference(): QualityMode {
  try {
    const query =
      typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('quality');
    if (isQualityMode(query)) return query;
    const saved = savedRecord(KEY);
    return isQualityMode(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}
export const usePerformanceStore = defineStore('performance', {
  state: () => {
    const mode = preference();
    const supersample = detailPreference();
    return {
      saving: 0,
      mode,
      supersample,
      // A query-string override selects the initial display only. Roll back
      // to the last acknowledged choice even if a newer preview is active.
      confirmed: { mode, supersample },
      request: { mode: 0, supersample: 0 },
      failed: { mode: false, supersample: false },
      panelOpen: false,
      recording: false,
    };
  },
  getters: {
    quality: (state) => resolveQuality(state.mode, useAppStore().isMobile),
    storageMessage: ({ failed }) =>
      failed.mode || failed.supersample ? 'Could not save quality. Try again.' : '',
  },
  actions: {
    async setSupersample(enabled: boolean) {
      if (this.supersample === enabled) return;
      const request = ++this.request.supersample;
      this.supersample = enabled;
      this.saving++;
      try {
        await saveRecord(detailKey, enabled ? '1' : '0');
        this.confirmed.supersample = enabled;
        if (request === this.request.supersample) this.failed.supersample = false;
      } catch {
        if (request === this.request.supersample) {
          this.supersample = this.confirmed.supersample;
          this.failed.supersample = true;
        }
      } finally {
        this.saving--;
      }
    },
    async setMode(mode: QualityMode) {
      if (!isQualityMode(mode) || mode === this.mode) return;
      const request = ++this.request.mode;
      this.mode = mode;
      this.saving++;
      try {
        await saveRecord(KEY, mode);
        this.confirmed.mode = mode;
        if (request === this.request.mode) this.failed.mode = false;
      } catch {
        if (request === this.request.mode) {
          this.mode = this.confirmed.mode;
          this.failed.mode = true;
        }
      } finally {
        this.saving--;
      }
    },
  },
});
