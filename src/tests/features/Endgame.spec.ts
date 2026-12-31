import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useTransitStore } from '@/stores/transitStore';
import { FrozenCO2, Water } from '@/models/inventory/items';
import {
  advanceProduction,
  unitFor,
  newProduction,
  restoreProduction,
  bufferCapacity,
} from '@/models/machines/Production';
import { pantryCapacity } from '@/models/machines/Irrigation';
import { readiness } from '@/stores/colonyStore';

const player = 'endgame';
const sites = [
  'industrial_factory',
  'residential_tower',
  'mycelium_dome',
  'wind_turbine',
  'wind_turbine',
  'wind_turbine',
].map((name, i) => ({
  id: String(i),
  blueprintId: name + '_01',
  position: { x: 30 * i, y: 0, z: 0 },
  placedByPlayerId: player,
  rotation: { x: 0, y: 0, z: 0, w: 1 },
}));
beforeEach(async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().selfPlayerId = player;
  useBuildingStore().placedBuildings = sites;
  await useInventoryStore().initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  db.close();
});
it('pays once per launch, rejects unpaid or unpowered launches and reloads durable fuel', async () => {
  const inventory = useInventoryStore(),
    production = useProductionStore(),
    transit = useTransitStore();
  expect(await production.load()).toBe(true);
  expect(await transit.refuel('0')).toBe(false);
  await inventory.addItem(player, new FrozenCO2());
  await inventory.addItem(player, new Water(2));
  expect(await transit.refuel('0'), production.message).toBe(true);
  expect(transit.fuel).toBe(8);
  expect(inventory.items).toEqual([]);
  expect(await transit.burn('held')).toBe(false);
  expect(await transit.toggle('0')).toBe(true);
  expect(await Promise.all([transit.burn('one'), transit.burn('one')])).toEqual([true, false]);
  useMachineStore().disabledBuildingIds['0'] = true;
  expect(await transit.burn('two')).toBe(false);
  production.$reset();
  expect(await production.load()).toBe(true);
  expect(production.data.flightDeck).toMatchObject({ fuel: 7, flights: 1, dispatch: true });
  delete useMachineStore().disabledBuildingIds['0'];
  for (let i = 0; i < 7; i++) expect(await transit.burn('trip-' + i)).toBe(true);
  expect(await transit.burn('empty')).toBe(false);
  expect(transit.fuel).toBe(0);
  expect(() =>
    restoreProduction({ ...newProduction(), flightDeck: { fuel: -1, flights: 0, dispatch: true } })
  ).toThrow();
});
it('processes only paid, powered batches with the extended buffer', () => {
  const state = newProduction();
  const unit = unitFor(state, '0');
  Object.assign(unit, { recipeId: 'refine_iron', batches: 2, stock: { regolith: 15, water: 1 } });
  expect(bufferCapacity('industrial_factory_01')).toBe(192);
  for (let i = 0; i < 21; i++) advanceProduction(state, sites, () => 0, {});
  expect(unit.progress).toBe(0);
  for (let i = 0; i < 41; i++) advanceProduction(state, sites, () => 1, {});
  expect(unit.stock).toMatchObject({ iron: 1, regolith: 0, water: 0 });
  expect(unit.batches).toBe(1);
});
it('only counts enabled services and keeps the starter food limit', () => {
  expect(pantryCapacity([])).toBe(24);
  expect(pantryCapacity(sites)).toBe(72);
  expect(readiness(sites, {}, {}, 0, 1)).toMatchObject({ homes: 4, jobs: 8, recreation: 24 });
  expect(readiness(sites, { 0: true, 1: true, 2: true }, {}, 0, 1)).toMatchObject({
    homes: 0,
    jobs: 0,
    recreation: 0,
  });
});

it('pays for gas production, pipes batches to the flight deck and spends stored gases once', async () => {
  const production = useProductionStore(),
    transit = useTransitStore();
  expect(await production.load()).toBe(true);
  // Start one turbine short. Unwired processors can now run on their own RTGs.
  const gasSites = [
    ...sites.slice(0, -1),
    ...['o', 'h', 'm'].map((id) => ({ ...sites[0], id, blueprintId: 'replicator_01' })),
  ];
  useBuildingStore().placedBuildings = gasSites;
  expect(
    await production.transact(({ production: state }) => {
      Object.assign(unitFor(state, 'h'), {
        stock: { water: 1 },
        recipeId: 'capture_hydrogen',
        batches: 1,
      });
      Object.assign(unitFor(state, 'o'), {
        stock: { water: 1 },
        recipeId: 'capture_oxygen',
        batches: 1,
      });
      Object.assign(unitFor(state, 'm'), {
        stock: { frozen_co2: 1 },
        recipeId: 'synthesize_methane',
        batches: 1,
      });
      state.lines = [
        ['o', '0', 'oxygen'],
        ['h', 'm', 'hydrogen'],
        ['m', '0', 'methane'],
      ].map(([from, to, item]) => ({
        id: from + to,
        from,
        to,
        item,
        kind: 'pipe',
        reserve: 0,
        progress: 0,
        bends: [],
        sections: 1,
        fast: false,
        paused: false,
      }));
      for (let n = 0; n < 60; n++) advanceProduction(state, gasSites, () => 1, {});
      return '';
    })
  ).toBe(true);
  expect(production.data.units['0'].stock).toMatchObject({ oxygen: 2, methane: 1 });
  expect(production.data.units.m.stock).toMatchObject({ hydrogen: 0, frozen_co2: 0 });
  expect(await transit.refuelGas('0')).toBe(false);
  expect(production.message).toMatch(/fully powered/);
  expect(production.data.units['0'].stock).toMatchObject({ oxygen: 2, methane: 1 });
  useBuildingStore().placedBuildings.push({ ...sites[3], id: 'extra-wind' });
  expect(await transit.refuelGas('0'), production.message).toBe(true);
  expect(await transit.refuelGas('0')).toBe(false);
  await production.load();
  expect(transit.fuel).toBe(8);
  expect(production.data.units['0'].stock).toMatchObject({ oxygen: 0, methane: 0 });
});
