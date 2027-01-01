import { defineStore } from 'pinia';
import { savedRecord, saveRecord } from '@/services/GameRecords';

export type PlayerCameraMode = 'first-person' | 'third-person';
export const PLAYER_CAMERA_KEY = 'terraform-player-camera-v1';

export const usePlayerCameraStore = defineStore('player-camera', {
  state: () => {
    const mode: PlayerCameraMode =
      savedRecord(PLAYER_CAMERA_KEY) === '1' ? 'first-person' : 'third-person';
    return { mode, confirmed: mode, pending: 0, request: 0, failed: false };
  },
  getters: {
    label: ({ mode }) => (mode === 'first-person' ? 'First person' : 'Third person'),
    saving: ({ pending }) => pending > 0,
    storageMessage: ({ failed }) => (failed ? 'Could not save camera view. Try again.' : ''),
  },
  actions: {
    async setMode(mode: PlayerCameraMode) {
      if (!['first-person', 'third-person'].includes(mode) || mode === this.mode) return;
      const request = ++this.request;
      this.mode = mode;
      this.pending++;
      try {
        await saveRecord(PLAYER_CAMERA_KEY, mode === 'first-person' ? '1' : '0');
        this.confirmed = mode;
        if (request === this.request) this.failed = false;
      } catch {
        if (request === this.request) {
          this.mode = this.confirmed;
          this.failed = true;
        }
      } finally {
        this.pending--;
      }
    },
    async toggleMode() {
      await this.setMode(this.mode === 'first-person' ? 'third-person' : 'first-person');
    },
  },
});
