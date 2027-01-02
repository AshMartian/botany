import { defineStore } from 'pinia';
import { savedRecord, saveRecord } from '@/services/GameRecords';

export const DRONE_LAYERS_KEY = 'terraform-drone-layers-v1';
export const droneLayers = [
  { key: 'water', label: 'Water', icon: 'pipe', default: true },
  { key: 'deposits', label: 'Ore deposits', icon: 'terrain', default: true },
  { key: 'excavations', label: 'Excavation zones', icon: 'outline', default: false },
  { key: 'orders', label: 'Build orders', icon: 'plan', default: false },
] as const;
type Layer = (typeof droneLayers)[number]['key'];
type Visibility = Record<Layer, boolean>;

// Persist only exceptions so a new overlay can have its own default.
function readLayers(): Visibility {
  const overrides = savedRecord<string[]>(DRONE_LAYERS_KEY) ?? [];
  return Object.fromEntries(
    droneLayers.map((row) => [row.key, row.default !== overrides.includes(row.key)])
  ) as Visibility;
}
export const useDroneLayersStore = defineStore('drone-layers', {
  state: () => {
    const layers = readLayers();
    return { ...layers, confirmed: layers, request: 0, failed: false };
  },
  actions: {
    async setLayer(key: Layer, visible: boolean) {
      if (this[key] === visible) return;
      this[key] = visible;
      this.failed = false;
      const request = ++this.request;
      const snapshot = { ...this.confirmed };
      const overrides: Layer[] = [];
      for (const row of droneLayers) {
        snapshot[row.key] = this[row.key];
        if (this[row.key] !== row.default) overrides.push(row.key);
      }
      try {
        await saveRecord(DRONE_LAYERS_KEY, overrides);
        this.confirmed = snapshot;
      } catch {
        if (this.request === request) {
          this.$patch(this.confirmed);
          this.failed = true;
        }
      }
    },
  },
});
