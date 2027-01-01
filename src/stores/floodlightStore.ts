import { defineStore } from 'pinia';
import { floodlightSettings, type FloodlightSettings } from '@/models/building/FloodlightSpec';
import { useBuildingStore, type PlacedBuildingData } from './buildingStore';

// The inspector, lamp and world handle share one transient edit. Commit on
// release, never on every movement of a slider or the color picker.
export const useFloodlightStore = defineStore('floodlight', {
  state: () => ({
    previewId: '',
    draft: null as FloodlightSettings | null,
    pending: false,
    failedId: '',
  }),
  actions: {
    settings(site: PlacedBuildingData): FloodlightSettings {
      return this.previewId === site.id && this.draft
        ? this.draft
        : floodlightSettings(site.floodlight);
    },
    preview(site: PlacedBuildingData, patch: Partial<FloodlightSettings>) {
      if (this.pending) return;
      this.draft = floodlightSettings({ ...this.settings(site), ...patch });
      this.previewId = site.id;
      this.failedId = '';
    },
    cancel(id: string) {
      if (this.previewId !== id || this.pending) return;
      this.previewId = '';
      this.draft = null;
    },
    async apply(site: PlacedBuildingData, patch?: Partial<FloodlightSettings>) {
      if (this.pending) return;
      if (patch) this.preview(site, patch);
      if (this.previewId !== site.id || !this.draft) return;
      const id = site.id;
      if (JSON.stringify(this.draft) === JSON.stringify(floodlightSettings(site.floodlight))) {
        this.cancel(id);
        return;
      }
      this.pending = true;
      try {
        if (!(await useBuildingStore().configureFloodlight(id, { ...this.draft })))
          this.failedId = id;
      } catch {
        this.failedId = id;
      } finally {
        this.pending = false;
        this.cancel(id);
      }
    },
  },
});
