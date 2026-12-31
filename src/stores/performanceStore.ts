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
  state: () => ({
    saving: 0,
    storageMessage: '',
    mode: preference(),
    supersample: detailPreference(),
    panelOpen: false,
    recording: false,
  }),
  getters: { quality: (state) => resolveQuality(state.mode, useAppStore().isMobile) },
  actions: {
    async setSupersample(enabled: boolean) {
      if (this.supersample === enabled) return;
      this.supersample = enabled;
      this.saving++;
      try {
        await saveRecord(detailKey, enabled ? '1' : '0');
        this.storageMessage = '';
      } catch {
        if (this.supersample === enabled) this.supersample = detailPreference();
        this.storageMessage = 'Could not save quality. Try again.';
      } finally {
        this.saving--;
      }
    },
    async setMode(mode: QualityMode) {
      if (!isQualityMode(mode) || mode === this.mode) return;
      this.mode = mode;
      this.saving++;
      try {
        await saveRecord(KEY, mode);
        this.storageMessage = '';
      } catch {
        if (this.mode === mode) this.mode = preference();
        this.storageMessage = 'Could not save quality. Try again.';
      } finally {
        this.saving--;
      }
    },
  },
});
