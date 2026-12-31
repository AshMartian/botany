import { hydrateRecords, savedRecord } from '@/services/GameRecords';
import { seedColony, failRecord, freshStorage } from '../persistence/gameStorage';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useColonyStore } from '@/stores/colonyStore';

freshStorage();
const KEY = 'terraform-colony-v1';
beforeEach(() => {
  localStorage.removeItem(KEY);
  setActivePinia(createPinia());
});
afterEach(() => {
  localStorage.removeItem(KEY);
});
async function restore(data: unknown) {
  localStorage.setItem(KEY, JSON.stringify(data));
  await hydrateRecords();
  setActivePinia(createPinia());
  return useColonyStore();
}

describe('colony save compatibility and recovery', () => {
  it('saves nested reactive records with identical JSON values', async () => {
    const colony = useColonyStore();
    colony.data.spent['0,0'] = 12;
    colony.data.names.pad = 'Terr-B';
    const expected = JSON.stringify(colony.data);
    await seedColony();
    expect(savedRecord(KEY)).toEqual(JSON.parse(expected));
  });
  it('does not acknowledge a patch or lose the last durable snapshot on quota failure', async () => {
    const colony = useColonyStore();
    await seedColony();
    const previous = savedRecord(KEY);
    const write = failRecord();
    try {
      expect(await colony.earn(99)).toBe(false);
      expect(colony.data.xp).toBe(0);
      await hydrateRecords();
      expect(savedRecord(KEY)).toEqual(previous);
      expect(colony.message).toContain('save failed');
    } finally {
      write.mockRestore();
    }
  });
  it('ignores retired skills and duplicate entries while retaining earned progression', async () => {
    const colony = await restore({
      xp: 5,
      upgrades: ['prospecting', 'retired-flight-skill', 'prospecting', null, 'mining'],
      paint: '#ff5500',
    });
    expect(colony.data.upgrades).toEqual(['prospecting', 'mining']);
    expect(colony.lifetimeXP).toBe(15);
    expect(colony.level).toBe(2);
    expect(colony.data.paint).toBe('#ff5500');
    await seedColony();
    setActivePinia(createPinia());
    expect(useColonyStore().lifetimeXP).toBe(15);
  });
  it('recovers malformed fields without crashing the next simulation tick', async () => {
    const colony = await restore({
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
    expect(await colony.tick([], new Map(), 1, 0)).toEqual([]);
    expect(colony.data.charge).toBe(0);
    expect(colony.data.settlers).toBe(0);
  });
  it('preserves valid legacy stores, cargo, excavation, and customization on reload', async () => {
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
    const colony = await restore(data);
    data.flights.pad.enabled = false;
    expect(colony.data.aidState).toBe('used');
    expect(colony.data).toMatchObject(data);
    await seedColony();
    setActivePinia(createPinia());
    expect(useColonyStore().data).toMatchObject(data);
  });
  it.each([null, [], 'invalid-root'])(
    'rejects malformed save root %j and retains the backup',
    async (value) => {
      await expect(restore(value)).rejects.toThrow();
      expect(localStorage.getItem(KEY)).toBe(JSON.stringify(value));
    }
  );
});
