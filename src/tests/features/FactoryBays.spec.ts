import { gameSaves } from '@/services/GameSaves';
import { freshStorage } from '../persistence/gameStorage';
import { cycleSeconds } from '@/models/machines/ProcessorQueue';
import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { openDB } from 'idb';
import { NullEngine, Scene, Mesh, Vector3, Quaternion } from '@babylonjs/core';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import WorldManager from '@/models/terrain/WorldManager';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import {
  bayForRecipe,
  emptyBays,
  ingredientId,
  type FactoryBay,
} from '@/models/machines/FactoryBays';
import {
  advanceProduction,
  newProduction,
  unitFor,
  usedCapacity,
  restoreProduction,
  recipeInputs,
  PRODUCTION_CYCLE_SECONDS,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useColonyStore } from '@/stores/colonyStore';
import { startColonyExperience } from '@/services/ColonyExperience';
import { factoryRewardUnits } from '@/models/PassiveExperience';

const factory = (id: string, x = 0) => ({
  id,
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1 as const,
  position: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'bay-audit',
});
const line = (recipeId: string, batches = 1): FactoryBay => ({
  kind: bayForRecipe(recipeId),
  recipeId,
  batches,
  progress: 0,
});
function run(
  state: ProductionState,
  seconds: number,
  sites: ProductionSite[] = [factory('a')],
  power = 1,
  level = 1
) {
  for (let i = 0; i < seconds; i++)
    advanceProduction(state, sites, () => power, {}, undefined, undefined, level);
}
function install(state: ProductionState, id: string, ...lines: FactoryBay[]) {
  const unit = unitFor(state, id);
  unit.bays = emptyBays();
  lines.forEach((l, i) => {
    if (unit.bays) unit.bays[i] = l;
  });
  return unit;
}
const reload = (state: ProductionState) => restoreProduction(JSON.parse(JSON.stringify(state)));

it.each(CraftingRegistry.getAllRecipes())(
  'runs $id on its assigned machine and enforces its unlock',
  (recipe) => {
    const state = newProduction();
    const unit = install(state, 'a', line(recipe.id));
    unit.stock = recipeInputs(recipe.id);
    if (recipe.automationOnly === 'replicator_01') {
      run(state, PRODUCTION_CYCLE_SECONDS);
      expect(state.completed[recipe.id]).toBeUndefined();
      expect(unit.stock).toEqual(recipeInputs(recipe.id));
      expect(unit.bays?.[0]?.status).toMatch(/different machinery/);
      expect(() => reload(state)).toThrow(/factory bays/i);
      return;
    }
    if (!recipe.poweredOnly && (recipe.level ?? 1) > 1) {
      run(state, 20);
      expect(unit.stock).toEqual(recipeInputs(recipe.id));
      expect(unit.bays?.[0]?.status).toMatch(/level/);
    }
    if (recipe.poweredOnly) {
      const sites = [
        factory('a'),
        ...['sun1', 'sun2', 'sun3'].map((id) => ({
          id,
          blueprintId: 'solar_array_01',
          position: { x: 0, y: 0, z: 0 },
        })),
      ];
      state.lines = sites
        .slice(1)
        .map((s) => ({
          id: s.id,
          from: s.id,
          to: 'a',
          kind: 'wire',
          item: 'iron',
          bends: [],
          reserve: 0,
          fast: false,
          paused: false,
          progress: 0,
          sections: 1,
        }));
      const tick = (level: number) => {
        const energy = dispatchFactoryEnergy(state, sites, {});
        advanceProduction(
          state,
          sites,
          () => 1,
          {},
          undefined,
          undefined,
          level,
          energy.gridEfficiency,
          energy
        );
      };
      const level = recipe.level ?? 1;
      if (level > 1) {
        for (let t = 0; t < PRODUCTION_CYCLE_SECONDS; t++) tick(level - 1);
        expect(unit.bays?.[0]?.status).toMatch(/level/);
        expect(unit.stock).toEqual(recipeInputs(recipe.id));
        expect(unit.bays?.[0]?.progress).toBe(0);
      }
      for (let t = 0; t < PRODUCTION_CYCLE_SECONDS; t++) tick(level);
    } else run(state, cycleSeconds(recipe.id), undefined, 1, recipe.level);
    expect(state.completed[recipe.id]).toBe(1);
    expect(reload(state).factoryExperienceUnits).toBe(factoryRewardUnits(recipe.tier));
    for (const [id, quantity] of Object.entries(recipeOutputs(recipe)))
      expect(reload(state).units.a.stock[id]).toBe(quantity);
  }
);

it('powers six concurrent orders, holds progress on standby and prevents double-spending', () => {
  let state = newProduction();
  const unit = install(state, 'a', ...Array.from({ length: 6 }, () => line('refine_iron')));
  unit.stock = { regolith: 90, water: 6 };
  run(state, 20, undefined, 0.5);
  run(state, 40, undefined, 0);
  state = reload(state);
  expect(state.factoryExperienceUnits ?? 0).toBe(0);
  expect(state.units.a.bays?.map((b) => b?.progress)).toEqual(Array(6).fill(10));
  run(state, 10);
  expect(state.units.a.stock).toEqual({ regolith: 0, water: 0, iron: 6, silicon:9, aluminium:11, lithium:2 });
  expect(state.completed.refine_iron).toBe(6);
  const next = install(state, 'a', line('craft_wire'), line('craft_wire'));
  next.stock = { iron: 2 };
  run(state, 20);
  expect(next.stock).toEqual({ iron: 0, wire: 3 });
  const fundedWork = state.factoryExperienceUnits;
  expect(next.bays?.[1]?.batches).toBe(1);
  expect(next.bays?.[1]?.status).toMatch(/Waiting/);
  next.stock = { iron: 2, regolith: 190 };
  run(state, 20);
  expect(next.bays?.[1]?.status).toMatch(/full/);
  expect(next.stock.iron).toBe(2);
  expect(state.factoryExperienceUnits).toBe(fundedWork);
});

it('moves refined metal to a second factory by belt, then shares finished wire with its assembly cell', () => {
  let state = newProduction();
  const sites = [factory('a'), factory('b', 24)];
  install(state, 'a', line('refine_iron_ore', 4)).stock = { iron_ore: 8 };
  install(state, 'b', line('craft_wire'), line('craft_maintenance_kit'));
  state.lines = [
    {
      id: 'a-b',
      from: 'a',
      to: 'b',
      kind: 'belt',
      bends: [],
      item: 'iron',
      reserve: 0,
      fast: false,
      paused: false,
      progress: 0,
      sections: 3,
    },
  ];
  run(state, 43, sites);
  state = reload(state);
  expect(state.units.b.stock.iron).toBe(1);
  expect(state.lines?.[0].progress).toBe(3);
  run(state, 59, sites);
  expect(state.units.b.stock.maintenance_kit).toBeUndefined();
  run(state, 1, sites);
  expect(state.units.b.stock).toEqual({ iron: 0, wire: 2, maintenance_kit: 1 });
  expect(state.units.a.stock).toEqual({ iron_ore: 0, iron: 0 });
});

it('honours saved refinery jobs on replicators, refineries and factories', () => {
  const state = newProduction();
  const sites = [
    { ...factory('rep'), blueprintId: 'replicator_01', factoryLayout: undefined },
    { ...factory('ref'), blueprintId: 'refinery_01', factoryLayout: undefined },
    factory('a'),
  ];
  const stock = { iron_ore: 2 };
  const replicator = unitFor(state, 'rep');
  Object.assign(replicator, { recipeId: 'refine_iron_ore', batches: 1, stock: { ...stock } });
  const refinery = unitFor(state, 'ref');
  Object.assign(refinery, { recipeId: 'refine_iron_ore', batches: 1, stock: { ...stock }, refinery: { goal: 'iron', auto: false, allowRegolith: false } });
  const factoryUnit = install(state, 'a', line('refine_iron_ore'));
  factoryUnit.stock = { ...stock };
  run(state, 20, sites);
  expect(replicator.stock).toEqual({ iron_ore: 0, iron: 1 });
  expect(refinery.stock.iron).toBe(1);
  expect(factoryUnit.stock.iron).toBe(1);
});

it('preserves unmarked factory orders and refuses malformed or mixed saves without dropping stock', () => {
  const state = newProduction();
  const a = unitFor(state, 'a');
  Object.assign(a, { recipeId: 'refine_iron', batches: 1, stock: { regolith: 15, water: 1 } });
  run(state, 20);
  expect(a.stock).toEqual({ regolith: 15, water: 1 });
  run(state, 20, [{ ...factory('a'), factoryLayout: undefined }]);
  expect(a.stock).toEqual({ regolith: 0, water: 0, iron: 1, silicon:1, aluminium:1 });
  const b = install(state, 'b', line('craft_wire'));
  b.stock = { iron: 2 };
  for (const bad of [
    [],
    Array(6),
    [...emptyBays(), null],
    ...[
      { kind: 'other' },
      { progress: 20 },
      { progress: -1 },
      { progress: NaN },
      { batches: 101 },
      { batches: 0, progress: 2 },
      { batches: 0.5 },
      { recipeId: undefined },
      { recipeId: 'unknown' },
      { kind: 'mill' },
      { status: 42 },
    ].map((patch) => [{ ...line('craft_wire'), ...patch }, ...emptyBays().slice(1)]),
  ]) {
    const saved = JSON.parse(JSON.stringify(state));
    saved.units.b.bays = bad;
    expect(() => restoreProduction(saved)).toThrow(/factory bays/);
    expect(saved.units.b.stock.iron).toBe(2);
  }
  b.recipeId = 'craft_wire';
  expect(() => restoreProduction(state)).toThrow(/factory bays/);
});

async function setup() {
  setActivePinia(createPinia());
  const player = 'bay-audit';
  usePlayerStore().setPlayerId(player);
  const inv = useInventoryStore();
  await inv.initializeInventory(player);
  const db = await openDB('game-inventory');
  await db.delete('player-inventories', 'terraform-production-v1');
  await db.put('player-inventories', [], player);
  db.close();
  inv.items = [];
  const p = useProductionStore();
  const storage = {
    ...factory('storage', 25),
    blueprintId: 'storage_depot_01',
    factoryLayout: undefined,
  };
  useBuildingStore().placedBuildings = [
    factory('a'),
    storage,
    { ...factory('old', 50), factoryLayout: undefined },
  ];
  expect(await p.load()).toBe(true);
  return { p, inv, player };
}

it('rechecks factory restrictions and competing remote orders inside the durable queue', async () => {
  const { p } = await setup();
  useBuildingStore().placedBuildings.push({
    ...factory('spool'),
    blueprintId: 'replicator_01',
    factoryLayout: undefined,
  });
  expect(await p.configureProcessor('old', 'refine_iron', 1)).toBe(true);
  expect(await p.configureProcessor('old', 'refine_iron', 0)).toBe(true);
  expect(await p.configureProcessor('old', 'spin_fiber', 1)).toBe(false);
  expect(await p.configureProcessor('old', 'laminate_membrane', 1)).toBe(false);
  expect(await p.configureProcessor('spool', 'laminate_membrane', 1)).toBe(false);
  expect(
    await Promise.all([
      p.configureProcessor('spool', 'spin_fiber', 2, true),
      p.configureProcessor('spool', 'craft_wire', 1, true),
    ])
  ).toEqual([true, false]);
  expect(p.message).toMatch(/Finish the current order/);
  await p.load();
  expect(p.data.units.spool).toMatchObject({ recipeId: 'spin_fiber', batches: 2 });
  expect(await p.configureProcessor('spool', 'spin_fiber', 0)).toBe(true);
  expect(await p.configureProcessor('spool', 'craft_wire', 1, true)).toBe(true);
});

it('keeps legacy factory continuous orders independent of Replicator repeat', async () => {
  const { p } = await setup();
  expect(await p.configureProcessor('old', 'craft_wire', 'continuous')).toBe(true);
  expect(await p.load()).toBe(true);
  expect(p.data.units.old).toMatchObject({ recipeId: 'craft_wire', batches: 1, continuous: true });
  expect(p.data.units.old.repeatRecipe).toBeUndefined();
  expect(await p.configureProcessor('old', 'craft_wire', 0)).toBe(true);
  expect(await p.load()).toBe(true);
  expect(p.data.units.old.continuous).toBeUndefined();
  expect(p.data.units.old.batches).toBe(0);
});

it('blocks a remote install around a suit inside each rotated bay without charging materials', async () => {
  const { p, player } = await setup();
  const engine = new NullEngine(),
    previous = globalThis.scene;
  try {
    const scene = new Scene(engine);
    globalThis.scene = scene;
    const foot = new Mesh('playerFoot_' + player, scene);
    const origin = WorldManager.getGlobalPlayerPosition();
    useBuildingStore().placedBuildings.push({
      ...factory('rotated', 999),
      globalPosition: { x: origin.x + 12, y: 3, z: origin.z - 6 },
      rotation: { x: 0, y: Math.SQRT1_2, z: 0, w: Math.SQRT1_2 },
    });
    await p.transact(({ production }) => {
      unitFor(production, 'storage').stock = { iron: 2, wire: 1 };
      return '';
    });
    for (let index = 0; index < 6; index++) {
      const x = (index < 3 ? -3.863 : 3.863) + 1.4;
      const z = [2.489, -0.582, -3.435][index % 3];
      foot.position.set(12 + z, 4, -6 - x);
      expect(await p.installBay('rotated', index, 'mill')).toBe(false);
      expect(p.message).toContain('Move clear of bay ' + (index + 1));
    }
    foot.position.set(-3.863, 1, 2.489);
    expect(await p.installBay('a', 0, 'mill')).toBe(false);
    expect(p.message).toContain('Move clear');
    await p.load();
    expect(p.data.units.storage.stock).toEqual({ iron: 2, wire: 1 });
    foot.position.set(12, 4, -6);
    expect(await p.installBay('rotated', 0, 'mill')).toBe(true);
    expect(p.data.units.storage.stock).toEqual({ iron: 0, wire: 0 });
  } finally {
    globalThis.scene = previous;
    engine.dispose();
  }
});

it('commits installation, nearby Storage debits and full idle refunds exactly once in IndexedDB', async () => {
  const { p, inv } = await setup();
  expect(await p.configureProcessor('old', 'craft_wire', 1)).toBe(true);
  expect(await p.configureProcessor('a', 'refine_iron', 1)).toBe(false);
  expect(await p.installBay('old', 0, 'mill')).toBe(false);
  expect(await p.installBay('a', 6, 'mill')).toBe(false);
  expect(await p.installBay('a', 0, 'mill')).toBe(false);
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { iron: 4, wire: 2 };
    return '';
  });
  inv.maxInventorySize = 0;
  const installs = await Promise.all([p.installBay('a', 0, 'mill'), p.installBay('a', 0, 'mill')]);
  expect(installs).toEqual([true, false]);
  expect(p.canDismantle('a')).toBe(false);
  expect(await useBuildingStore().removeBuilding('a')).toBe(false);
  expect(useBuildingStore().placementError).toMatch(/bay machines/);
  expect(useBuildingStore().placedBuildings.some((s) => s.id === 'a')).toBe(true);
  await p.load();
  expect(p.data.units.storage.stock).toEqual({ iron: 2, wire: 1 });
  expect(p.data.units.a.bays).toHaveLength(6);
  expect(await p.orderBay('a', 0, 'craft_wire', 1)).toBe(false);
  expect(await p.orderBay('a', 0, 'refine_iron', 101)).toBe(false);
  expect(await p.orderBay('a', 0, 'refine_iron', 1)).toBe(true);
  expect(await p.removeBay('a', 0)).toBe(false);
  expect(await p.orderBay('a', 0, 'refine_iron', 0)).toBe(true);
  inv.maxInventorySize = 1;
  expect(await p.removeBay('a', 0)).toBe(false);
  await p.load();
  expect(inv.items).toHaveLength(0);
  expect(p.data.units.a.bays?.[0]?.kind).toBe('mill');
  inv.maxInventorySize = 81;
  expect(await Promise.all([p.removeBay('a', 0), p.removeBay('a', 0)])).toEqual([true, false]);
  await p.load();
  expect(p.data.units.a.bays).toEqual(emptyBays());
  expect(inv.items.map((i) => [i.id, i.quantity])).toEqual([
    ['iron', 2],
    ['wire', 1],
  ]);
  expect(p.canDismantle('a')).toBe(true);
  useBuildingStore().placedBuildings.push(factory('empty'));
  expect(await useBuildingStore().removeBuilding('empty')).toBe(true);
  expect(useBuildingStore().placedBuildings.some((s) => s.id === 'empty')).toBe(false);
  // Spend recovered inventory first and pay only the shortfall from Storage.
  expect(await p.installBay('a', 5, 'press')).toBe(true);
  expect(inv.items).toHaveLength(0);
  expect(p.data.units.storage.stock).toEqual({ iron: 1, wire: 0 });
  expect(await p.orderBay('a', 5, 'craft_wire', 1)).toBe(true);
  const saved = await openDB('game-inventory');
  try {
    const data = await saved.get('player-inventories', 'terraform-production-v1');
    data.units.a.bays.pop();
    await saved.put('player-inventories', data, 'terraform-production-v1');
    expect(await p.load()).toBe(false);
    expect(p.message).toMatch(/recovery/);
    expect(await saved.get('player-inventories', 'terraform-production-v1')).toEqual(data);
    expect(p.data.units.a.bays?.[5]?.batches).toBe(1);
  } finally {
    saved.close();
  }
});

it('saves an empty factory even when storage pays for the whole shell', async () => {
  const { p } = await setup();
  const buildings = useBuildingStore();
  await buildings.initializeBuildingStore();
  buildings.placedBuildings = [
    { ...factory('storage'), blueprintId: 'storage_depot_01', factoryLayout: undefined },
  ];
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { iron: 15, regolith: 18, wire: 8, power_core: 3 };
    return '';
  });
  buildings.selectBlueprintToBuild('industrial_factory_01');
  buildings.setPlacementStatus(true);
  expect(
    await buildings.confirmPlacement(new Vector3(40, 0, 0), Quaternion.Identity()),
    buildings.placementError ?? ''
  ).toBe(true);
  const id = buildings.placedBuildings.at(-1)?.id;
  if (!id) throw Error('Missing factory');
  const db = await openDB('game-buildings');
  const saved = await db.get('placed-structures', id);
  db.close();
  expect(saved.factoryLayout).toBe(1);
  expect(await p.configureProcessor(id, 'refine_iron', 1)).toBe(false);
  expect(p.data.units.storage.stock.iron).toBe(0);
});

it('reserves directed feeds and conserves cargo across outages and reload', () => {
  let state = newProduction();
  const unit = install(
    state,
    'a',
    line('refine_iron_ore', 2),
    line('craft_wire'),
    line('refine_iron_ore'),
    line('craft_wire')
  );
  unit.stock = { iron_ore: 2 };
  unit.belts = [
    { from: -1, to: 0, item: 'iron_ore' },
    { from: 0, to: 1, item: 'iron' },
    { from: 1, to: -1, item: 'wire' },
  ];
  run(state, 1);
  expect(unit.belts[0].cargo).toEqual({ progress: 0.25, quantity: 2 });
  expect(usedCapacity(unit)).toBe(2);
  run(state, 10, undefined, 0);
  expect(unit.belts[0].cargo?.progress).toBe(0.25);
  run(state, 22);
  expect(unit.belts[1].cargo).toEqual({ progress: 0, quantity: 1 });
  unit.stock.iron_ore = 2;
  state = reload(state);
  run(state, 100);
  const done = reload(state).units.a;
  expect(done.stock).toEqual({ iron_ore: 0, wire: 3 });
  expect(usedCapacity(done)).toBe(3);
  expect(done.bays?.map((b) => b?.batches)).toEqual([0, 0, 1, 1, undefined, undefined]);
});

it('backs up at one batch plus a waiting load and independently switches each belt and bay', () => {
  const state = newProduction();
  const unit = install(state, 'a', line('craft_wire', 2), {
    ...line('craft_maintenance_kit', 3),
    off: true,
  });
  unit.stock = { iron: 10 };
  const belt = { from: 0, to: 1, item: 'wire', off: true };
  unit.belts = [belt];
  run(state, 100);
  expect(unit.belts[0].cargo).toEqual({ progress: 0, quantity: 3 });
  belt.off = false;
  run(state, 100);
  expect(unit.bays?.[1]?.received).toEqual({ wire: 1 });
  expect(unit.belts[0].cargo).toEqual({ progress: 1, quantity: 2 });
  expect(reload(state).units.a.stock.iron).toBe(8);
  const bay = unit.bays?.[1];
  if (!bay) throw Error('Missing assembly cell');
  bay.off = false;
  run(state, 60);
  expect(unit.stock.maintenance_kit).toBe(3);
  expect(unit.stock.wire).toBeUndefined();
});

it('rejects malformed connections, overlaps, orphan stock and overfull saves', () => {
  const state = newProduction();
  const unit = install(state, 'a', line('refine_iron'), line('craft_wire'));
  unit.stock = { regolith: 191 };
  unit.belts = [{ from: 0, to: 1, item: 'iron', cargo: { quantity: 1, progress: 0.5 } }];
  expect(usedCapacity(reload(state).units.a)).toBe(192);
  for (const patch of [
    { to: 0 },
    { to: 7 },
    { item: 'wire' },
    { off: 1 },
    { cargo: { quantity: 2, progress: 0 } },
    { cargo: { quantity: 1, progress: 1.1 } },
  ]) {
    const bad = JSON.parse(JSON.stringify(state));
    Object.assign(bad.units.a.belts[0], patch);
    expect(() => restoreProduction(bad)).toThrow(/factory bays/);
  }
  for (const patch of [
    { pose: { x: -3.8, z: 2.5, turn: 1 } },
    { off: 1 },
    { received: { wire: 1 } },
    { received: { iron: 1 } },
  ]) {
    const bad = JSON.parse(JSON.stringify(state));
    Object.assign(bad.units.a.bays[1], patch);
    expect(() => restoreProduction(bad)).toThrow(/factory bays/);
  }
});

it('charges once for expansion and routing, checks clearance, and refunds cargo and hardware atomically', async () => {
  const { p, inv, player } = await setup();
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { iron: 50, wire: 30, power_core: 2 };
    return '';
  });
  expect(await Promise.all([p.expandFactory('a'), p.expandFactory('a')])).toEqual([true, false]);
  expect(p.data.units.a.bays).toHaveLength(8);
  expect(p.data.units.storage.stock).toEqual({ iron: 44, wire: 27, power_core: 1 });
  expect(await p.installBay('a', 0, 'mill')).toBe(true);
  expect(await p.installBay('a', 6, 'mill')).toBe(false);
  expect(await p.moveBay('a', 0, { x: 0, z: 0, turn: 0 })).toBe(false);
  expect(await p.moveBay('a', 0, { x: -4, z: 1.4, turn: 2 })).toBe(true);
  expect(await p.installBay('a', 6, 'press')).toBe(true);
  const engine = new NullEngine(),
    previous = globalThis.scene;
  try {
    globalThis.scene = new Scene(engine);
    const foot = new Mesh('playerFoot_' + player, globalThis.scene);
    foot.position.set(-2.2, 1, 1.4);
    expect(await p.connectBelt('a', 0, 6, 'iron')).toBe(false);
    expect(p.message).toMatch(/Move clear/);
    foot.position.set(0, 1, 2);
    expect(await p.connectBelt('a', 0, 6, 'iron')).toBe(true);
    foot.position.set(2.2, 1, 1.4);
    expect(await p.moveBay('a', 0, { x: 4, z: 1.4, turn: 1 })).toBe(false);
    expect(p.message).toMatch(/Move clear/);
  } finally {
    globalThis.scene = previous;
    engine.dispose();
  }
  expect(await p.connectBelt('a', 0, 6, 'iron')).toBe(false);
  expect(await p.removeBay('a', 0)).toBe(false);
  expect(await p.orderBay('a', 0, 'refine_silica_ore', 1)).toBe(false);
  expect(await p.orderBay('a', 0, 'refine_iron', 1)).toBe(true);
  expect(await p.moveBay('a', 0, { x: 4, z: 1.4, turn: 1 })).toBe(false);
  expect(await p.setBeltPower('a', 0, 6, 'iron', false)).toBe(true);
  expect(await p.setBayPower('a', 0, false)).toBe(true);
  await p.load();
  expect(p.data.units.a.bays?.[0]).toMatchObject({ off: true, pose: { x: -4, z: 1.4, turn: 2 } });
  expect(p.data.units.a.belts?.[0].off).toBe(true);
  expect(p.data.units.storage.stock).toEqual({ iron: 38, wire: 23, power_core: 1 });
  await p.transact(({ production }) => {
    const unit = production.units.a;
    if (!unit.belts || !unit.bays?.[6]) throw Error('Missing hardware');
    unit.belts[0].cargo = { quantity: 1, progress: 0.5 };
    unit.bays[6].received = { iron: 1 };
    unit.stock = { regolith: 190 };
    return '';
  });
  inv.maxInventorySize = 0;
  expect(await p.removeBelt('a', 0, 6, 'iron')).toBe(false);
  expect(usedCapacity(p.data.units.a)).toBe(192);
  inv.maxInventorySize = 81;
  expect(await p.removeBelt('a', 0, 6, 'iron')).toBe(true);
  expect(await p.removeBelt('a', 0, 6, 'iron')).toBe(false);
  await p.load();
  expect(p.data.units.a.stock.iron).toBe(2);
  expect(usedCapacity(p.data.units.a)).toBe(192);
  expect(inv.items.map((i) => [i.id, i.quantity])).toEqual([
    ['iron', 1],
    ['wire', 1],
  ]);
});

it('obeys dedicated power allocation without scaling motor speed by the legacy grid', () => {
  const state = newProduction();
  const unit = install(state, 'a', line('refine_iron_ore'));
  unit.stock = { iron_ore: 2 };
  unit.belts = [{ from: -1, to: 0, item: 'iron_ore' }];
  const tick = (machine: boolean, feed: boolean) =>
    advanceProduction(state, [factory('a')], () => 1, {}, undefined, undefined, 1, 0, {
      gridEfficiency: 0,
      bay: () => machine,
      belt: () => feed,
      line: () => false,
    });
  tick(true, false);
  expect(unit.stock.iron_ore).toBe(2);
  tick(false, true);
  expect(unit.belts[0].cargo?.progress).toBe(0.25);
  tick(false, false);
  expect(unit.belts[0].cargo?.progress).toBe(0.25);
  expect(unit.bays?.[0]?.status).toBe('Power deficit');
  for (let second = 0; second < 3; second++) tick(true, true);
  expect(unit.bays?.[0]?.progress).toBe(1);
  tick(false, false);
  expect(unit.bays?.[0]?.progress).toBe(1);
});

it('includes paid floor expansion in the single dismantling claim', async () => {
  const { p } = await setup();
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { iron: 6, wire: 3, power_core: 1 };
    return '';
  });
  expect(await p.expandFactory('a')).toBe(true);
  expect(await useBuildingStore().removeBuilding('a')).toBe(true);
  expect(await p.load()).toBe(true);
  expect(p.data.recovery?.['building:a']).toMatchObject({
    phase: 'ready',
    stock: { iron: 3, wire: 1 },
  });
  expect(p.data.units.a).toBeUndefined();
});

it.each(['wire', 'ore', 'wafer', 'both'] as const)(
  'installs a paid %s line with a full pack, reloads and runs the queued batches',
  async (choice) => {
    const { p, inv } = await setup();
    inv.maxInventorySize = 0;
    const { starterLine } = await import('@/models/machines/FactoryStarters');
    const plan = starterLine(choice);
    expect(await p.buildStarterLine('a', choice)).toBe(false);
    expect(p.data.units.a?.bays).toBeUndefined();
    await p.transact(({ production }) => {
      unitFor(production, 'storage').stock = { iron: plan.cost.Iron, wire: plan.cost.Wire };
      return '';
    });
    expect(await p.buildStarterLine('a', choice), p.message).toBe(true);
    expect(await p.buildStarterLine('a', choice)).toBe(false);
    await p.load();
    expect(p.data.units.storage.stock).toEqual({ iron: 0, wire: 0 });
    expect(inv.items).toHaveLength(0);
    const state = reload(p.data);
    const unit = state.units.a;
    expect(unit.belts).toEqual(plan.belts);
    unit.stock = Object.fromEntries(
      Object.entries(plan.inputs).map(([name, quantity]) => [ingredientId(name), quantity])
    );
    run(state, 80);
    for (const [item, q] of Object.entries(plan.outputs)) expect(unit.stock[item]).toBe(q);
    expect(usedCapacity(unit)).toBe([...Object.values(plan.outputs), ...Object.values(plan.staged)].reduce((sum,q) => sum+q,0));
    if (choice === 'both') {
      expect(plan.inputs).toEqual({ Regolith: 30, Water: 2 });
      expect(plan.outputs).toEqual({wire:3, silicon_wafer:2, aluminium:3});
      expect(plan.staged).toEqual({silicon:1});
      expect(unit.bays?.filter(Boolean)).toHaveLength(3);
    }
  }
);

it('splits one-item batches across saves, spills around a paused branch and closes at zero', async () => {
  const { tuneJunction } = await import('@/models/machines/FactoryJunctions');
  let state = newProduction();
  const unit = install(
    state,
    'a',
    line('refine_iron_ore', 10),
    line('craft_wire', 10),
    line('craft_wire', 10)
  );
  unit.stock = { iron_ore: 20 };
  unit.belts = [
    { from: 0, to: 1, item: 'iron' },
    { from: 0, to: 2, item: 'iron' },
  ];
  tuneJunction(unit.belts, '0>1:iron', 'split', { weight: 75, priority: 1 });
  for (let i = 0; i < 8; i++) {
    run(state, 20);
    state = reload(state);
  }
  run(state, 4);
  const belts = state.units.a.belts ?? [];
  expect(belts.map((b) => b.delivered)).toEqual([6, 2]);
  belts[0].off = true;
  run(state, 20);
  expect(belts[1].delivered).toBe(3);
  belts[0].off = false;
  tuneJunction(belts, '0>1:iron', 'split', { weight: 0, priority: 2 });
  run(state, 24);
  expect(belts.map((b) => b.delivered)).toEqual([6, 4]);
  expect(reload(state).completed.refine_iron_ore).toBe(10);
});

it('arbitrates a scarce inlet and returns its stock only with the final feed', async () => {
  const { advanceFactoryBelts, releaseBelt } = await import('@/models/machines/FactoryFlow');
  const { tuneJunction, resizeJunctions } = await import('@/models/machines/FactoryJunctions');
  const state = newProduction();
  const unit = install(state, 'a', line('refine_iron'), line('refine_iron'), line('craft_wire'));
  const belts = (unit.belts = [0, 1].map((from) => ({
    from,
    to: 2,
    item: 'iron',
    cargo: { quantity: 1, progress: 0.75 },
  })));
  const target = unit.bays?.[2];
  if (!target) throw Error('Missing receiver');
  target.received = { iron: 1 };
  tuneJunction(belts, '1>2:iron', 'merge', { weight: 10, priority: 2 });
  advanceFactoryBelts(unit, 1, 'a');
  expect(belts[0].cargo.progress).toBe(1);
  expect(belts[1].cargo).toBeUndefined();
  expect(usedCapacity(reload(state).units.a)).toBe(3);
  releaseBelt(unit, belts[0]);
  const removed = belts.shift();
  if (!removed) throw Error('Missing branch');
  resizeJunctions(belts, removed);
  expect(unit.stock.iron).toBe(1);
  expect(target.received?.iron).toBe(2);
  releaseBelt(unit, belts[0]);
  belts.pop();
  expect(unit.stock.iron).toBe(3);
  expect(usedCapacity(reload(state).units.a)).toBe(3);
});

it('apportions scarce buffer loads and saves fractional turns for contested merges', async () => {
  const { loadInlets, advanceFactoryBelts } = await import('@/models/machines/FactoryFlow');
  const { tuneJunction } = await import('@/models/machines/FactoryJunctions');
  let state = newProduction();
  const unit = install(state, 'a', line('refine_iron'), line('refine_iron'), line('craft_wire'));
  unit.belts = [
    { from: -1, to: 0, item: 'regolith' },
    { from: -1, to: 1, item: 'regolith' },
    { from: 0, to: 2, item: 'iron' },
    { from: 1, to: 2, item: 'iron' },
  ];
  unit.stock.regolith = 4;
  tuneJunction(unit.belts, '-1>0:regolith', 'split', { weight: 75, priority: 1 });
  loadInlets(unit, 1, 'a');
  expect(unit.belts.slice(0, 2).map((b) => b.cargo?.quantity)).toEqual([3, 1]);
  expect(unit.stock.regolith).toBe(0);
  tuneJunction(unit.belts, '0>2:iron', 'merge', { weight: 75, priority: 1 });
  for (let i = 0; i < 8; i++) {
    const u = state.units.a;
    for (const b of u.belts?.slice(2) ?? []) b.cargo ??= { quantity: 1, progress: 1 };
    const target = u.bays?.[2];
    if (!target) throw Error('Missing receiver');
    target.received = { iron: 1 };
    const before = usedCapacity(u);
    advanceFactoryBelts(u, 1, 'a');
    expect(usedCapacity(u)).toBe(before);
    state = reload(state);
  }
  expect(state.units.a.belts?.slice(2).map((b) => b.delivered)).toEqual([6, 2]);
});

it('rejects duplicate legs and corrupted routing or delivered counts', () => {
  const state = newProduction();
  const u = install(state, 'a', line('refine_iron'), line('craft_wire'));
  const b = { from: 0, to: 1, item: 'iron' };
  u.belts = [b, b];
  expect(() => reload(state)).toThrow(/factory bays/);
  for (const patch of [
    { merge: { weight: 101, priority: 1 } },
    { split: { weight: 30, priority: 3 } },
    { splitCredit: 1000 },
    { mergeCredit: 'x' },
    { delivered: -1 },
  ]) {
    u.belts = [{ ...b, ...patch } as typeof b];
    expect(() => reload(state)).toThrow(/factory bays/);
  }
});

freshStorage();
it('credits a refundable bay once even after removal and a fresh store reload', async () => {
  localStorage.clear();
  const { p, player } = await setup();
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { iron: 2, wire: 1 };
    return '';
  });
  const stop = startColonyExperience();
  expect(await p.installBay('a', 0, 'mill')).toBe(true);
  await gameSaves().flush();
  expect(useColonyStore().data.xp).toBe(3);
  expect(await p.removeBay('a', 0)).toBe(true);
  stop();

  setActivePinia(createPinia());
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  useBuildingStore().placedBuildings = [
    factory('a'),
    { ...factory('storage'), blueprintId: 'storage_depot_01', factoryLayout: undefined },
  ];
  const restored = useProductionStore();
  expect(await restored.load()).toBe(true);
  const stopReloaded = startColonyExperience();
  try {
    await gameSaves().flush();
    expect(useColonyStore().data.xp).toBe(3);
    expect(await restored.installBay('a', 0, 'mill'), restored.message).toBe(true);
    await gameSaves().flush();
    expect(useColonyStore().data.xp).toBe(3);
    expect(await restored.installBay('a', 0, 'mill')).toBe(false);
    await gameSaves().flush();
    expect(useColonyStore().data.xp).toBe(3);
    expect(await restored.removeBay('a', 0)).toBe(true);
    expect(await restored.installBay('a', 1, 'mill'), restored.message).toBe(true);
    await gameSaves().flush();
    expect(useColonyStore().data.xp).toBe(3);
  } finally {
    stopReloaded();
  }
});

it('credits a refundable starter line once and marks its constituent bays', async () => {
  localStorage.clear();
  const { p } = await setup();
  const { starterLine } = await import('@/models/machines/FactoryStarters');
  const plan = starterLine('wire');
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { iron: plan.cost.Iron, wire: plan.cost.Wire };
    return '';
  });
  const stop = startColonyExperience();
  try {
    expect(await p.buildStarterLine('a', 'wire'), p.message).toBe(true);
    await gameSaves().flush();
    expect(useColonyStore().data.xp).toBe(5);
    const clear = async () => {
      const unit = p.data.units.a;
      for (const belt of [...(unit.belts ?? [])])
        expect(await p.removeBelt('a', belt.from, belt.to, belt.item), p.message).toBe(true);
      for (const [index, bay] of (unit.bays ?? []).entries()) {
        if (!bay) continue;
        expect(await p.orderBay('a', index, bay.recipeId!, 0), p.message).toBe(true);
        expect(await p.removeBay('a', index), p.message).toBe(true);
      }
    };
    await clear();
    expect(await p.installBay('a', 0, 'mill'), p.message).toBe(true);
    await gameSaves().flush();
    expect(useColonyStore().data.xp).toBe(5);
    expect(await p.removeBay('a', 0)).toBe(true);
    expect(await p.buildStarterLine('a', 'wire'), p.message).toBe(true);
    await gameSaves().flush();
    expect(useColonyStore().data.xp).toBe(5);
    setActivePinia(createPinia());
    await gameSaves().flush();
    expect(useColonyStore().data.xp).toBe(5);
    expect(Object.values(useColonyStore().data.activityAwards)).toHaveLength(3);
  } finally {
    stop();
  }
});


it('pays for repeated floor modules, rejects a blocked section without spending, and reloads new bays', async () => {
  const { p } = await setup();
  await p.transact(({ production }) => {
    unitFor(production, 'storage').stock = { iron: 30, wire: 20, power_core: 4 };
    return '';
  });
  expect(await p.expandFactory('a')).toBe(true);
  expect(await p.expandFactory('a')).toBe(true);
  expect(p.data.units.a.bays).toHaveLength(16);
  expect(await p.installBay('a', 8, 'press')).toBe(true);
  const paid = { ...p.data.units.storage.stock };
  const blocker = { ...factory('block', 12), blueprintId: 'storage_depot_01', factoryLayout: undefined };
  useBuildingStore().placedBuildings.push(blocker);
  expect(await p.expandFactory('a')).toBe(false);
  expect(p.message).toMatch(/Too close/);
  expect(p.data.units.storage.stock).toEqual(paid);
  useBuildingStore().placedBuildings = useBuildingStore().placedBuildings.filter(b => b.id !== 'block');
  expect(await p.expandFactory('a')).toBe(true);
  expect(p.data.units.a.bays).toHaveLength(24);
  expect(await p.load()).toBe(true);
  expect(p.data.units.a.expanded).toBe(3);
  expect(p.data.units.a.bays?.[8]?.kind).toBe('press');
});
