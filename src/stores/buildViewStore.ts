import { defineStore } from 'pinia';
import { savedRecord, saveRecord } from '@/services/GameRecords';
import { isBuildGridMode, type BuildGridMode } from '@/models/building/BuildGrid';

export const BUILD_VIEW_KEY = 'terraform-build-grid-v1';
export const useBuildViewStore = defineStore('build-view', {
  state: () => ({
    grid: savedRecord<BuildGridMode>(BUILD_VIEW_KEY) ?? 'guides',
    saving: false,
    error: '',
  }),
  actions: {
    async choose(value: unknown) {
      if (this.saving || !isBuildGridMode(value) || value === this.grid) return;
      this.saving = true;
      this.error = '';
      try {
        await saveRecord(BUILD_VIEW_KEY, value);
        this.grid = value;
      } catch {
        this.error = 'Could not save grid setting. Choose again to retry.';
      } finally {
        this.saving = false;
      }
    },
  },
});
