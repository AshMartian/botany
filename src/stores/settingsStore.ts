// src/stores/settingsStore.ts
import { defineStore } from 'pinia';
import { Field, Settings as SettingsRecords } from '@/models/storage/Settings';

export interface Settings {
  speed: number;
  speedSprint: number;
  speedDeltaTimeDivider: number;
  acceleration: number;
  gravityMin: number;
  gravityMax: number;
  accelerationGravity: number;
  jumpHeight: number;
  jumpHeightSprint: number;
  transitionAnimationSpeed: number;
}

interface SettingsState {
  fields: Array<Field>;
  saving: boolean;
  storageMessage: string;
  open: boolean;
  settings: Settings;
}

export const useSettingsStore = defineStore('settings', {
  state: (): SettingsState => ({
    fields: SettingsRecords.getFields(),
    saving: false,
    storageMessage: '',
    open: false,
    settings: {
      speed: 0.06,
      speedSprint: 0.09,
      speedDeltaTimeDivider: 500,
      acceleration: 0.004,
      gravityMin: 0.009,
      gravityMax: 0.3,
      accelerationGravity: 0.0033,
      jumpHeight: 5.3,
      jumpHeightSprint: 4.2,
      transitionAnimationSpeed: 0.08,
    },
  }),

  getters: {
    // Get all setting fields
    settingFields: (state) => state.fields,

    // Get a setting field by name
    getSettingsFieldByName: (state) => (name: string) => {
      return state.fields.find((field) => field.name === name);
    },

    // Get a setting value by name
    getSettingsValueByName: (state) => (name: string) => {
      const field = state.fields.find((field: Field) => field.name === name);

      if (!field) {
        throw 'Error setting field in Store state';
      }

      return field.value;
    },

    // Get settings open state
    isSettingsOpen: (state) => state.open,

    getSettings: (state) => state.settings,
  },

  actions: {
    // Set settings panel open state
    setSettingsOpen(isOpen: boolean) {
      this.open = isOpen;
    },

    // Update a setting field value
    async setSettingFieldValue(payload: { name: string; value: boolean }) {
      if (this.saving || !SettingsRecords.validateFieldName(payload.name)) return;
      this.saving = true;
      try {
        const ok = await SettingsRecords.setValueByName(payload.name, payload.value);
        this.fields = SettingsRecords.getFields();
        this.storageMessage = ok ? '' : 'Could not save settings. Try again.';
        return ok;
      } finally {
        this.saving = false;
      }
    },

    // Toggle settings panel
    toggleSettings() {
      this.open = !this.open;
    },

    // Refresh settings from storage
    refreshSettings() {
      this.fields = SettingsRecords.getFields();
    },
  },
});
