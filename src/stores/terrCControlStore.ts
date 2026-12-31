import { defineStore } from 'pinia';
import { savedRecord, saveRecord } from '@/services/GameRecords';
import { deviceSaves } from '@/services/GameSaves';
export type TerrCMode = 'tracks' | 'dig' | 'tunnel';
const preference = 'terraform-terr-c-mode-v1';

/** Presentation session only. Controllers retain authority over movement and cuts. */
export const useTerrCControlStore = defineStore('terr-c-controls', {
  state: () => ({
    activeId: '',
    mode: savedRecord<TerrCMode>(preference) ?? ('dig' as TerrCMode),
    message: '',
    saving: false,
    preferenceFailed: false,
    revision: 0,
  }),
  actions: {
    open(id: string, mode?: TerrCMode) {
      if (this.activeId && this.activeId !== id) return;
      this.activeId = id;
      this.message = '';
      if (mode) void this.choose(mode);
    },
    async choose(mode: TerrCMode) {
      if (mode === this.mode && !this.preferenceFailed) return;
      const device = deviceSaves(),
        revision = ++this.revision;
      this.mode = mode;
      this.message = '';
      this.saving = true;
      this.preferenceFailed = false;
      try {
        await saveRecord(preference, mode);
      } catch {
        if (revision === this.revision && deviceSaves() === device) this.preferenceFailed = true;
      } finally {
        if (revision === this.revision && deviceSaves() === device) this.saving = false;
      }
    },
    close() {
      this.activeId = '';
      this.message = '';
    },
  },
});
