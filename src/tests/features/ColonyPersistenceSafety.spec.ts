import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useColonyStore } from '@/stores/colonyStore';
const KEY = 'terraform-colony-v1';
beforeEach(() => {
  localStorage.removeItem(KEY);
  setActivePinia(createPinia());
});
afterEach(() => {
  localStorage.removeItem(KEY);
});
function restore(data: unknown) {
  localStorage.setItem(KEY, JSON.stringify(data));
  setActivePinia(createPinia());
  return useColonyStore();
}

describe('colony save compatibility and recovery', () => {
  it('ignores retired skills and duplicate entries while retaining earned progression', () => {
    const colony = restore({
      xp: 5,
      upgrades: ['prospecting', 'retired-flight-skill', 'prospecting', null, 'mining'],
      paint: '#ff5500',
    });
    expect(colony.data.upgrades).toEqual(['prospecting', 'mining']);
    expect(colony.lifetimeXP).toBe(15);
    expect(colony.level).toBe(2);
    expect(colony.data.paint).toBe('#ff5500');
    colony.save();
    setActivePinia(createPinia());
    expect(useColonyStore().lifetimeXP).toBe(15);
  });
  it('recovers malformed fields without crashing the next simulation tick', () => {
    const colony = restore({
      xp: '50',
      upgrades: 'prospecting',
      food: -1,
      charge: null,
      settlers: 'two',
      arrival: {},
      serial: null,
      spent: null,
      stored: [],
      inlets: 'bad',
      flights: { bad: null, unknown: { item: 'sand', enabled: true, elapsed: 3, waiting: 4 } },
      mines: { bad: null },
      names: false,
      disabled: 'bad',
      width: null,
    });
    expect(colony.lifetimeXP).toBe(0);
    expect(colony.data.upgrades).toEqual([]);
    expect(colony.data.width).toBe(100);
    expect(colony.data.food).toBe(0);
    expect(colony.data.flights).toEqual({});
    expect(colony.data.mines).toEqual({});
    expect(() => colony.tick([], new Map(), 1, 0)).not.toThrow();
    expect(colony.data.charge).toBe(0);
    expect(colony.data.settlers).toBe(0);
  });
  it('preserves valid legacy stores, cargo, excavation, and customization on reload', () => {
    const data = {
      xp: 7,
      upgrades: ['prospecting'],
      food: 4,
      settlers: 2,
      charge: 80,
      arrival: 12,
      serial: 5,
      paint: '#ff5500',
      left: 'Scanner',
      width: 114,
      spent: { '0,0': 3 },
      stored: { tank: 12 },
      inlets: { bed: 'tank' },
      flights: { pad: { item: 'wire', enabled: true, elapsed: 0, waiting: 4 } },
      mines: { shaft: { cells: ['0,0', '1,0'], x: 1, z: 0 } },
      names: { pad: 'Terr-B' },
      disabled: { pad: true },
    };
    const colony = restore(data);
    data.flights.pad.enabled = false;
    expect(colony.data.aidState).toBe('used');
    expect(colony.data).toMatchObject(data);
    colony.save();
    setActivePinia(createPinia());
    expect(useColonyStore().data).toMatchObject(data);
  });
  it.each([null, [], 'invalid-root'])('restores defaults for a malformed save root %j', (value) => {
    const colony = restore(value);
    expect(colony.data.upgrades).toEqual([]);
    expect(colony.data.xp).toBe(0);
    expect(() => colony.tick([], new Map(), 1, 0)).not.toThrow();
  });
});
