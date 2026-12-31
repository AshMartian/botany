import { defineStore } from 'pinia';
export type TerrCMode = 'tracks' | 'dig' | 'tunnel';
const preference = 'terraform-terr-c-mode-v1';
function preferred(): TerrCMode {
  try {
    const value = localStorage.getItem(preference);
    return value === 'tracks' || value === 'tunnel' ? value : 'dig';
  } catch {
    return 'dig';
  }
}
/** Presentation session only. Controllers retain authority over movement and cuts. */
export const useTerrCControlStore = defineStore('terr-c-controls', {
  state: () => ({ activeId: '', mode: preferred(), message: '' }),
  actions: {
    open(id: string, mode?: TerrCMode) {
      if (this.activeId && this.activeId !== id) return;
      this.activeId = id;
      this.message = '';
      if (mode) this.choose(mode);
    },
    choose(mode: TerrCMode) {
      this.mode = mode;
      this.message = '';
      try {
        localStorage.setItem(preference, mode);
      } catch {
        /* Session choice remains usable. */
      }
    },
    close() {
      this.activeId = '';
      this.message = '';
    },
  },
});
