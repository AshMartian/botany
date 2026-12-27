import { defineStore } from 'pinia';
import {
  isQualityMode,
  resolveQuality,
  type QualityMode,
} from '@/models/performance/QualityProfiles';
import { useAppStore } from './appStore';
const KEY = 'terraform-performance-v1';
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
  state: () => ({ mode: preference(), panelOpen: false, recording: false }),
  getters: { quality: (state) => resolveQuality(state.mode, useAppStore().isMobile) },
  actions: {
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
