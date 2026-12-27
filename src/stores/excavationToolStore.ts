import { defineStore } from 'pinia';

/** Session controls only. The excavation service owns durable terrain edits. */
export const useExcavationToolStore = defineStore('excavation-tool', {
  state: () => ({ enabled: false, radius: 1.5, status: '', ready: false }),
  actions: {
    setRadius(value: number) {
      if (!Number.isFinite(value)) return;
      this.radius = Math.max(0.75, Math.min(2.5, value));
    },
    setEnabled(value: boolean) {
      this.enabled = value && this.ready;
    },
  },
});
