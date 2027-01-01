import 'fake-indexeddb/auto';
import '@testing-library/jest-dom';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { ref, nextTick } from 'vue';
import { expect, it } from 'vitest';
import { render, fireEvent } from '@testing-library/vue';
import { bindClimate, climateAt, SOL_SECONDS } from '@/models/MarsClimate';
import { PLANET_HEIGHT, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { dispatchFactoryEnergy, previewEnergy } from '@/models/machines/FactoryEnergy';
import { automationFlow } from '@/models/machines/AutomationFlow';
import { backupSeconds, gridReserve } from '@/models/machines/GridReserve';
import { newProduction, unitFor } from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import FactoryPowerSummary from '@/views/gui/FactoryPowerSummary.vue';

import { useColonyStore } from '@/stores/colonyStore';
import { freshStorage, failRecord } from '../persistence/gameStorage';

freshStorage();
const site = (id: string, blueprintId: string, x = 0) => ({
  id,
  blueprintId,
  globalPosition: { x, y: 0, z: PLANET_HEIGHT / 2 },
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'weather-grid',
});
const sun = site('sun', 'solar_array_01');
const wind = site('wind', 'wind_turbine_01');
const pump = site('pump', 'water_extractor_01');
const pack = site('bank', 'powerpack_01');

it('allocates only current solar and wind output even without wires or a reserve', () => {
  const factors = new Map([
    ['sun', 0.25],
    ['wind', 0.125],
  ]);
  const result = dispatchFactoryEnergy(newProduction(), [sun, wind, pump], {}, factors);
  expect(result.generationKw.get('sun')).toBe(3);
  expect(result.generationKw.get('wind')).toBe(2.25);
  expect(result.gridEfficiency).toBe(5.25 / 8);
  expect(result.consumedKw).toBe(5.25);
  expect(result.unmetKw).toBe(2.75);
});

it('keeps wire previews, Flow labels and reserve metering in sync as the sun sets', () => {
  const data = newProduction(),
    sites = [sun, pump, pack];
  unitFor(data, pack.id).reserveKwh = 1;
  data.lines = [
    {
      id: 'wire',
      from: sun.id,
      to: pump.id,
      kind: 'wire',
      sections: 1,
      bends: [],
      item: 'iron',
      reserve: 0,
      paused: false,
      fast: false,
      progress: 0,
    },
  ];
  const day = dispatchFactoryEnergy(data, sites, {}, new Map([['sun', 0.8]]));
  expect(day.wireKw?.get('wire')).toBeCloseTo(7.2);
  expect(day.generatedKw).toBeCloseTo(9.6);
  expect(day.consumedKw).toBeCloseTo(7.2);
  expect(day.chargingKw).toBeCloseTo(2.4);
  const before = JSON.stringify(data);
  const night = previewEnergy(data, sites, {}, new Map([['sun', 0]]));
  expect(night.generatedKw).toBe(0);
  expect(night.consumedKw).toBeCloseTo(7.2);
  expect(night.dischargingKw).toBeCloseTo(7.2);
  expect(night.wireKw?.get('wire')).toBeUndefined();
  const flow = automationFlow({
    data,
    sites,
    efficiency: night.gridEfficiency,
    level: 1,
    disabled: {},
    circuits: new Map(),
    stored: {},
    generationKw: night.generationKw,
    wireKw: night.wireKw,
  });
  expect(flow.machines.get('sun')?.label).toBe('No solar output');
  expect(flow.lines.get('wire')?.label).toBe('No supply');
  expect(JSON.stringify(data)).toBe(before);
});

it('estimates full-load minutes across banks, accounting for standby and rate limits', () => {
  const first = { id: 'a', storedKwh: 1, rateKw: 12 };
  const last = { id: 'b', storedKwh: 120, rateKw: 30 };
  expect(backupSeconds([last, first], 36)).toBe(300);
  expect(backupSeconds([first, last], 36)).toBe(300);
  expect(backupSeconds([first, last], 43)).toBe(0);
  expect(backupSeconds([first, last], 10)).toBe(43560);
  expect(backupSeconds([first], 0)).toBe(Infinity);
  const data = newProduction(),
    sites = [pack, pump];
  unitFor(data, 'bank').reserveKwh = 2;
  const on = previewEnergy(data, sites, {});
  expect(gridReserve(data, sites, on.batteryKw, on.demandKw)).toMatchObject({
    stored: 2,
    seconds: 900,
  });
  const off = previewEnergy(data, sites, { bank: true });
  expect(gridReserve(data, sites, off.batteryKw, off.demandKw)).toMatchObject({
    stored: 0,
    seconds: 0,
  });
});

it('meters opposite hemispheres independently, updates the inspector and saves one powered step', async () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  const player = sun.placedByPlayerId;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  const production = useProductionStore(),
    machines = useMachineStore();
  const west = site('west', sun.blueprintId, PLANET_WIDTH / 2);
  useBuildingStore().placedBuildings = [sun, west, pump, pack, wind];
  await production.load();
  const clock = ref(SOL_SECONDS / 12);
  const clear = bindClimate({
    clock: () => clock.value,
    landing: () => sun.globalPosition,
    observer: () => west.globalPosition,
    dustFactor: () => 0,
    channel: () => 0,
  });
  try {
    expect(machines.powerDispatch.generationKw.get('sun')).toBeCloseTo(12);
    expect(machines.powerDispatch.generationKw.get('west')).toBe(0);
    expect(machines.powerDispatch.generationKw.get('wind')).toBeCloseTo(
      18 * climateAt(wind.globalPosition).windFactor
    );
    expect(await machines.toggleMachineEnabled('wind', false)).toBe(true);
    expect(await machines.toggleMachineEnabled('west', false)).toBe(true);
    const view = render(FactoryPowerSummary, {
      props: { dashboard: true },
      global: { plugins: [pinia] },
    });
    expect(view.queryByTestId('grid-outlook')).toBeNull();
    await fireEvent.click(view.getByRole('button', { name: /^Power balance/ }));
    expect(view.getByTestId('grid-outlook')).toHaveTextContent('Until sunrise');
    expect(view.getByRole('tooltip')).toHaveTextContent('Charging');
    const kw = machines.powerDispatch.chargingKw;
    await production.tick();
    expect(production.data.units.bank.reserveKwh).toBeCloseTo(kw / 3600, 10);
    clock.value += SOL_SECONDS / 2;
    await nextTick();
    expect(machines.powerDispatch.generatedKw).toBe(0);
    expect(machines.powerDispatch.consumedKw).toBeCloseTo(kw);
    expect(view.getByTestId('grid-outlook')).toHaveTextContent('Next night');
    expect(view.getByRole('tooltip')).toHaveTextContent('Unmet demand');
    await production.tick();
    await production.load();
    expect(production.data.units.bank.reserveKwh).toBe(0);
    expect(machines.powerDispatch.gridEfficiency).toBe(0);
    expect(await machines.toggleMachineEnabled('west', true)).toBe(true);
    expect(machines.powerDispatch.generationKw.get('west')).toBeCloseTo(12);
    view.unmount();
  } finally {
    clear();
  }
});

it('commits one paid methane second with colony charge and restores the last second after a failed tick', async () => {
  setActivePinia(createPinia());
  const player = sun.placedByPlayerId;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  const production = useProductionStore();
  const colony = useColonyStore();
  useBuildingStore().placedBuildings = [site('gen', 'methane_generator_01')];
  expect(await production.load()).toBe(true);
  expect(
    await production.transact(({ production }) => {
      unitFor(production, 'gen').stock = { methane: 1, oxygen: 2 };
      return '';
    })
  ).toBe(true);
  const tick = () => production.tick(undefined, 'colony');
  await tick();
  expect(production.data.units.gen).toMatchObject({
    stock: { methane: 0, oxygen: 0 },
    burnSeconds: 59,
  });
  expect(colony.data.charge).toBe(12);
  expect(
    await production.transact(({ production }) => {
      production.units.gen.burnSeconds = 1;
      return '';
    })
  ).toBe(true);
  const full = failRecord();
  await tick();
  full.mockRestore();
  expect(colony.data.charge).toBe(12);
  expect(production.data.units.gen.burnSeconds).toBe(1);
  expect(await production.load()).toBe(true);
  expect(production.data.units.gen.burnSeconds).toBe(1);
  await tick();
  expect(colony.data.charge).toBe(24);
  expect(production.data.units.gen.burnSeconds).toBe(0);
  await tick();
  expect(colony.data.charge).toBe(24);
  expect(await production.load()).toBe(true);
  expect(production.data.units.gen.burnSeconds).toBe(0);
});
