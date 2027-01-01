import { newSoyTray } from '@/models/biology/Soy';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { ref } from 'vue';
import { expect, it } from 'vitest';
import { bindClimate, SOL_SECONDS } from '@/models/MarsClimate';
import { PLANET_HEIGHT, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { FLOODLIGHT, floodlightSettings } from '@/models/building/FloodlightSpec';
import {
  activeHours,
  inActiveHours,
  overlapsNight,
  runDuringActiveHours,
} from '@/models/machines/ActiveHours';
import { floodlightTarget } from '@/models/machines/GrowLights';
import { unitFor } from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { freshStorage, seedSites } from '../persistence/gameStorage';

freshStorage();
const night = { startHour: 18, endHour: 6 };
const day = { startHour: 6, endHour: 18 };
const site = (id: string, blueprintId: string, x = 0) => ({
  id,
  blueprintId,
  globalPosition: { x, y: 0, z: PLANET_HEIGHT / 2 },
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'lighting',
});

it('handles solar hour boundaries and keeps manual overrides through failed ticks', () => {
  for (const hour of [0, 5.99, 18, 23.99]) {
    expect(inActiveHours(night, hour)).toBe(true);
    expect(inActiveHours(day, hour)).toBe(false);
  }
  for (const hour of [6, 12, 17.99]) {
    expect(inActiveHours(night, hour)).toBe(false);
    expect(inActiveHours(day, hour)).toBe(true);
    expect(inActiveHours({ startHour: 12, endHour: 12 }, hour)).toBe(true);
  }
  expect(activeHours({ startHour: -1, endHour: 26 })).toEqual({ startHour: 0, endHour: 23 });
  expect(overlapsNight(day, 12)).toBe(false);
  expect(overlapsNight(night, 12)).toBe(true);
  expect(overlapsNight(day, 13)).toBe(true);
  const data = { disabled: { farm: true } };
  expect(() =>
    runDuringActiveHours(data, new Set(['lamp']), () => {
      expect(data.disabled).toEqual({ farm: true, lamp: true });
      throw Error('rollback');
    })
  ).toThrow('rollback');
  expect(data.disabled).toEqual({ farm: true });
});

it('normalizes old or invalid settings and dims the configured level at twilight', () => {
  expect(floodlightSettings()).toMatchObject({
    color: '#FFE1B5',
    yaw: 0,
    strength: 1,
    mode: 'auto',
  });
  expect(floodlightSettings().tilt).toBeCloseTo(36.87);
  expect(floodlightSettings({ color: 'invalid', strength: -1, yaw: 400, tilt: 90 })).toMatchObject({
    color: '#FFE1B5',
    strength: 0,
    yaw: 180,
    tilt: 65,
  });
  expect(floodlightTarget({ strength: 0.4 }, { solarFactor: 0.09 })).toBeCloseTo(0.2);
  expect(floodlightTarget({ mode: 'on', strength: 0.4 }, { solarFactor: 1 })).toBe(0.4);
  expect(floodlightTarget({ mode: 'off' }, { solarFactor: 0 })).toBe(0);
});

it('persists schedules and lamp controls, gates live jobs and meters only operating loads', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('lighting');
  await useInventoryStore().initializeInventory('lighting');
  const production = useProductionStore(),
    buildings = useBuildingStore(),
    machines = useMachineStore();
  const lamp = site('post', FLOODLIGHT.id);
  const press = site('press', 'replicator_01', PLANET_WIDTH / 2);
  await seedSites([lamp, press, site('bank', 'powerpack_01')]);
  await buildings.initializeBuildingStore();
  await production.load();
  expect(
    await production.transact(({ production }) => {
      Object.assign(unitFor(production, 'bank'), { reserveKwh: 1, powerpackModules: 1 });
      Object.assign(unitFor(production, 'press'), {
        stock: { iron: 4 },
        progress: 1,
        batches: 2,
        recipeId: 'craft_wire',
      });
      return 'Charged';
    })
  ).toBe(true);
  const lens = floodlightSettings({
    color: '#55ff66',
    strength: 0.4,
    mode: 'on',
    tilt: 45,
    yaw: 90,
  });
  expect(await buildings.configureFloodlight('press', lens)).toBe(false);
  expect(await buildings.configureFloodlight('post', lens)).toBe(true);
  expect(await buildings.configureActiveHours('post', day)).toBe(true);
  expect(await buildings.configureActiveHours('press', day)).toBe(true);
  await buildings.initializeBuildingStore();
  expect(buildings.sitesById.get('post')).toMatchObject({ floodlight: lens, activeHours: day });
  const clock = ref(SOL_SECONDS / 12);
  const clear = bindClimate({
    clock: () => clock.value,
    landing: () => lamp.globalPosition,
    observer: () => press.globalPosition,
    dustFactor: () => 0,
    channel: () => {
      throw Error('Schedule should not sample terrain');
    },
  });
  try {
    expect(machines.scheduledOff.has('press')).toBe(true);
    expect(machines.powerDispatch.growLights.get('post')).toMatchObject({
      level: 0.4,
      demandKw: 0.12,
    });
    await production.tick();
    expect(production.data.units.press).toMatchObject({ progress: 1, batches: 2 });
    expect(production.data.units.bank.reserveKwh).toBeCloseTo(1 - 0.12 / 3600, 10);
    expect(machines.manuallyDisabled.press).toBeFalsy();
    clock.value += SOL_SECONDS / 2;
    expect(machines.scheduledOff.has('post')).toBe(true);
    expect(machines.powerDispatch.growLights.has('post')).toBe(false);
    await production.tick();
    expect(production.data.units.press.progress).toBeGreaterThan(1);
    expect(await machines.toggleMachineEnabled('post', false)).toBe(true);
    expect(await buildings.configureActiveHours('post')).toBe(true);
    await buildings.initializeBuildingStore();
    expect(buildings.sitesById.get('post')?.activeHours).toBeUndefined();
    expect(buildings.sitesById.get('post')?.floodlight).toEqual(lens);
    expect(machines.scheduledOff.has('post')).toBe(false);
    expect(machines.isMachineEnabled('post')).toBe(false);
  } finally {
    clear();
  }
});

it('ages warm food and holds the harvester off shift without flipping manual switches', async () => {
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('lighting');
  await useInventoryStore().initializeInventory('lighting');
  const production = useProductionStore();
  const buildings = useBuildingStore();
  const machines = useMachineStore();
  const garden = site('farm', 'hydroponics_01');
  const chest = site('cold', 'freezer_01');
  await seedSites([garden, chest, site('bank', 'powerpack_01')]);
  await buildings.initializeBuildingStore();
  await production.load();
  expect(
    await production.transact(({ production }) => {
      Object.assign(unitFor(production, 'bank'), { reserveKwh: 1, powerpackModules: 1 });
      unitFor(production, 'cold').stock.food = 1;
      production.soy = { farm: { ...newSoyTray(14), progress: 29 } };
      return 'Ready';
    })
  ).toBe(true);
  for (const id of ['farm', 'cold'])
    expect(await buildings.configureActiveHours(id, day)).toBe(true);
  const clock = ref((SOL_SECONDS * 7) / 12);
  const clear = bindClimate({
    clock: () => clock.value,
    landing: () => garden.globalPosition,
    observer: () => garden.globalPosition,
    dustFactor: () => 0,
    channel: () => {
      throw Error('Unexpected terrain query');
    },
  });
  const water = new Map([
    [
      'farm',
      {
        litresPerMinute: 1,
        clients: 1,
        links: [],
        status: 'Irrigating' as const,
        storedDelta: 0,
        drawn: 0,
      },
    ],
  ]);
  try {
    expect(machines.scheduledOff.has('farm')).toBe(true);
    await production.tick(undefined, water);
    expect(production.data.soy?.farm.harvests).toBe(0);
    expect(production.data.units.cold.foodAges).toEqual({ 1: 1 });
    expect(machines.manuallyDisabled.farm).toBeFalsy();
    expect(machines.manuallyDisabled.cold).toBeFalsy();
    clock.value += SOL_SECONDS / 2;
    await production.tick(undefined, water);
    expect(production.data.soy?.farm.harvests).toBe(1);
    expect(production.data.units.cold.foodAges).toEqual({ 1: 1 });
    expect(production.data.units.cold.status).toBe('Frozen');
  } finally {
    clear();
  }
});
