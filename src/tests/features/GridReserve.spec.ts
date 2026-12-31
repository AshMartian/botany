import 'fake-indexeddb/auto';
import { buildUndoIssue } from '@/models/machines/ConstructionHistory';
import { planProcessorOrders } from '@/models/machines/ProcessorPlanning';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { usePlayerStore } from '@/stores/playerStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { expect, it } from 'vitest';
import type { SiteLine } from '@/models/building/SitePlan';
import { emptyBays } from '@/models/machines/FactoryBays';
import {
  dispatchFactoryEnergy,
  GRID_BATTERY,
  hasGridBattery,
  previewEnergy,
} from '@/models/machines/FactoryEnergy';
import {
  newProduction,
  productionItem,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';

const sun = { id: 'sun', blueprintId: 'solar_array_01' };
const pump = { id: 'pump', blueprintId: 'water_extractor_01' };
const bank = { id: 'bank', blueprintId: 'power_pylon_01' };
const second = { ...bank, id: 'second' };
const wire = (to: string, weight?: number): SiteLine => ({
  id: 'feed-' + to,
  from: bank.id,
  to,
  kind: 'wire',
  sections: 1,
  bends: [],
  item: 'iron',
  reserve: 0,
  paused: false,
  fast: false,
  progress: 0,
  split: weight === undefined ? undefined : { weight, priority: 1 },
});

it('splits only the remaining 4 kW of solar across banks and never borrows for charging', () => {
  const state = newProduction();
  const a = unitFor(state, bank.id),
    b = unitFor(state, second.id);
  expect(hasGridBattery(restoreProduction(state))).toBe(false);
  a.reserveKwh = 1 - 1 / 3600;
  b.reserveKwh = 0;
  const sites = [sun, pump, second, bank];
  const snapshot = JSON.stringify(state);
  for (let i = 0; i < 3; i++) {
    const forecast = previewEnergy(state, sites, {});
    expect(forecast.batteryKw?.get(bank.id)).toBeCloseTo(-1);
    expect(forecast.batteryKw?.get(second.id)).toBeCloseTo(-3);
  }
  expect(JSON.stringify(state)).toBe(snapshot);
  dispatchFactoryEnergy(state, sites, {});
  expect(a.reserveKwh).toBe(1);
  expect(b.reserveKwh).toBeCloseTo(3 / 3600, 10);
  const loaded = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(hasGridBattery(loaded)).toBe(true);
  dispatchFactoryEnergy(loaded, sites, { sun: true, bank: true, second: true });
  expect(loaded.units).toEqual(state.units);
  const outage = dispatchFactoryEnergy(loaded, sites, { sun: true });
  expect(outage.gridEfficiency).toBe(1);
  expect(outage.batteryKw?.get(bank.id)).toBe(8);
  expect(loaded.units.bank.reserveKwh).toBeCloseTo(1 - 8 / 3600, 10);
  expect(loaded.units.second.reserveKwh).toBe(b.reserveKwh);
});

it('limits discharge to 12 kW, scales the last fraction of a second and stops at zero', () => {
  const state = newProduction();
  const unit = unitFor(state, bank.id);
  unit.reserveKwh = 16 / 3600;
  const step = () => dispatchFactoryEnergy(state, [bank, pump, { ...pump, id: 'pump2' }], {});
  expect(step().gridEfficiency).toBeCloseTo(12 / 16);
  expect(step().gridEfficiency).toBeCloseTo(4 / 16);
  expect(step().gridEfficiency).toBe(0);
  expect(unit.reserveKwh).toBe(0);
});

it('powers wired motors after their own pack is spent and respects a cut cable', () => {
  const state = newProduction();
  const factory = { id: 'plant', blueprintId: 'industrial_factory_01', factoryLayout: 1 as const };
  const unit = unitFor(state, factory.id);
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', batches: 1, progress: 0, recipeId: 'refine_iron_ore' };
  const reserve = unitFor(state, bank.id);
  reserve.reserveKwh = 1;
  state.lines = [wire(factory.id)];
  const step = () => dispatchFactoryEnergy(state, [bank, factory], {});
  expect(step().bay(factory.id, 0)).toBe(true);
  expect(unit.meter?.drawKw).toBe(5);
  expect(unit.meter?.chargeKwh).toBe(0);
  expect(reserve.reserveKwh).toBeCloseTo(1 - 5 / 3600, 10);
  unit.meter!.chargeKwh = 5 / 3600;
  expect(step().bay(factory.id, 0)).toBe(true);
  state.lines[0].paused = true;
  expect(step().bay(factory.id, 0)).toBe(false);
  expect(reserve.reserveKwh).toBeCloseTo(1 - 5 / 3600, 10);
});

it('honours a closed fork when a bank alone supplies the wired loads', () => {
  const state = newProduction();
  unitFor(state, bank.id).reserveKwh = 1;
  state.lines = [wire('pump', 100), wire('closed', 0)];
  const power = dispatchFactoryEnergy(state, [bank, pump, { ...pump, id: 'closed' }], {});
  expect(power.siteEfficiency?.get('closed')).toBe(0);
  expect(power.siteEfficiency?.get('pump')).toBe(1);
  expect(power.wireKw?.get('feed-pump')).toBe(8);
  expect(power.batteryKw?.get('bank')).toBe(8);
});

it.each([-1, NaN, Infinity, GRID_BATTERY.capacityKwh + 0.001])(
  'rejects invalid stored energy %s',
  (charge) => {
    const state = newProduction();
    unitFor(state, bank.id).reserveKwh = charge;
    expect(() => restoreProduction(state)).toThrow(/battery/i);
  }
);

it('pays once for an empty pylon bank, charges without a factory and restores the stored energy', async () => {
  setActivePinia(createPinia());
  const player = 'grid-reserve-test';
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore(),
    production = useProductionStore();
  await inventory.initializeInventory(player);
  useBuildingStore().placedBuildings = [bank, sun].map((site, i) => ({
    ...site,
    placedByPlayerId: player,
    position: { x: i * 8, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  }));
  expect(await production.load()).toBe(true);
  await inventory.addItem(player, productionItem('wire', 2));
  await inventory.addItem(player, productionItem('iron'));
  expect(await production.installBattery(bank.id)).toBe(false);
  await inventory.addItem(player, productionItem('lithium'));
  expect(await production.installBattery(sun.id)).toBe(false);
  expect(await production.installBattery(bank.id), production.message).toBe(true);
  expect(inventory.items).toHaveLength(0);
  expect(production.data.units.bank.reserveKwh).toBe(0);
  expect(buildUndoIssue(production.data, bank.id)).toContain('Move');
  expect(await production.installBattery(bank.id)).toBe(false);
  expect(useMachineStore().powerGridStats.netPowerKw).toBe(0);
  expect(production.data.units.bank.reserveKwh).toBe(0);
  await production.tick();
  expect(production.data.units.bank.reserveKwh).toBeCloseTo(12 / 3600, 10);
  expect(await production.load()).toBe(true);
  expect(production.data.units.bank.reserveKwh).toBeCloseTo(12 / 3600, 10);
});

it('plans just the lithium batch when its co-product covers the iron cost, even in ore-only mode', () => {
  const state = newProduction();
  unitFor(state, 'mill').refinery = { goal: 'iron', auto: true, allowRegolith: false };
  const plan = planProcessorOrders(
    GRID_BATTERY.cost,
    { wire: 2, water: 3, regolith: 45 },
    state,
    [{ ...pump, id: 'mill', blueprintId: 'refinery_01', position: { x: 0, y: 0, z: 0 } }],
    1
  );
  expect(plan.issues).toEqual([]);
  expect(plan.planned).toMatchObject([{ id: 'mill', recipeId: 'recover_lithium', batches: 1 }]);
});
