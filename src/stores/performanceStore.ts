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
    return localStorage.getItem(detailKey) === '1';
  } catch {
    return false;
  }
}
function preference(): QualityMode {
  try {
    const query =
      typeof location === 'undefined' ? null : new URLSearchParams(location.search).get('quality');
    if (isQualityMode(query)) return query;
    const saved = localStorage.getItem(KEY);
    return isQualityMode(saved) ? saved : 'auto';
  } catch {
    return 'auto';
  }
}
export const usePerformanceStore = defineStore('performance', {
  state: () => ({
    mode: preference(),
    supersample: detailPreference(),
    panelOpen: false,
    recording: false,
  }),
  getters: { quality: (state) => resolveQuality(state.mode, useAppStore().isMobile) },
  actions: {
    setSupersample(enabled: boolean) {
      this.supersample = enabled;
      try {
        localStorage.setItem(detailKey, enabled ? '1' : '0');
      } catch {
        /* Session only. */
      }
    },
    setMode(mode: QualityMode) {
      if (!isQualityMode(mode)) return;
      this.mode = mode;
      try {
        localStorage.setItem(KEY, mode);
      } catch {
        /* Play remains available without preferences. */
      }
    },
  },
});
