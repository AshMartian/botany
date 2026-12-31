import { questReward } from '@/models/QuestProgress';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it } from 'vitest';
import { render } from '@testing-library/vue';
import { nextTick } from 'vue';
import GridOutlook from '@/views/gui/GridOutlook.vue';
import { SOL_SECONDS, sampleMars } from '@/models/MarsClimate';
import { dispatchFactoryEnergy, previewEnergy } from '@/models/machines/FactoryEnergy';
import { newProduction, productionItem, unitFor } from '@/models/machines/Production';
import { recoverSoil } from '@/models/machines/RegolithRecovery';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useQuestStore } from '@/stores/questStore';
import { freshStorage } from '../persistence/gameStorage';

freshStorage();
const site = (id: string, blueprintId: string) => ({
  id,
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'settler',
});
const starter = [site('bench', 'replicator_01'), site('smelter', 'refinery_01')];
const wind = site('west', 'wind_turbine_01'),
  east = site('east', 'wind_turbine_01');
const bank = site('bank', 'power_pylon_01'),
  pump = site('ice', 'water_extractor_01');

it('guides the dry route from a first turbine to a paid, charged buffer before surveying', async () => {
  setActivePinia(createPinia());
  const q = useQuestStore(),
    b = useBuildingStore(),
    data = useProductionStore().data;
  q.completed = ['starter-shovel', 'gather', 'replicator', 'first-wire', 'refinery'];
  b.placedBuildings = [...starter, wind];
  expect(q.next?.blueprintId).toBe(bank.blueprintId);
  b.placedBuildings.push(bank);
  expect(q.next).toMatchObject({
    id: 'night-power',
    inspectId: 'smelter',
    section: 'production-panel',
  });
  expect(q.next?.detail).toContain('Load 80');
  unitFor(data, 'smelter');
  const u = data.units.smelter;
  u.residue = recoverSoil('recover_aluminium', undefined, 4)!.residue;
  expect(q.next?.detail).toContain('Load 48');
  u.stock.regolith = 48;
  expect(q.next?.detail).toContain('Enough Regolith buffered');
  useColonyStore().data.disabled.smelter = true;
  expect(q.next?.title).toContain('Resume');
  b.placedBuildings.push(site('second', 'refinery_01'));
  expect(q.next?.inspectId).toBe('second');
  b.placedBuildings.pop();
  delete useColonyStore().data.disabled.smelter;
  const paid = recoverSoil('recover_aluminium', u.residue, 6)!;
  u.stock.lithium = paid.outputs.lithium;
  expect(q.next?.section).toBe('inventory');
  delete u.stock.lithium;
  useInventoryStore().items.push({
    ...productionItem('lithium', 1),
    position: { type: 'inventory', index: 0 },
    stackId: 'li',
  });
  expect(q.next).toMatchObject({ inspectId: 'bank', section: 'grid-battery' });
  unitFor(data, 'bank');
  const charge = data.units.bank;
  charge.reserveKwh = 0;
  expect(q.next?.blueprintId).toBe('wind_turbine_01');
  b.placedBuildings.push(east);
  charge.reserveKwh = 0.499;
  expect(q.next?.progress).toEqual([499, 500, 'Wh']);
  useColonyStore().data.disabled.bank = true;
  expect(q.next?.title).toContain('Resume');
  delete useColonyStore().data.disabled.bank;
  charge.reserveKwh = 0.5;
  expect(q.next?.id).toBe('ore-survey');
  await q.remember();
  q.completed.push('ore-survey');
  const finished = q.objectives.find((o) => o.id === 'night-power')!;
  expect(finished.optional).toBeFalsy();
  expect(questReward(finished)).toBe(4);
  q.completed = q.completed.filter((id) => id !== 'ore-survey');
  charge.reserveKwh = 0;
  expect(q.next?.id).toBe('ore-survey');
  expect(q.objectives.find((q) => q.id === 'night-power')?.complete).toBe(true);
});

it('does not mistake one full pylon for a night of pump power without a second turbine', () => {
  setActivePinia(createPinia());
  const q = useQuestStore(),
    b = useBuildingStore(),
    data = useProductionStore().data;
  const lesson = () => q.objectives.find((o) => o.id === 'night-power')!;
  b.placedBuildings = [...starter, bank, wind];
  unitFor(data, bank.id).reserveKwh = 1;
  expect(lesson()).toMatchObject({ complete: false, blueprintId: wind.blueprintId });
  expect(lesson().detail).toContain('1.6 kWh');
  b.placedBuildings.push(east);
  useColonyStore().data.disabled.east = true;
  expect(lesson()).toMatchObject({ complete: false, inspectId: 'east' });
  b.placedBuildings.push(site('second', bank.blueprintId));
  unitFor(data, 'second').reserveKwh = 0.6;
  expect(lesson().complete).toBe(true);
});

it('runs unwired starter machines internally before spending reserve, and boosts only on spare generation', () => {
  setActivePinia(createPinia());
  const m = useMachineStore(),
    data = useProductionStore().data;
  useBuildingStore().placedBuildings = [...starter, bank, pump];
  const cell = unitFor(data, bank.id);
  cell.reserveKwh = 1;
  expect(m.gridReserve.seconds).toBe(450);
  expect(m.powerDispatch).toMatchObject({ demandKw: 8, dischargingKw: 8, unmetKw: 0 });
  expect(m.getMachinePowerMode('bench')).toBe('auxiliary');
  const sites = [...starter, bank, pump, wind, east];
  const power = previewEnergy(data, sites, {});
  expect(power.boostKw).toBe(10);
  expect(cell.reserveKwh).toBe(1);
  cell.reserveKwh = 0;
  expect(previewEnergy(data, sites, { east: true })).toMatchObject({ chargingKw: 10, boostKw: 0 });
  expect(cell.reserveKwh).toBe(0);
  expect(dispatchFactoryEnergy(data, sites, { west: true, east: true })).toMatchObject({
    unmetKw: 8,
    consumedKw: 0,
  });
});

it('explains essential demand with no loads, a wired boost and multiple banks', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const m = useMachineStore(),
    data = useProductionStore().data,
    sites = useBuildingStore();
  sites.placedBuildings = [...starter, wind, bank];
  unitFor(data, bank.id).reserveKwh = 1;
  const screen = render(GridOutlook, { global: { plugins: [pinia] } });
  const display = () => screen.getByTestId('grid-outlook').textContent;
  expect(display()).toContain('No load');
  sites.placedBuildings.push(pump);
  await nextTick();
  expect(display()).toContain('Backup at 8 kW');
  expect(display()).toContain('7m 30s');
  data.lines = [
    {
      id: 'wire',
      kind: 'wire',
      from: wind.id,
      to: 'bench',
      sections: 1,
      bends: [],
      item: 'iron',
      reserve: 0,
      paused: false,
      fast: false,
      progress: 0,
    },
  ];
  await nextTick();
  expect(m.powerDispatch.wireKw?.get('wire')).toBeCloseTo(4.5);
  expect(display()).toContain('Backup at 12.5 kW');
  expect(display()).toContain('Over 12 kW limit');
  unitFor(data, 'second').reserveKwh = 1;
  sites.placedBuildings.push(site('second', bank.blueprintId));
  await nextTick();
  expect(m.gridReserve.seconds).toBe(300);
  expect(display()).toContain('5m 0s');
  screen.unmount();
});

it('keeps a pump supplied for three nights on two turbines and one pylon at the starter site', () => {
  const data = newProduction();
  const cell = unitFor(data, 'bank');
  cell.reserveKwh = 0;
  const sites = [...starter, wind, east, bank, pump];
  let nights = 0,
    storms = 0,
    discharge = 0,
    unmet = 0,
    day = true,
    storm = false;
  const factors = new Map<string, number>();
  for (let t = 417; t <= 3 * SOL_SECONDS; t++) {
    const local = sampleMars({ x: 812, z: 6365 }, t, 3744);
    factors.set('west', local.windFactor);
    factors.set('east', sampleMars({ x: 822, z: 6365 }, t, 3744).windFactor);
    const result = dispatchFactoryEnergy(data, sites, {}, factors);
    if (day && !local.daylight) nights++;
    day = local.daylight;
    if (!storm && local.dust >= 0.65) storms++;
    storm = local.dust >= 0.65;
    discharge += result.dischargingKw;
    unmet += result.unmetKw;
  }
  expect(nights).toBe(3);
  expect(storms).toBeGreaterThanOrEqual(2);
  expect(discharge).toBeGreaterThan(0);
  expect(unmet).toBeLessThan(1e-6);
});
