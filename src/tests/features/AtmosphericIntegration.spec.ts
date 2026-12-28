import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { useQuestStore } from '@/stores/questStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { automationFlow } from '@/models/machines/AutomationFlow';
import { newProduction } from '@/models/machines/Production';
import { computePowerGridStats } from '@/stores/machineStore';
const site = (id: string, blueprintId: string) => ({
  id,
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'chemistry',
});
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});
it('requires generation and removes paused plants from demand', () => {
  const plants = [site('o', 'moxie_01'), site('m', 'sabatier_01')];
  expect(computePowerGridStats(plants).totalDemandKw).toBe(26);
  expect(computePowerGridStats(plants).efficiency).toBe(0);
  expect(computePowerGridStats(plants, { m: true }).totalDemandKw).toBe(8);
});
it('shares missing-water, full co-product and progress readings with on-foot controls', () => {
  const plant = site('m', 'sabatier_01'),
    data = newProduction();
  data.units.m = { stock: {}, batches: 0, progress: 0 };
  const read = () =>
    automationFlow({
      sites: [plant],
      data,
      circuits: new Map(),
      stored: {},
      disabled: {},
      efficiency: 1,
      level: 1,
    }).machines.get('m');
  expect(read()).toMatchObject({ state: 'blocked', need: { itemId: 'water', quantity: 2 } });
  data.units.m.stock = { water: 2, oxygen: 30 };
  expect(read()).toMatchObject({ state: 'blocked', label: 'Output full' });
  data.units.m.stock = { water: 2 };
  data.units.m.progress = 30;
  expect(read()).toMatchObject({ state: 'running', progress: 0.5 });
});
it('teaches advanced gas production without replacing main goals or rewarding mere placement', () => {
  const b = useBuildingStore(),
    p = useProductionStore(),
    q = useQuestStore();
  b.placedBuildings = [site('o', 'moxie_01'), site('m', 'sabatier_01')];
  expect(q.objectives.filter((x) => !x.optional)).toHaveLength(34);
  for (const id of ['atmospheric-oxygen', 'atmospheric-methane'])
    expect(q.objectives.find((x) => x.id === id)).toMatchObject({
      optional: true,
      complete: false,
    });
  p.data.units.m = {
    stock: { methane: 1, oxygen: 2 },
    batches: 0,
    progress: 0,
    atmosphere: {
      version: 1,
      cycles: 1,
      co2Captured: 1,
      coVented: 0,
      waterConsumed: 2,
      waterRecycled: 2,
      workKwh: 0.3,
    },
  };
  expect(q.objectives.find((x) => x.id === 'atmospheric-methane')?.complete).toBe(true);
  expect(q.objectives.find((x) => x.id === 'atmospheric-oxygen')?.complete).toBe(false);
});
