import { requestedLight } from '@/models/machines/GrowLights';
import { growLightLevel, lightingReading } from '@/stores/growLights';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { expect, it } from 'vitest';
import { bindClimate, SOL_SECONDS } from '@/models/MarsClimate';
import { PLANET_HEIGHT, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { newProduction, unitFor } from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';

import { freshStorage } from '../persistence/gameStorage';

freshStorage();
const site = (id: string, blueprintId: string, x = 0) => ({
  id,
  blueprintId,
  globalPosition: { x, y: 0, z: PLANET_HEIGHT / 2 },
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'lamp-grid',
});
const pack = site('bank','powerpack_01');
const farm = site('farm', 'hydroponics_01');
const west = site('west', 'hydroponics_01', PLANET_WIDTH / 2);

it('meters each local lamp on the live tick and budgets for full light overnight', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(farm.placedByPlayerId);
  await useInventoryStore().initializeInventory(farm.placedByPlayerId);
  const production = useProductionStore(),
    machines = useMachineStore();
  useBuildingStore().placedBuildings = [farm, west, pack];
  await production.load();
  expect(
    await production.transact(({ production }) => {
      const bank = unitFor(production, pack.id);
      bank.reserveKwh = 1;
      bank.powerpackModules = 1;
      return 'Charged';
    })
  ).toBe(true);
  const clock = ref(SOL_SECONDS / 12);
  const clear = bindClimate({
    clock: () => clock.value,
    landing: () => farm.globalPosition,
    observer: () => west.globalPosition,
    dustFactor: () => 0,
    channel: () => {
      throw Error('Indoor light should not sample terrain');
    },
  });
  try {
    expect(growLightLevel(farm.id)).toBe(0);
    expect(lightingReading(farm.id).label).toBe('Daylight');
    expect(growLightLevel(west.id)).toBe(1);
    expect(machines.powerDispatch.demandKw).toBe(6);
    expect(machines.gridReserve.seconds).toBe(450);
    await production.tick();
    expect(production.data.units.bank.reserveKwh).toBeCloseTo(1 - 6 / 3600, 10);
    clock.value += SOL_SECONDS / 2;
    expect(growLightLevel(farm.id)).toBe(1);
    expect(lightingReading(farm.id).label).toContain('100%');
    expect(growLightLevel(west.id)).toBe(0);
    expect(await machines.toggleMachineEnabled(farm.id, false)).toBe(true);
    expect(growLightLevel(farm.id)).toBe(0);
    expect(machines.powerDispatch.demandKw).toBe(2);
    expect(lightingReading(farm.id).power).toBe('0 kW');
    await production.tick();
    await production.load();
    expect(production.data.units.bank.reserveKwh).toBeCloseTo(1 - 8 / 3600, 10);
    expect(await machines.toggleMachineEnabled(pack.id, false)).toBe(true);
    expect(lightingReading(west.id)).toMatchObject({ label: 'No power', power: '0 / 2 kW' });
  } finally {
    clear();
  }
});
it('dims fixtures through twilight and brownouts without changing the maximum night rating', () => {
  const data = newProduction();
  const levels = new Map([['farm', requestedLight(0.25)]]);
  const sun = site('solar', 'solar_array_01');
  const simulate = (power: number) =>
    dispatchFactoryEnergy(data, [farm, sun], {}, new Map([['solar', power / 12]]), levels);
  expect(simulate(3).growLights.get(farm.id)).toEqual({ level: 0.5, demandKw: 3 });
  expect(simulate(1.5).growLights.get(farm.id)?.level).toBe(0.25);
  expect(simulate(0).growLights.get(farm.id)?.level).toBe(0);
  levels.set('farm', requestedLight(0));
  expect(simulate(4).demandKw).toBe(4);
  const homes = ['mycelium_dome_01', 'habitat_dome_01', 'residential_tower_01'].map((x) =>
    site(x, x)
  );
  const empty = dispatchFactoryEnergy(
    data,
    homes,
    {},
    undefined,
    new Map(homes.map((h) => [h.id, 0]))
  );
  expect(empty.nightLightingKw).toBe(3.5);
  expect(empty.demandKw + empty.nightLightingKw).toBe(32);
});
