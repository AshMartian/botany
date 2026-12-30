import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { gainExperience, onExperienceGain } from '@/services/Experience';
import { useColonyStore } from '@/stores/colonyStore';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

describe('experience SDK', () => {
  it('credits different sources and notifies only after persisted gains', () => {
    const listener = vi.fn();
    const stop = onExperienceGain(listener);
    try {
      expect(gainExperience({ source: 'terrain.iron', amount: 2 })).toBe('awarded');
      expect(gainExperience({ source: 'research.study', amount: 3 })).toBe('awarded');
      expect(listener).toHaveBeenCalledTimes(2);
      expect(listener).toHaveBeenLastCalledWith({ source: 'research.study', amount: 3 });
      expect(useColonyStore().data.xp).toBe(5);
      setActivePinia(createPinia());
      expect(useColonyStore().data.xp).toBe(5);
      stop();
      gainExperience({ source: 'terrain.iron', amount: 1 });
      expect(listener).toHaveBeenCalledTimes(2);
    } finally {
      stop();
    }
  });

  it('atomically persists a receipt and related keys, including across reloads', () => {
    const gain = {
      source: 'factory.install',
      amount: 3,
      once: { key: 'factory:1:machine:a', relatedKeys: ['factory:1:machine:b'] },
    };
    expect(gainExperience(gain)).toBe('awarded');
    setActivePinia(createPinia());
    expect(gainExperience(gain)).toBe('already-awarded');
    expect(
      gainExperience({ source: gain.source, amount: 3, once: { key: 'factory:1:machine:b' } })
    ).toBe('already-awarded');
    expect(useColonyStore().data.xp).toBe(3);
  });

  it('rejects malformed gains and a failed save without emitting or recording a receipt', () => {
    const colony = useColonyStore();
    const listener = vi.fn();
    const stop = onExperienceGain(listener);
    try {
      for (const amount of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
        expect(gainExperience({ source: 'test', amount })).toBe('invalid');
      expect(gainExperience({ source: '  ', amount: 1 })).toBe('invalid');
      expect(gainExperience({ source: 'test', amount: 1, once: { key: '' } })).toBe('invalid');
      vi.spyOn(colony, 'writeSnapshot').mockImplementationOnce(() => {
        throw new Error('disk full');
      });
      expect(gainExperience({ source: 'test', amount: 2, once: { key: 'test:1' } })).toBe(
        'save-failed'
      );
      expect(colony.data.xp).toBe(0);
      expect(colony.data.activityAwards['test:1']).toBeUndefined();
      expect(listener).not.toHaveBeenCalled();
      expect(gainExperience({ source: 'test', amount: 2, once: { key: 'test:1' } })).toBe(
        'awarded'
      );
    } finally {
      stop();
    }
  });

  it('does not roll back a saved reward when a listener fails', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const later = vi.fn();
    const stopBad = onExperienceGain(() => {
      throw new Error('listener');
    });
    const stopLater = onExperienceGain(later);
    try {
      expect(gainExperience({ source: 'test.listener', amount: 1 })).toBe('awarded');
      expect(useColonyStore().data.xp).toBe(1);
      expect(later).toHaveBeenCalledOnce();
    } finally {
      stopBad();
      stopLater();
      log.mockRestore();
    }
  });
});
