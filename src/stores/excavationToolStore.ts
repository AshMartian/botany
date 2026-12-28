import { useInventoryStore } from './inventoryStore';
import { defineStore } from 'pinia';

/** Session controls only. The excavation service owns durable terrain edits. */
export const useExcavationToolStore = defineStore('excavation-tool', {
  state: () => ({ oreOnly: false, radius: 0.75, status: '', ready: false }),
  getters: {
    enabled(): boolean {
      return this.ready && useInventoryStore().loadout?.hand?.id === 'auger';
    },
  },
  actions: {
    setRadius(value: number) {
      if (!Number.isFinite(value)) return;
      this.radius = Math.max(0.75, Math.min(2.5, value));
    },
  },
});
