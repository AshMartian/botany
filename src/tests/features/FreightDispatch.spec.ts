import { expect, it } from 'vitest';
import { advanceSoy, newSoyTray, SOY_SECONDS } from '@/models/biology/Soy';
import {
  freightDispatch,
  freightKey,
  type FreightOptions,
} from '@/models/machines/FreightDispatch';
import {
  advanceProduction,
  newProduction,
  recipeInputs,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import { emptyBays, bayForRecipe } from '@/models/machines/FactoryBays';
import { advanceFactoryBelts } from '@/models/machines/FactoryFlow';
import { newTrade } from '@/models/machines/Trade';
import type { SiteLine } from '@/models/building/SitePlan';

function site(id: string, blueprintId: string, x: number): ProductionSite {
  return { id, blueprintId, position: { x, y: 0, z: 0 } };
}

function belt(from: string, to: string, reserve = 0, item = 'iron_ore'): SiteLine {
  return {
    id: from + '-' + to,
    from,
    to,
    item,
    reserve,
    kind: 'belt',
    sections: 1,
    bends: [],
    fast: false,
    progress: 0,
    paused: false,
  };
}

function colony(batches = 1) {
  const state = newProduction();
  const truck = site('truck', 'hauler_01', 0);
  const drill = site('drill', 'excavator_01', -15);
  const processor = site('mill', 'industrial_factory_01', 20);
  const sites = [
    truck,
    drill,
    processor,
    site('out', 'storage_depot_01', -5),
    site('in', 'storage_depot_01', 10),
  ];
  const unit = (id: string) => unitFor(state, id);
  unit('drill').stock.iron_ore = 12;
  unit('truck').autopilot = true;
  const mill = unit('mill');
  mill.recipeId = 'refine_iron_ore';
  mill.batches = batches;
  const plan = (options?: FreightOptions) => freightDispatch(state, sites, truck, options);
  return { state, sites, unit, mill, processor, drill, plan };
}

it('fills only the actual deficit, leaves the snapshot intact, then idles when supplied', () => {
  const { state, plan, mill } = colony();
  mill.stock.iron_ore = 1;
  const before = structuredClone(state);
  expect(plan().job).toMatchObject({
    sourceId: 'drill',
    destinationId: 'mill',
    itemId: 'iron_ore',
    quantity: 1,
    reason: 'Smelt Iron Ore',
  });
  expect(state).toEqual(before);
  mill.stock.iron_ore = 2;
  expect(plan()).toEqual({ status: expect.stringContaining('supplied') });
  mill.stock.iron_ore = mill.batches = 0;
  expect(plan().status).toContain('queue');
});

it('honors producer and consumer belts including both reserves and refuses unconnected stock', () => {
  const { state, plan, unit, sites } = colony();
  sites.push(site('personal', 'storage_depot_01', 2));
  unit('personal').stock.iron_ore = 200;
  state.lines = [belt('drill', 'out', 9), belt('in', 'mill', 2)];
  unit('in').stock.iron_ore = 1;
  expect(plan().job).toBeUndefined();
  unit('out').stock.iron_ore = 8;
  expect(plan().job).toMatchObject({ sourceId: 'out', destinationId: 'in', quantity: 3 });
  unit('in').stock.iron_ore = 3;
  expect(plan().job?.quantity).toBe(1);
  unit('in').stock.iron_ore = 4;
  expect(plan().job).toBeUndefined();
  unit('in').stock.iron_ore = 2;
  state.lines[0].paused = true;
  expect(plan().job).toBeUndefined();
  state.lines[0].paused = false;
  state.lines[1].paused = true;
  expect(plan().status).toContain('belt');
  state.lines[1].paused = false;
  expect(plan({ gridEfficiency: 0 }).job).toBeUndefined();
  state.lines.push(belt('out', 'in'), belt('in', 'out'));
  expect(plan().job).toBeUndefined();
});

it('matches modular bays, subtracts belt loads and received stock, and never bypasses dedicated inlets', () => {
  const { processor, mill, plan } = colony(0);
  processor.factoryLayout = 1;
  delete mill.recipeId;
  mill.bays = [
    {
      kind: 'mill',
      recipeId: 'refine_iron_ore',
      batches: 3,
      progress: 0,
      received: { iron_ore: 1 },
    },
  ];
  mill.belts = [{ from: -1, to: 0, item: 'iron_ore', cargo: { quantity: 2, progress: 0.5 } }];
  mill.stock.iron_ore = 2;
  expect(plan().job?.quantity).toBe(1);
  const energy = { bay: () => true, line: () => true, belt: () => false, gridEfficiency: 1 };
  expect(plan({ energy }).job).toBeUndefined();
  expect(plan({ energy: { ...energy, bay: () => false, belt: () => true } }).job).toBeUndefined();
  mill.belts[0].off = true;
  expect(plan().job).toBeUndefined();
  mill.belts[0].off = false;
  mill.belts[0].from = 1;
  expect(plan().job).toBeUndefined();
});

it('retains the inputs of local queued orders before offering surplus completed output', () => {
  const { sites, unit, mill, processor, plan } = colony(0);
  sites.push(site('press', 'replicator_01', 31));
  const press = unit('press');
  press.recipeId = 'craft_wire';
  press.batches = 5;
  processor.factoryLayout = 1;
  delete mill.recipeId;
  mill.bays = [
    { kind: 'mill', recipeId: 'refine_iron_ore', batches: 0, progress: 0 },
    { kind: 'press', recipeId: 'craft_wire', batches: 2, progress: 0 },
  ];
  mill.stock.iron = 5;
  expect(plan().job).toMatchObject({
    sourceId: 'mill',
    destinationId: 'press',
    itemId: 'iron',
    quantity: 1,
  });
  mill.stock.iron = 4;
  expect(plan().job).toBeUndefined();
  mill.belts = [{ from: 0, to: 1, item: 'iron' }];
  expect(plan().job).toBeUndefined();
  mill.produced = { iron: 4 };
  expect(plan().job?.quantity).toBe(4);
});

it('deducts assigned pickups and in-transit loads once and protects manual freight', () => {
  const { sites, plan, unit } = colony(3);
  sites.push(site('helper', 'hauler_01', 2));
  const helper = unit('helper');
  Object.assign(helper, {
    sourceId: 'drill',
    destinationId: 'mill',
    itemId: 'iron_ore',
    autopilot: true,
    dispatchQuantity: 3,
  });
  expect(plan().job?.quantity).toBe(3);
  helper.autopilot = false;
  expect(plan().job?.quantity).toBe(2);
  unit('drill').stock.iron_ore = 4;
  expect(plan().job).toBeUndefined();
  helper.cargo = { itemId: 'iron_ore', quantity: 4, remaining: 0 };
  expect(plan().job?.quantity).toBe(2);
  unit('truck').cargo = { ...helper.cargo };
  expect(plan().job).toBeUndefined();
});

it('protects storage export commitments on connected output depots', () => {
  const { sites, state, mill, unit, plan } = colony(0);
  sites.push(site('press', 'replicator_01', 35));
  Object.assign(unit('press'), { recipeId: 'craft_wire', batches: 1 });
  state.lines = [belt('mill', 'out', 0, 'iron')];
  unit('out').stock.iron = 4;
  state.trades = { pad: newTrade('silicon', 'out', 'in', false) };
  expect(plan().job).toMatchObject({
    sourceId: 'out',
    destinationId: 'press',
    itemId: 'iron',
    quantity: 1,
  });
  mill.stock.iron = 10;
  unit('out').stock.iron = 3;
  expect(plan().job).toBeUndefined();
});

it('deducts shared feeder inventory once across orders, including inbound loads', () => {
  const { state, unit, sites, plan } = colony();
  sites.push(site('second', 'replicator_01', 29), site('helper', 'hauler_01', 5));
  Object.assign(unit('second'), { recipeId: 'refine_iron_ore', batches: 1 });
  state.lines = [belt('in', 'mill'), belt('in', 'second')];
  unit('in').stock.iron_ore = 1;
  Object.assign(unit('helper'), {
    destinationId: 'in',
    cargo: { itemId: 'iron_ore', quantity: 2, remaining: 0 },
  });
  expect(plan().job).toMatchObject({ destinationId: 'in', itemId: 'iron_ore', quantity: 1 });
  unit('in').stock.iron_ore++;
  expect(plan().job).toBeUndefined();
});

it('prioritizes a missing next batch, stays on a valid pickup, and can skip blocked routes', () => {
  const { sites, mill, plan, unit } = colony(8);
  sites.push(site('far', 'replicator_01', 50));
  Object.assign(unit('far'), { recipeId: 'refine_iron_ore', batches: 1 });
  mill.stock.iron_ore = 2;
  expect(plan().job?.destinationId).toBe('far');
  Object.assign(unit('truck'), { sourceId: 'drill', destinationId: 'mill', itemId: 'iron_ore' });
  expect(plan().job?.destinationId).toBe('mill');
  const skip = [freightKey({ sourceId: 'drill', destinationId: 'mill', itemId: 'iron_ore' })];
  expect(plan({ skip }).job?.destinationId).toBe('far');
  skip.push(freightKey({ sourceId: 'drill', destinationId: 'far', itemId: 'iron_ore' }));
  expect(plan({ skip }).status).toContain('route');
});

it('checks all projected route legs and keeps deterministic ties under origin rebasing and site reorder', () => {
  const { sites, unit, drill, processor, plan } = colony();
  drill.position.x = -50;
  processor.position.x = 45;
  expect(plan().status).toContain('80 m');
  const ground = {
    obstacles: [],
    sample: () => 0,
    frame: {
      id: 'test',
      project: ({ x, z }: { x: number; z: number }) => ({ x: x / 2, z }),
      unproject: ({ x, z }: { x: number; z: number }) => ({ x: x * 2, z }),
    },
  };
  expect(plan({ ground }).job?.sourceId).toBe('drill');
  drill.globalPosition = { x: 965, y: 0, z: 0 };
  const twin = site('twin', 'excavator_01', -35);
  unit('twin').stock.iron_ore = 12;
  sites.unshift(twin);
  const origin = { x: 1000, z: 0 };
  expect(plan({ origin }).job?.sourceId).toBe('drill');
  sites.reverse();
  expect(plan({ origin }).job?.sourceId).toBe('drill');
});

it('screens recovery, insufficient capacity, inactive orders and full destinations', () => {
  const { state, drill, mill, plan } = colony();
  expect(plan({ power: (s) => (s.id === 'mill' ? 0 : 1) }).job).toBeUndefined();
  mill.stock.water = 191;
  expect(plan().status).toContain('space');
  mill.stock = { water: 190, iron_ore: 1 };
  expect(plan().job?.quantity).toBe(1);
  mill.stock.water++;
  expect(plan().status).toContain('space');
  mill.stock = {};
  state.recovery = {
    'building:drill': { ...drill, buildingId: drill.id, phase: 'reserved', stock: {} },
  };
  expect(plan().job).toBeUndefined();
});

it('maps every recipe ingredient to a real producer and only ships unlocked recipes', () => {
  const recipes = CraftingRegistry.getAllRecipes();
  for (const recipe of recipes) {
    for (const [itemId, quantity] of Object.entries(recipeInputs(recipe.id))) {
      const { state, mill, drill, processor, unit, plan } = colony();
      mill.recipeId = recipe.id;
      if (recipe.requiresFactory) {
        processor.factoryLayout = 1;
        mill.bays = emptyBays();
        mill.bays[0] = {
          kind: bayForRecipe(recipe.id),
          recipeId: recipe.id,
          batches: 1,
          progress: 0,
        };
        mill.batches = 0;
      }
      unit('drill').stock = { [itemId]: Math.max(10, quantity) };
      const source = recipes.find((r) => recipeOutputs(r)[itemId]);
      if (source) {
        drill.blueprintId = 'replicator_01';
        unit('drill').recipeId = source.id;
        if (source.requiresFactory) {
          drill.blueprintId = 'industrial_factory_01';
          drill.factoryLayout = 1;
          const producer = unit('drill');
          producer.bays = emptyBays();
          producer.bays[0] = {
            kind: bayForRecipe(source.id),
            recipeId: source.id,
            batches: 0,
            progress: 0,
          };
        }
      } else if (itemId === 'food') {
        drill.blueprintId = 'hydroponics_01';
        state.soy = { drill: { ...newSoyTray(14), harvests: 10, produce: 10, packed: 10 } };
      } else if (itemId === 'biomass') {
        drill.blueprintId = 'hydroponics_01';
        delete state.units.drill;
        const tray = newSoyTray(14);
        state.soy = { drill: tray };
        for (let i = 0; i < quantity * SOY_SECONDS; i++) advanceSoy(tray, 1);
      } else if (itemId === 'water_ice' || itemId === 'frozen_co2') {
        drill.blueprintId = 'polar_harvester_01';
      }
      const colonyLevel = recipe.level ?? 1;
      if (colonyLevel > 1) expect(plan({ colonyLevel: colonyLevel - 1 }).job).toBeUndefined();
      expect(plan({ colonyLevel }).job, recipe.id + ' input ' + itemId).toMatchObject({
        itemId,
        quantity: Math.min(quantity, 4),
        sourceId: 'drill',
        destinationId: 'mill',
      });
    }
  }
});

it('keeps room for the second ingredient and counts a pending mill discharge to shared stock', () => {
  const { sites, unit, mill, processor, plan } = colony(3);
  unit('drill').stock = { regolith: 12 };
  mill.recipeId = 'mix_concrete';
  mill.stock.silicon = 188;
  expect(plan().job).toMatchObject({ itemId: 'regolith', quantity: 3 });
  mill.stock.regolith = 3;
  expect(plan().job).toBeUndefined();
  sites.push(site('pump', 'replicator_01', 27));
  Object.assign(unit('pump'), { stock: { water: 4 }, recipeId: 'melt_water_ice' });
  expect(plan().job).toMatchObject({ itemId: 'water', quantity: 1 });
  processor.factoryLayout = 1;
  delete mill.recipeId;
  mill.batches = 0;
  mill.bays = [
    { kind: 'mill', recipeId: 'mix_concrete', batches: 1, progress: 0 },
    { kind: 'mill', recipeId: 'melt_water_ice', batches: 0, progress: 0 },
  ];
  mill.stock.silicon = 0;
  mill.belts = [{ from: 1, to: -1, item: 'water', cargo: { quantity: 1, progress: 0.5 } }];
  expect(plan().job).toBeUndefined();
});

it('carries split loads on two physical trucks and leaves surplus iron at the producer', () => {
  const state = newProduction();
  const sites = [
    site('refinery', 'replicator_01', -19),
    site('press', 'replicator_01', 20),
    site('alpha', 'hauler_01', -7),
    site('bravo', 'hauler_01', -7),
  ];
  sites[2].position.z = 7;
  sites[3].position.z = -7;
  Object.assign(unitFor(state, 'refinery'), { recipeId: 'refine_iron_ore', stock: { iron: 10 } });
  Object.assign(unitFor(state, 'press'), { recipeId: 'craft_wire', batches: 3 });
  const trucks = [unitFor(state, 'alpha'), unitFor(state, 'bravo')];
  for (const truck of trucks) truck.autopilot = true;
  const loads = new Set<number>();
  for (let i = 0; i < 240; i++) {
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { sample: () => 0, obstacles: [] } }
    );
    if (i === 0) expect(trucks.map((t) => t.dispatchQuantity)).toEqual([4, 2]);
    for (const truck of trucks) if (truck.cargo) loads.add(truck.cargo.quantity);
    const aboard = trucks.reduce((q, t) => q + (t.cargo?.quantity ?? 0), 0);
    expect(
      aboard +
        (state.units.press.stock.iron ?? 0) +
        state.units.refinery.stock.iron +
        2 * (state.completed.craft_wire ?? 0)
    ).toBe(10);
  }
  expect(loads).toEqual(new Set([4, 2]));
  expect(state.hauled).toBe(6);
  expect(state.units.refinery.stock.iron).toBe(4);
  expect(state.units.press.stock.wire).toBe(9);
});

it('refuses circular feeds through intermediate belts or repeating manual routes', () => {
  const { sites, state, unit, plan } = colony();
  state.lines = [belt('in', 'mill'), belt('in', 'out'), belt('out', 'drill')];
  expect(plan().status).toContain('return belt');
  state.lines.pop();
  sites.push(site('manual', 'hauler_01', 15));
  Object.assign(unit('manual'), { sourceId: 'out', destinationId: 'drill', itemId: 'iron_ore' });
  expect(plan().status).toContain('reverse route');
  unit('manual').itemId = 'iron';
  expect(plan().job).toMatchObject({ sourceId: 'drill', destinationId: 'in' });
});

it('rotates sustained shortages even if the nearest processor consumes each delivery at once', () => {
  const { state, sites, unit, plan } = colony(20);
  sites.push(site('remote', 'replicator_01', 48));
  Object.assign(unit('remote'), { recipeId: 'refine_iron_ore', batches: 20 });
  const destinations = [];
  for (let i = 0; i < 4; i++) {
    const job = plan().job;
    destinations.push(job?.destinationId);
    state.hauled += job?.quantity ?? 0;
  }
  expect(destinations).toEqual(['mill', 'remote', 'mill', 'remote']);
});

it('recognizes prior outputs once after a belt discharges, including after a recipe change', () => {
  const { sites, unit, mill, plan, processor } = colony(0);
  processor.factoryLayout = 1;
  delete mill.recipeId;
  mill.bays = [
    { kind: 'mill', recipeId: 'refine_iron_ore', batches: 0, progress: 0 },
    { kind: 'press', recipeId: 'craft_wire', batches: 0, progress: 0 },
  ];
  mill.belts = [{ from: 0, to: 1, item: 'iron', cargo: { quantity: 1, progress: 0.75 } }];
  advanceFactoryBelts(mill, 1, 'mill');
  expect(mill.produced).toBeUndefined();
  mill.belts = [{ from: 0, to: -1, item: 'iron', cargo: { quantity: 1, progress: 0.75 } }];
  advanceFactoryBelts(mill, 1, 'mill');
  advanceFactoryBelts(mill, 1, 'mill');
  expect(mill.produced).toEqual({ iron: 1 });
  mill.belts = [];
  mill.bays[0] = { kind: 'mill', recipeId: 'refine_silica_ore', batches: 0, progress: 0 };
  sites.push(site('press', 'replicator_01', 32));
  Object.assign(unit('press'), { recipeId: 'craft_wire', batches: 1 });
  expect(plan().job).toMatchObject({
    sourceId: 'mill',
    destinationId: 'press',
    itemId: 'iron',
    quantity: 1,
  });
});

it('reserves the extra slot needed when two iron become three wire', () => {
  const { processor, mill, unit, drill, plan } = colony();
  processor.blueprintId = 'replicator_01';
  mill.recipeId = 'craft_wire';
  mill.stock.water = 62;
  drill.blueprintId = 'replicator_01';
  unit('drill').recipeId = 'refine_iron_ore';
  unit('drill').stock.iron = 3;
  expect(plan().status).toContain('space');
  mill.stock.water--;
  expect(plan().job).toMatchObject({ itemId: 'iron', quantity: 2 });
});

it('hauls only harvested biomass from the tray without copying it to a second buffer', () => {
  const state = newProduction();
  const sites = [
    site('garden', 'hydroponics_01', -19),
    site('mill', 'replicator_01', 20),
    site('truck', 'hauler_01', 0),
  ];
  const tray = newSoyTray(14);
  state.soy = { garden: tray };
  Object.assign(unitFor(state, 'mill'), { recipeId: 'sort_soy_seeds', batches: 1 });
  const truck = unitFor(state, 'truck');
  truck.autopilot = true;
  expect(freightDispatch(state, sites, sites[2]).job).toBeUndefined();
  for (let i = 0; i < 2 * SOY_SECONDS; i++) advanceSoy(tray, 1);
  for (let i = 0; i < 180; i++) {
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      {
        engineOrigin: { x: 0, z: 0 },
        ground: { sample: () => 0, obstacles: [] },
      }
    );
    expect(
      tray.biomass +
        (truck.cargo?.quantity ?? 0) +
        (state.units.mill.stock.biomass ?? 0) +
        (state.completed.sort_soy_seeds ?? 0)
    ).toBe(2);
  }
  expect(state.hauled).toBe(1);
  expect(state.units.mill.stock.soy_seed).toBe(14);
  expect(tray).toMatchObject({ biomass: 1, planted: 14, soil: true });
  expect(state.units.garden?.stock.biomass).toBeUndefined();
});
