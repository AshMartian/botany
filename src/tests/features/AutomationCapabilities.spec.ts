import 'fake-indexeddb/auto';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { Vector3 } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import { AutomationCapability } from '@/models/machines/AutomationSDK';
import { MachineRegistry } from '@/models/machines/MachineSDK';
import { quoteLine, port, type SiteLine } from '@/models/building/SitePlan';
import { newProduction, unitFor, advanceProduction, restoreProduction, type ProductionSite, type ProductionState, type ProductionUnit } from '@/models/machines/Production';
import { scheduleOrders } from '@/models/machines/ProcessorQueue';
import { useSitePlanStore } from '@/stores/sitePlanStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';

const site = (id: string, blueprintId: string, x: number, z = 0): ProductionSite => ({ id, blueprintId, position: { x, y: 0, z } });
const belt = (from: string, to: string): SiteLine => ({ id: from + to, from, to, kind: 'belt', item: 'iron', auto: true, reserve: 0, paused: false, fast: false, sections: 2, bends: [], progress: 0 });

it('routes a shared mixed store to different jobs, adapts to queue changes, idle and disabled receivers', () => {
  const stores = site('store', 'storage_depot_01', 0);
  const wire = site('wire', 'replicator_01', 10);
  const wafers = site('wafers', 'replicator_01', 20);
  const sites = [stores, wire, wafers];
  let state = newProduction();
  unitFor(state, 'store').stock = { iron: 6, silicon: 4, regolith: 8 };
  Object.assign(unitFor(state, 'wire'), { recipeId: 'craft_wire', batches: 1 });
  Object.assign(unitFor(state, 'wafers'), { recipeId: 'craft_silicon_wafer', batches: 1 });
  state.lines = [belt('store', 'wire'), belt('store', 'wafers')];
  const tick = (disabled = '') => advanceProduction(state, sites, (s) => s.id === disabled ? 0 : 1, {});
  for (let i = 0; i < 8; i++) { if (i === 5) state = restoreProduction(JSON.parse(JSON.stringify(state))); tick(); }
  expect(state.units.wire.stock).toMatchObject({ iron: 2 });
  expect(state.units.wafers.stock).toMatchObject({ silicon: 2 });
  expect(state.units.wire.stock.regolith ?? 0).toBe(0);
  expect(state.units.wafers.stock.iron ?? 0).toBe(0);
  expect(state.units.store.stock).toEqual({ iron: 4, silicon: 2, regolith: 8 });
  // Replace one queue with a different recipe. The active batch alone owns demand.
  scheduleOrders(state.units.wire, [{ recipeId: 'craft_rotor_blade', batches: 1 }]);
  for (let i = 0; i < 12; i++) tick('wafers');
  expect(state.units.wire.stock.regolith).toBe(2);
  expect(state.units.wafers.stock).toMatchObject({ silicon: 2 });
  expect(state.units.store.stock.regolith).toBe(6);
  scheduleOrders(state.units.wire, []);
  const before = { ...state.units.store.stock };
  for (let i = 0; i < 8; i++) tick('wafers');
  expect(state.units.store.stock).toEqual(before);
});

it('settles competing arrivals only up to one active batch and leaves full receivers untouched', () => {
  const sites = [site('a', 'storage_depot_01', 0), site('b', 'storage_depot_01', 0, 10), site('dest', 'replicator_01', 10)];
  const state = newProduction();
  unitFor(state, 'a').stock = { iron: 4 };
  unitFor(state, 'b').stock = { iron: 4 };
  Object.assign(unitFor(state, 'dest'), { recipeId: 'craft_wire', batches: 1 });
  state.lines = [belt('a', 'dest'), belt('b', 'dest')];
  for (let i = 0; i < 8; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.units.dest.stock.iron).toBe(2);
  expect(state.units.a.stock.iron + state.units.b.stock.iron).toBe(6);
  state.units.dest.stock = { regolith: 64 };
  const before = state.units.a.stock.iron + state.units.b.stock.iron;
  for (let i = 0; i < 8; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.units.a.stock.iron + state.units.b.stock.iron).toBe(before);
});

it('prevents a long later queue from filling the only space needed by the active batch', () => {
  const sites = [site('store', 'storage_depot_01', 0), site('dest', 'replicator_01', 10)];
  const state = newProduction();
  unitFor(state, 'store').stock = { iron: 90, silicon: 2 };
  Object.assign(unitFor(state, 'dest'), { stock: { regolith: 62 }, recipeId: 'craft_silicon_wafer', batches: 1,
    upcoming: [{ recipeId: 'craft_wire', batches: 40 }] });
  state.lines = [belt('store', 'dest')];
  for (let i = 0; i < 30; i++) advanceProduction(state, sites, () => 1, {});
  expect(state.completed.craft_silicon_wafer).toBe(1);
  expect(state.units.dest.stock.silicon_wafer).toBe(2);
  expect(state.units.dest.stock.iron ?? 0).toBe(0);
  expect(state.units.store.stock.iron).toBe(90);
});

it('registers a previously unknown capability and uses normal quote, commit, tick and reload', async () => {
  class TestSource extends AutomationCapability {
    outputs() { return ['wire']; }
    accepts() { return false; }
    requested() { return 0; }
    exportable(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) { return item === 'wire' ? unit?.stock.wire ?? 0 : 0; }
  }
  class TestReceiver extends AutomationCapability {
    outputs() { return []; }
    accepts(item: string) { return item === 'wire'; }
    requested(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) { return item === 'wire' ? Math.max(0, 1 - (unit?.stock.wire ?? 0)) : 0; }
    exportable() { return 0; }
  }
  const sourceId = 'test_source_capability', destId = 'test_receiver_capability';
  const definition = (blueprintId: string, automation: AutomationCapability) => ({
    blueprintId, title: blueprintId, subtitle: '', category: 'colony', ports: [{ id: 'item', label: 'Item', type: 'item' as const, direction: 'bidirectional' as const }], widgets: [], automation,
  });
  MachineRegistry.register(definition(sourceId, new TestSource()));
  MachineRegistry.register(definition(destId, new TestReceiver()));
  const noItemPort = 'test_no_item_port';
  MachineRegistry.register({ ...definition(noItemPort, new TestSource()), ports: [{ id: 'power', label: 'Power', type: 'power', direction: 'in' }] });
  try {
    setActivePinia(createPinia());
    WorldManager.setGlobalPlayerPosition(Vector3.Zero());
    usePlayerStore().setPlayerId('capability-test');
    await useInventoryStore().initializeInventory('capability-test');
    const db = await openDB('game-inventory');
    await db.delete('player-inventories', 'terraform-production-v1');
    db.close();
    const source = site('source', sourceId, 0), dest = site('dest', destId, 14), store = site('store', 'storage_depot_01', 0, 14), wind = site('wind', 'wind_turbine_01', -14);
    useBuildingStore().placedBuildings = [source, dest, store, wind].map((s) => ({ ...s, rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'capability-test' }));
    const p = useProductionStore(), plan = useSitePlanStore();
    await p.load();
    await p.transact(({ production }) => { unitFor(production, 'source').stock = { wire: 2, regolith: 5 }; unitFor(production, 'store').stock = { iron: 20, wire: 20 }; return ''; });
    const run = belt('source', 'dest');
    expect(port('belt', noItemPort, true)).toBe(false);
    expect(port('belt', noItemPort, false)).toBe(false);
    expect(port('belt', sourceId, true)).toBe(true);
    expect(port('belt', destId, false)).toBe(true);
    expect(MachineRegistry.getAutomation(sourceId)).toBeInstanceOf(TestSource);
    expect(quoteLine(run, [source, dest, store, wind], []).issue).toBe('');
    expect(await plan.commitLine(run), plan.message).toBe(true);
    // Remove the funding depot: only custom endpoints and their power source remain.
    useBuildingStore().placedBuildings = useBuildingStore().placedBuildings.filter((s) => s.id !== 'store');
    for (let i = 0; i < 8; i++) await p.tick();
    expect(p.data.units.dest.stock.wire).toBe(1);
    expect(p.data.units.source.stock).toMatchObject({ wire: 1, regolith: 5 });
    expect(await p.load()).toBe(true);
    expect(p.data.units.dest.stock.wire).toBe(1);
  } finally {
    MachineRegistry.unregister(sourceId);
    MachineRegistry.unregister(destId);
    MachineRegistry.unregister(noItemPort);
  }
});

it('refills a repeating Replicator one batch at a time across reload without importing junk', () => {
  const sites = [site('store', 'storage_depot_01', 0), site('repeat', 'replicator_01', 10)];
  let state = newProduction();
  unitFor(state, 'store').stock = { iron: 4, regolith: 9 };
  unitFor(state, 'repeat').repeatRecipe = 'craft_wire';
  state.lines = [belt('store', 'repeat')];
  for (let i = 0; i < 65; i++) {
    if (i === 24) state = restoreProduction(JSON.parse(JSON.stringify(state)));
    advanceProduction(state, sites, () => 1, {});
    expect(state.units.repeat.stock.regolith ?? 0).toBe(0);
  }
  expect(state.completed.craft_wire).toBe(2);
  expect(state.units.repeat.stock.wire).toBe(6);
  expect(state.units.store.stock).toEqual({ iron: 0, regolith: 9 });
});

it('restores independently registered capabilities when definitions are replaced or removed', async () => {
  const { AutomationRegistry } = await import('@/models/machines/AutomationSDK');
  class Example extends AutomationCapability {
    constructor(readonly name: string) { super(); }
    outputs() { return [this.name]; }
    accepts() { return true; }
    requested() { return 1; }
    exportable() { return 1; }
  }
  const id = 'test_replacement_capability', base = new Example('base'), override = new Example('override');
  const definition = { blueprintId: id, title: id, subtitle: '', category: 'colony', ports: [], widgets: [] };
  AutomationRegistry.register(id, base);
  try {
    MachineRegistry.register({ ...definition, automation: override });
    expect(MachineRegistry.getAutomation(id)).toBe(override);
    MachineRegistry.register(definition);
    expect(MachineRegistry.getAutomation(id)).toBe(base);
    MachineRegistry.register({ ...definition, automation: override });
    expect(MachineRegistry.unregister(id)).toBe(true);
    expect(MachineRegistry.getAutomation(id)).toBe(base);
  } finally {
    MachineRegistry.unregister(id);
    AutomationRegistry.unregister(id);
  }
});

it.each([[4, 8, 5, 2], [2, 4, 5, 5]])('uses max of %i queued batches (%i input) and Keep %i, exporting %i', async (batches, _reserved, keep, expected) => {
  const { advanceTransfers } = await import('@/models/machines/TransferFlow');
  const source = site('source', 'replicator_01', 0), target = site('target', 'storage_depot_01', 10);
  const state = newProduction();
  Object.assign(unitFor(state, source.id), { stock: { iron: 10 }, produced: { iron: 10 }, recipeId: 'craft_wire', batches });
  state.lines = [{ ...belt(source.id, target.id), reserve: keep }];
  const live = new Map([[source.id, source], [target.id, target]]);
  for (let i = 0; i < 28; i++) advanceTransfers(state, live, () => 1, 1);
  expect(state.units.target.stock.iron).toBe(expected);
  expect(state.units.source.stock.iron).toBe(10 - expected);
});


it('honours a custom destination availability hook against the live transaction state', () => {
  class Controlled extends AutomationCapability {
    outputs() { return []; }
    accepts(item: string) { return item === 'iron'; }
    requested(_site: ProductionSite, unit: ProductionUnit | undefined, item: string) { return item === 'iron' ? Math.max(0, 1 - (unit?.stock.iron ?? 0)) : 0; }
    exportable() { return 0; }
    availability(_site: ProductionSite, _unit: ProductionUnit | undefined, state: Readonly<ProductionState>, direction: 'source' | 'destination') {
      return direction === 'destination' && (state.units.control?.stock.regolith ?? 0) > 0 ? 'Safety gate closed' : undefined;
    }
  }
  const id = 'test_controlled_capability';
  MachineRegistry.register({ blueprintId: id, title: id, subtitle: '', category: 'colony', ports: [{ id: 'in', label: 'In', type: 'item', direction: 'in' }], widgets: [], automation: new Controlled() });
  try {
    const source = site('source', 'storage_depot_01', 0), dest = site('dest', id, 10);
    const state = newProduction();
    unitFor(state, source.id).stock = { iron: 1 };
    unitFor(state, 'control').stock = { regolith: 1 };
    state.lines = [belt(source.id, dest.id)];
    for (let i = 0; i < 8; i++) advanceProduction(state, [source, dest], () => 1, {});
    expect(state.units.source.stock.iron).toBe(1);
    expect(state.lines[0].status).toBe('Safety gate closed');
    state.units.control.stock.regolith = 0;
    for (let i = 0; i < 4; i++) advanceProduction(state, [source, dest], () => 1, {});
    expect(state.units.dest.stock.iron).toBe(1);
  } finally { MachineRegistry.unregister(id); }
});

it.each([false, true])('counts all factory inlets independent of shared-first order=%s', async (sharedFirst) => {
  const { autoRequested } = await import('@/models/machines/MachineAutomation');
  const { emptyBays } = await import('@/models/machines/FactoryBays');
  const factory = site('factory', 'industrial_factory_01', 0);
  const state = newProduction(), unit = unitFor(state, factory.id);
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', recipeId: 'refine_iron_ore', batches: 1, progress: 0 };
  unit.bays[1] = { kind: 'press', recipeId: 'craft_wire', batches: 1, progress: 0 };
  const internal: import('@/models/machines/FactoryBays').FactoryBelt = { from: 0, to: 1, item: 'iron' };
  const shared: import('@/models/machines/FactoryBays').FactoryBelt = { from: -1, to: 1, item: 'iron' };
  unit.belts = sharedFirst ? [shared, internal] : [internal, shared];
  expect(autoRequested(factory, unit, 'iron')).toBe(2);
  internal.cargo = { quantity: 1, progress: 0 };
  expect(autoRequested(factory, unit, 'iron')).toBe(1);
  shared.cargo = { quantity: 1, progress: 0 };
  expect(autoRequested(factory, unit, 'iron')).toBe(0);
});


it('reserves shared factory stock only for bays that can consume it', async () => {
  const { beltSourceAvailable } = await import('@/models/machines/BeltSource');
  const { emptyBays } = await import('@/models/machines/FactoryBays');
  const factory = site('factory', 'industrial_factory_01', 0);
  const state = newProduction(), unit = unitFor(state, factory.id);
  unit.stock = { iron: 10 }; unit.produced = { iron: 10 };
  unit.bays = emptyBays();
  unit.bays[0] = { kind: 'mill', recipeId: 'refine_iron_ore', batches: 1, progress: 0 };
  unit.bays[1] = { kind: 'press', recipeId: 'craft_wire', batches: 1, progress: 0 };
  const direct: import('@/models/machines/FactoryBays').FactoryBelt = { from: 0, to: 1, item: 'iron' };
  const shared: import('@/models/machines/FactoryBays').FactoryBelt = { from: -1, to: 1, item: 'iron' };
  unit.belts = [direct];
  expect(beltSourceAvailable(factory, unit, 'iron')).toBe(10);
  unit.belts = [];
  expect(beltSourceAvailable(factory, unit, 'iron')).toBe(8);
  unit.belts = [direct, shared];
  expect(beltSourceAvailable(factory, unit, 'iron')).toBe(8);
  direct.cargo = { quantity: 1, progress: 0 };
  expect(beltSourceAvailable(factory, unit, 'iron')).toBe(9);
});

it('protects final goal ingredients while making an intermediate and requests the chosen refinery batch', async () => {
  const { automationCapability } = await import('@/models/machines/MachineAutomation');
  const bench = site('goal-bench', 'replicator_01', 0);
  const mill = site('goal-mill', 'refinery_01', 10);
  const state = newProduction();
  const unit = unitFor(state, bench.id);
  Object.assign(unit, {
    recipeId: 'craft_silicon_wafer', batches: 1, automatic: true, supplyFor: bench.id,
    goal: { recipeId: 'craft_solar_cell', batches: 1, remaining: 1, routes: [] },
    stock: { wire: 3 }, produced: { wire: 3 },
  });
  const capability = automationCapability(bench.blueprintId);
  expect(capability.exportable(bench, unit, 'wire')).toBe(1);
  unit.goal!.storage = { id: 'zone', target: 1 };
  unit.goal!.remaining = 0; // A stocked standing target still owns its next inputs.
  expect(capability.exportable(bench, unit, 'wire')).toBe(1);
  const refinery = unitFor(state, mill.id);
  Object.assign(refinery, { recipeId: 'refine_silica_ore', batches: 1, automatic: true, supplyFor: bench.id,
    refinery: { auto: true, goal: 'iron', allowRegolith: true } });
  const intake = automationCapability(mill.blueprintId);
  expect(intake.requested(mill, refinery, 'silica_ore')).toBe(2);
  expect(intake.requested(mill, refinery, 'regolith')).toBe(0);
  expect(intake.requested(mill, refinery, 'iron_ore')).toBe(0);
});

it('holds both source inputs and promised goal cargo while allowing the assigned belt to settle', async () => {
  const { advanceTransfers } = await import('@/models/machines/TransferFlow');
  const source = site('source', 'replicator_01', 0);
  const other = site('other', 'storage_depot_01', 10);
  const promised = site('promised', 'storage_depot_01', 20);
  const state = newProduction();
  Object.assign(unitFor(state, source.id), { recipeId: 'craft_wire', batches: 4, stock: { iron: 10 }, produced: { iron: 10 } });
  const goal = unitFor(state, 'owner');
  goal.goal = { recipeId: 'craft_wire', batches: 1, remaining: 1, routes: [{ from: source.id, to: promised.id, item: 'iron', amount: 1 }] };
  state.lines = [belt(source.id, other.id), belt(source.id, promised.id)];
  const live = new Map([source, other, promised].map((s) => [s.id, s]));
  for (let i = 0; i < 15; i++) advanceTransfers(state, live, () => 1, 1);
  expect(state.units.source.stock.iron).toBe(8);
  expect(state.units.other.stock.iron).toBe(1);
  expect(state.units.promised.stock.iron).toBe(1);
  expect(goal.goal.routes[0].amount).toBe(0);
});
