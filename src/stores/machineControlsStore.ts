import { savedRecord, saveRecord } from '@/services/GameRecords';
import { defineStore } from 'pinia';

// These are the logical interaction IDs used by CrosshairService and touch.
// Physical shortcuts only override them when the player has a machine target.
export const commands = ['F', 'E', 'Power'] as const;
export type Command = (typeof commands)[number];
export const titles = { F: 'Open console', E: 'Quick action', Power: 'Toggle standby' };
export const keys = ['F', 'E', 'H', 'J', 'K', 'L', 'O', 'Q', 'U', 'Y', 'Z'];
export const padButtons = ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT'];
const choices = { key: keys, pad: padButtons };
type Device = keyof typeof choices;
type Bindings = Record<Device, Record<Command, string>>;
const defaults = (): Bindings => ({
  key: { F: 'F', E: 'E', Power: 'Q' },
  pad: { F: 'A', E: 'X', Power: '' },
});
const storageKey = 'terraform.machine-controls.v1';
function load(): Bindings {
  try {
    const saved = savedRecord(storageKey);
    for (const d of ['key', 'pad'] as const) {
      const used = new Set<string>();
      for (const id of commands) {
        const value = saved?.[d]?.[id];
        if (value === '') continue;
        if (!choices[d].includes(value) || used.has(value)) return defaults();
        used.add(value);
      }
    }
    return { key: { ...saved.key }, pad: { ...saved.pad } };
  } catch {
    return defaults();
  }
}
export const useMachineControlsStore = defineStore('machine-controls', {
  state: () => ({ bindings: load(), connected: false, saved: true, saving: 0 }),
  actions: {
    assign(device: Device, id: Command, value: string) {
      if (value !== '' && !choices[device].includes(value)) return;
      const row = this.bindings[device];
      if (row[id] === value) return;
      const swap = commands.find((k) => k !== id && value && row[k] === value);
      if (swap) row[swap] = row[id];
      row[id] = value;
      return this.persist();
    },
    reset() {
      this.bindings = defaults();
      return this.persist();
    },
    async persist() {
      this.saving++;
      try {
        await saveRecord(storageKey, {
          key: { ...this.bindings.key },
          pad: { ...this.bindings.pad },
        });
        this.saved = true;
      } catch {
        if (this.saving === 1) this.bindings = load();
        this.saved = false;
      } finally {
        this.saving--;
      }
    },
    lookup(device: Device, value: string) {
      return value ? commands.find((k) => this.bindings[device][k] === value) : undefined;
    },
  },
});

// Sample even while menus are open. A held button must be released before it
// can act on a newly acquired target, including when a pad first connects.
export class MachinePad {
  private held = new Map<number, number>();
  sample(pads: readonly (Gamepad | null)[]) {
    let press: string | undefined;
    const present = new Set<number>();
    for (const pad of pads) {
      if (!pad?.connected || pad.mapping !== 'standard') continue;
      present.add(pad.index);
      const before = this.held.get(pad.index);
      let down = 0;
      for (let i = 0; i < padButtons.length; i++) {
        if (!pad.buttons[i]?.pressed) continue;
        down |= 1 << i;
        if (before !== undefined && !(before & (1 << i))) press ??= padButtons[i];
      }
      this.held.set(pad.index, down);
    }
    for (const index of this.held.keys()) if (!present.has(index)) this.held.delete(index);
    return { connected: present.size > 0, press };
  }
}
