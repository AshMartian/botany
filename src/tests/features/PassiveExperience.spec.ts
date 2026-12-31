import { seedProduction, seedColony, failRecord, freshStorage } from '../persistence/gameStorage';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  advancePassiveExperience,
  factoryRewardUnits,
  initialPassiveExperience,
  PASSIVE_SOL_SECONDS,
  projectPassiveExperience,
  residentsWell,
  restorePassiveExperience,
} from '@/models/PassiveExperience';
import type { Resident } from '@/services/Residents';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';
import { newProduction, restoreProduction } from '@/models/machines/Production';

freshStorage();

const resident = (id: number, value = 60): Resident => ({
  id,
  name: String(id),
  home: 'home',
  bed: 0,
  role: 'tend',
  nutrition: value,
  hydration: value,
  energy: value,
  social: value,
  bonds: {},
  harvest: 0,
  dispatch: 0,
  charge: 0,
});
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

describe('passive experience', () => {
  it('pays at most four XP per sol from funded weighted factory work and sustained care', () => {
    let state = initialPassiveExperience(),
      total = 0,
      xp = 0;
    for (let i = 0; i < PASSIVE_SOL_SECONDS; i++) {
      if (i === 0) state = advancePassiveExperience(state, total, true).next;
      else {
        total += 3;
        const result = advancePassiveExperience(state, total, i < 240);
        state = result.next;
        xp += result.xp;
      }
    }
    expect(xp).toBe(4);
    expect(state.lastFactoryXp).toBe(3);
    expect(state.lastWellbeingXp).toBe(1);
    expect(state.seconds).toBe(0);
    expect(state.factoryUnits).toBe(0);
    expect(factoryRewardUnits(1)).toBe(1);
    expect(factoryRewardUnits(3)).toBe(3);
    expect(factoryRewardUnits(100)).toBe(3);
  });
  it('does not award empty or unhealthy settlements and uses 80% coverage', () => {
    expect(residentsWell([], 0, {}, [])).toBe(false);
    expect(residentsWell([resident(1)], 2, {}, [])).toBe(false);
    expect(residentsWell([resident(1)], 1, {}, ['Food'])).toBe(false);
    expect(residentsWell([resident(1)], 1, { home: true }, [])).toBe(false);
    expect(
      residentsWell(
        [resident(1), resident(2), resident(3), resident(4), resident(5, 10)],
        5,
        {},
        []
      )
    ).toBe(true);
    expect(residentsWell([resident(1), resident(2, 10)], 2, {}, [])).toBe(false);
    let state = initialPassiveExperience();
    for (let i = 0; i < PASSIVE_SOL_SECONDS; i++)
      state = advancePassiveExperience(state, 0, false).next;
    expect(state.lastWellbeingXp).toBe(0);
  });
  it('keeps a sustained high-output colony within the documented hourly cap', () => {
    let state = advancePassiveExperience(initialPassiveExperience(), 0, true).next;
    let total = 0;
    let earned = 0;
    for (let second = 1; second <= PASSIVE_SOL_SECONDS * 10; second++) {
      total += 3;
      const result = advancePassiveExperience(state, total, true);
      state = result.next;
      earned += result.xp;
    }
    expect(earned).toBe(40);
    expect(earned / (PASSIVE_SOL_SECONDS * 10 / 3600)).toBe(50);
  });
  it('never backfills a preexisting counter or grants a damaged saved progress record', () => {
    const state = restorePassiveExperience({ seconds: -1 });
    const first = advancePassiveExperience(state, 1000, false).next;
    expect(first.factoryUnits).toBe(0);
    expect(projectPassiveExperience(first).factory).toBe(0);
    const next = advancePassiveExperience(first, 1005, false).next;
    expect(projectPassiveExperience(next).factory).toBe(1);
    const restoredOlder = advancePassiveExperience(next, 1000, false).next;
    expect(restoredOlder.factoryCursor).toBe(1005);
    const replayed = advancePassiveExperience(restoredOlder, 1005, false).next;
    expect(replayed.factoryUnits).toBe(5);
    expect(advancePassiveExperience(replayed, 1010, false).next.factoryUnits).toBe(10);
    expect(() => restoreProduction({ ...newProduction(), factoryExperienceUnits: -1 })).toThrow(
      /experience ledger/i
    );
    expect(
      restoreProduction({ ...newProduction(), factoryExperienceUnits: 12 }).factoryExperienceUnits
    ).toBe(12);
  });
  it('persists the reward and cursor together and does not award a failed save twice', async () => {
    const colony = useColonyStore(),
      production = useProductionStore();
    production.ready = true;
    production.data.factoryExperienceUnits = 5;
    colony.data.passiveExperience = {
      ...initialPassiveExperience(),
      seconds: PASSIVE_SOL_SECONDS - 1,
      factoryCursor: 0,
      factoryUnits: 0,
    };
    await seedProduction();
    await seedColony();
    failRecord();
    await colony.tick([], new Map(), 0, 0);
    expect(colony.data.xp).toBe(0);
    expect(colony.data.passiveExperience.factoryCursor).toBe(0);
    await colony.tick([], new Map(), 0, 0);
    expect(colony.data.xp).toBe(1);
    expect(colony.data.passiveExperience.factoryCursor).toBe(5);
    setActivePinia(createPinia());
    expect(useColonyStore().data.xp).toBe(1);
    expect(useColonyStore().data.passiveExperience.factoryCursor).toBe(5);
  });
});
