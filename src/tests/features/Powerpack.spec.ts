import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { expect, it } from 'vitest';
import { productionPower } from '@/models/machines/TransferFlow';
import { port, wiredSites, type SiteLine } from '@/models/building/SitePlan';
import { automationFlow } from '@/models/machines/AutomationFlow';
import { validRecovery } from '@/models/machines/Recovery';
import { buildUndoIssue } from '@/models/machines/ConstructionHistory';
import { emptyBays } from '@/models/machines/FactoryBays';
import { dispatchFactoryEnergy, previewEnergy } from '@/models/machines/FactoryEnergy';
import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
import {
  advanceProduction,
  newProduction,
  productionItem,
  restoreProduction,
  unitFor,
} from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';

const pack = { id: 'bank', blueprintId: POWERPACK.host };
const sun = { id: 'sun', blueprintId: 'solar_array_01' };
const pump = { id: 'pump', blueprintId: 'water_extractor_01' };
const wire = (from: string, to: string, weight?: number): SiteLine => ({
  id: from + '-' + to,
  from,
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

it('crafts all twelve cells for one stack module at a bootstrap Replicator', () => {
  const state = newProduction();
  const bench = { id: 'bench', blueprintId: 'replicator_01', position: { x: 6, y: 0, z: 0 } };
  const unit = unitFor(state, bench.id);
  unit.stock = { lithium: 12, iron: 12, wire: 24 };
  unit.recipeId = 'craft_battery';
  unit.batches = POWERPACK.cost.Battery;
  for (let n = 0; n < 240; n++) advanceProduction(state, [bench], productionPower({}, 0), {});
  expect(unit.stock).toMatchObject({ battery: 12, lithium: 0, iron: 0, wire: 0 });
  expect(unit.batches).toBe(0);
});

it('commissions an empty base without an installation, preserving undo until charged', () => {
  const state = newProduction();
  expect(powerpackModules()).toBe(1);
  expect(previewEnergy(state, [pack, sun], {}).batteryKw?.get(pack.id)).toBe(-12);
  expect(state.units).toEqual({});
  dispatchFactoryEnergy(state, [pack], {});
  expect(state.units.bank).toMatchObject({ powerpackModules: 1, reserveKwh: 0 });
  expect(buildUndoIssue(state, pack.id)).toBe('');
  dispatchFactoryEnergy(state, [pack, sun, pump], {});
  expect(state.units.bank.reserveKwh).toBeCloseTo(4 / 3600, 10);
  expect(buildUndoIssue(state, pack.id)).toContain('Move');
  const loaded = restoreProduction(JSON.parse(JSON.stringify(state)));
  expect(dispatchFactoryEnergy(loaded, [pack, pump], {}).gridEfficiency).toBeCloseTo(0.5);
  expect(loaded.units.bank.reserveKwh).toBe(0);
});

it.each([1, 2, 3, 4])('limits both directions and stored charge for %i modules', (count) => {
  const state = newProduction();
  const bank = unitFor(state, pack.id);
  bank.powerpackModules = count;
  bank.reserveKwh = 0;
  const generators = Array.from({ length: 12 }, (_, i) => ({ ...sun, id: 's' + i }));
  const loads = Array.from({ length: 16 }, (_, i) => ({ ...pump, id: 'p' + i }));
  const rate = 30 * count;
  const capacity = 120 * count;
  expect(dispatchFactoryEnergy(state, [pack, ...generators], {}).batteryKw?.get(pack.id)).toBe(
    -rate
  );
  expect(bank.reserveKwh).toBeCloseTo(rate / 3600, 10);
  bank.reserveKwh = capacity - 2 / 3600;
  expect(
    dispatchFactoryEnergy(state, [pack, ...generators], {}).batteryKw?.get(pack.id)
  ).toBeCloseTo(-2);
  expect(bank.reserveKwh).toBe(capacity);
  const outage = dispatchFactoryEnergy(state, [pack, ...loads], {});
  expect(outage.batteryKw?.get(pack.id)).toBe(rate);
  expect(outage.gridEfficiency).toBeCloseTo(rate / 128);
  expect(bank.reserveKwh).toBeCloseTo(capacity - rate / 3600, 10);
  dispatchFactoryEnergy(state, [pack, ...loads], { bank: true });
  expect(bank.reserveKwh).toBeCloseTo(capacity - rate / 3600, 10);
});

it('relays generator and battery power through wires without feeding disconnected motors or other banks', () => {
  const state = newProduction();
  const pylon = { id: 'pylon', blueprintId: 'power_pylon_01' };
  const plant = { id: 'plant', blueprintId: 'industrial_factory_01', factoryLayout: 1 as const };
  const sites = [sun, pack, pylon, plant, { ...pack, id: 'empty' }];
  const motor = unitFor(state, 'plant');
  motor.bays = emptyBays();
  motor.bays[0] = { kind: 'mill', recipeId: 'refine_iron_ore', batches: 1, progress: 0 };
  state.lines = [wire('sun', 'bank'), wire('bank', 'pylon'), wire('pylon', 'plant')];
  expect(port('wire', pack.blueprintId, true)).toBe(true);
  expect(port('wire', pack.blueprintId, false)).toBe(true);
  expect(wiredSites(sites, {}, state.lines).has('plant')).toBe(true);
  expect(wiredSites(sites, { sun: true }, state.lines).has('plant')).toBe(false);
  state.lines[2].paused = true;
  const charge = dispatchFactoryEnergy(state, sites, {});
  expect(charge.wireKw?.get('sun-bank')).toBe(12);
  expect(charge.bay('plant', 0)).toBe(false);
  state.lines[2].paused = false;
  const power = dispatchFactoryEnergy(state, sites, { sun: true });
  expect(power.bay('plant', 0)).toBe(true);
  expect(power.wireKw?.get('pylon-plant')).toBe(5);
  const flow = automationFlow({
    sites: sites.map((s) => ({ ...s, position: { x: 0, y: 0, z: 0 } })),
    data: state,
    circuits: new Map(),
    stored: {},
    disabled: { sun: true },
    level: 1,
    efficiency: power.gridEfficiency,
    batteryKw: power.batteryKw,
    wireKw: power.wireKw,
  });
  expect(flow.machines.get('bank')).toMatchObject({ state: 'running', label: 'Supplying 5 kW' });
  expect(flow.lines.get('pylon-plant')).toMatchObject({ state: 'running', label: '5 kW' });
  expect(state.units.bank.reserveKwh).toBeCloseTo(7 / 3600, 10);
  expect(state.units.empty.reserveKwh).toBe(0);
  expect(dispatchFactoryEnergy(state, sites, { sun: true, pylon: true }).bay('plant', 0)).toBe(
    false
  );
  expect(state.units.bank.reserveKwh).toBeCloseTo(7 / 3600, 10);
});

it('respects closed outlets and does not draw from a reserved stack', () => {
  const state = newProduction();
  const sites = [pack, pump, { ...pump, id: 'closed' }];
  Object.assign(unitFor(state, 'bank'), { powerpackModules: 2, reserveKwh: 123 });
  state.lines = [wire('bank', 'pump', 100), wire('bank', 'closed', 0)];
  const power = dispatchFactoryEnergy(state, sites, {});
  expect(power.siteEfficiency?.get('closed')).toBe(0);
  expect(power.siteEfficiency?.get('pump')).toBe(1);
  expect(power.batteryKw?.get('bank')).toBe(8);
  state.recovery = {
    'building:bank': {
      id: 'building:bank',
      buildingId: 'bank',
      blueprintId: pack.blueprintId,
      position: { x: 0, y: 0, z: 0 },
      stock: {},
      phase: 'reserved',
    },
  };
  dispatchFactoryEnergy(state, sites, {});
  expect(state.units.bank.reserveKwh).toBeCloseTo(123 - 8 / 3600, 10);
});

it.each([
  [0, 0],
  [1.2, 0],
  [5, 1],
  [2, Infinity],
  [1, -1],
  [3, 360.001],
  [1, undefined],
])('rejects an invalid stack of %s with %s kWh', (powerpackModules, reserveKwh) => {
  const state = newProduction();
  Object.assign(unitFor(state, 'bank'), { powerpackModules, reserveKwh });
  expect(() => restoreProduction(state)).toThrow(/battery/i);
});

it('validates packed reserves against their module count and host', () => {
  const claim = {
    id: 'building:bank',
    buildingId: 'bank',
    blueprintId: pack.blueprintId,
    position: { x: 0, y: 0, z: 0 },
    phase: 'ready',
    stock: {},
    kit: { paidMaterials: POWERPACK.cost, powerpackModules: 2, reserveKwh: 240 },
  };
  expect(validRecovery(claim)).toBe(true);
  expect(validRecovery({ ...claim, blueprintId: 'power_pylon_01' })).toBe(false);
  expect(validRecovery({ ...claim, kit: { ...claim.kit, reserveKwh: 241 } })).toBe(false);
  expect(validRecovery({ ...claim, kit: { ...claim.kit, powerpackModules: 5 } })).toBe(false);
});

it('ticks a standalone stack, pays from inventory and Storage once, and rejects a fifth module', async () => {
  setActivePinia(createPinia());
  const player = 'powerpack-test';
  usePlayerStore().setPlayerId(player);
  const inventory = useInventoryStore(),
    production = useProductionStore();
  await inventory.initializeInventory(player);
  const buildings = useBuildingStore();
  buildings.placedBuildings = [pack, sun].map((site, i) => ({
    ...site,
    placedByPlayerId: player,
    position: { x: i * 8, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  }));
  expect(await production.load()).toBe(true);
  expect(useMachineStore().powerGridStats.netPowerKw).toBe(0);
  expect(production.data.units.bank).toBeUndefined();
  await production.tick();
  expect(production.data.units.bank.reserveKwh).toBeCloseTo(12 / 3600, 10);
  buildings.placedBuildings.push({
    ...buildings.placedBuildings[0],
    id: 'depot',
    blueprintId: 'storage_depot_01',
  });
  await inventory.addItem(player, productionItem('battery', 3));
  expect(await production.addPowerpackModule(pack.id)).toBe(false);
  expect(inventory.items[0].quantity).toBe(3);
  expect(
    await production.transact(({ production }) => {
      unitFor(production, 'depot').stock = { battery: 45, aluminium: 32, iron: 24 };
      return '';
    }),
    production.message
  ).toBe(true);
  expect(await production.addPowerpackModule(sun.id)).toBe(false);
  const add = () => production.addPowerpackModule(pack.id);
  expect(await Promise.all([add(), add()]), production.message).toEqual([true, false]);
  expect(inventory.items).toHaveLength(0);
  expect(production.data.units.depot.stock).toEqual({ battery: 36, aluminium: 24, iron: 18 });
  expect(await add()).toBe(true);
  expect(await add()).toBe(true);
  expect(await add()).toBe(false);
  expect(await production.load()).toBe(true);
  expect(production.data.units.depot.stock).toEqual({ battery: 12, aluminium: 8, iron: 6 });
  expect(production.data.units.bank.powerpackModules).toBe(4);
  expect(production.data.units.bank.reserveKwh).toBeCloseTo(12 / 3600, 10);
});
