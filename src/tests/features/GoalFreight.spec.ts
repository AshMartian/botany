import {
  newOreState,
  discoverOre,
  claimOre,
  bankOre,
  ORE_VOLUME_PER_UNIT,
} from '@/models/terrain/UndergroundOre';
import { expect, it } from 'vitest';
import { BELT_TRAVEL, type SiteLine } from '@/models/building/SitePlan';
import { freightDispatch } from '@/models/machines/FreightDispatch';
import { goalBelt, settleGoalDelivery } from '@/models/machines/GoalFreight';
import {
  setManualFreight,
  switchAutopilot,
  validFreightOrder,
} from '@/models/machines/FreightOrders';
import {
  advanceProduction,
  restoreProduction,
  newProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import { advanceTransfers, beltItem } from '@/models/machines/TransferFlow';

function belt(from: string, to: string, item: string, auto = false): SiteLine {
  return {
    kind: 'belt',
    id: from + to + item,
    from,
    to,
    item,
    auto,
    paused: false,
    reserve: 0,
    fast: false,
    sections: 1,
    bends: [],
    progress: BELT_TRAVEL - 1,
  };
}

function colony() {
  const state = newProduction();
  const site = (id: string, blueprintId: string, x: number): ProductionSite => ({
    id,
    blueprintId,
    position: { x, y: 0, z: 0 },
  });
  const truck = site('truck', 'hauler_01', 0);
  const bench = site('bench', 'replicator_01', 10);
  const sites = [
    truck,
    bench,
    site('mill', 'refinery_01', -10),
    site('rig', 'excavator_01', -20),
    site('helper', 'hauler_01', -15),
    site('store', 'storage_depot_01', 18),
  ];
  const live = new Map(sites.map((s) => [s.id, s]));
  const unit = (id: string) => unitFor(state, id);
  const raw = { from: 'rig', to: 'mill', item: 'iron_ore', amount: 2 };
  const metal = { from: 'mill', to: 'bench', item: 'iron', amount: 2 };
  unit('bench').goal = { recipeId: 'craft_wire', batches: 1, remaining: 1, routes: [raw, metal] };
  Object.assign(unit('bench'), { recipeId: 'craft_wire', batches: 1, supplyFor: 'bench' });
  Object.assign(unit('mill'), { recipeId: 'refine_iron_ore', batches: 1, supplyFor: 'bench' });
  unit('rig').stock.iron_ore = 8;
  unit('truck').autopilot = true;
  return {
    state,
    raw,
    metal,
    unit,
    bench,
    plan: () => freightDispatch(state, sites, truck).job,
    tick: () => advanceTransfers(state, live, () => 1, 1),
  };
}

it('collects refinery output even after the refinery switches back to its default job', () => {
  const { state, plan, unit, raw, metal } = colony();
  const job = plan();
  expect(job).toMatchObject({
    sourceId: 'rig',
    destinationId: 'mill',
    itemId: 'iron_ore',
    quantity: 2,
  });
  Object.assign(unit('helper'), job, { autopilot: true, dispatchQuantity: 2 });
  expect(plan()).toBeUndefined();
  unit('helper').cargo = { itemId: 'iron_ore', quantity: 2, remaining: 0 };
  expect(plan()).toBeUndefined();
  settleGoalDelivery(state, 'rig', 'mill', 'iron_ore', 2);
  expect(raw.amount).toBe(0);
  unit('mill').stock.iron = 5;
  unit('mill').recipeId = 'refine_silica_ore';
  expect(plan()).toMatchObject({
    sourceId: 'mill',
    destinationId: 'bench',
    itemId: 'iron',
    quantity: 2,
  });
  expect(metal.amount).toBe(2);
});

it('respects direct belt pauses, stock reserves and refinery intake limits', () => {
  const { state, plan, unit, tick, raw } = colony();
  const line = belt('rig', 'mill', 'iron_ore');
  state.lines = [line];
  expect(goalBelt(state, 'rig', 'mill', 'iron_ore')).toBe(true);
  line.paused = true;
  expect(goalBelt(state, 'rig', 'mill', 'iron_ore')).toBe(false);
  expect(plan()).toBeUndefined();
  line.paused = false;
  line.reserve = 8;
  tick();
  expect(raw.amount).toBe(2);
  expect(plan()).toBeUndefined();
  state.lines = [];
  unit('mill').stock.iron_ore = 3;
  expect(plan()?.quantity).toBe(1);
  unit('mill').queueSlot = -1;
  expect(plan()).toBeUndefined();
});

it('routes mixed belts to the requested item, reserves the input and settles the deficit once', () => {
  const { state, unit, tick, bench, metal } = colony();
  const auto = belt('mill', 'bench', 'regolith', true);
  const second = belt('mill', 'bench', 'iron');
  const exportLine = belt('bench', 'store', 'iron', true);
  state.lines = [auto, second, exportLine];
  unit('mill').stock = { aluminium: 6, iron: 9 };
  Object.assign(unit('helper'), {
    destinationId: 'bench',
    cargo: { itemId: 'iron', quantity: 1, remaining: 0 },
  });
  expect(beltItem(state, auto, bench)).toBe('iron');
  tick();
  expect(metal.amount).toBe(1);
  expect(unit('bench').stock.iron).toBe(1);
  for (let i = 0; i < 10; i++) tick();
  expect(unit('bench').stock).toEqual({ iron: 1 });
  expect(unit('store').stock).toEqual({});
  expect(unit('mill').stock).toEqual({ aluminium: 6, iron: 8 });
});

it('keeps dedicated goal haulers separate from construction, manual and normal orders', () => {
  const { unit, plan, raw } = colony();
  const truck = unit('truck');
  truck.goalHaul = true;
  raw.from = 'store';
  unit('store').stock.iron_ore = 3;
  expect(plan()?.sourceId).toBe('store');
  unit('store').stock.iron_ore = 0;
  expect(plan()).toBeUndefined();
  expect(validFreightOrder(truck, [])).toBe(true);
  switchAutopilot(truck, true);
  expect(truck.goalHaul).toBeUndefined();
  truck.buildHaul = true;
  expect(plan()).toBeUndefined();
  delete truck.buildHaul;
  truck.goalHaul = true;
  setManualFreight(truck);
  expect(truck.goalHaul).toBeUndefined();
});

it('drives ore to the refinery and iron to the bench, resumes cargo after reload and parks', () => {
  const state = newProduction();
  const positions = [
    ['truck', 'hauler_01', 0],
    ['mill', 'refinery_01', -10],
    ['bench', 'replicator_01', 12],
    ['rig', 'excavator_01', -22],
  ] as const;
  const sites = positions.map(([id, blueprintId, x]) => ({
    id,
    blueprintId,
    position: { x, y: 0, z: 0 },
  }));
  const unit = (id: string) => unitFor(state, id);
  unit('rig').stock.iron_ore = 4;
  unit('bench').goal = { recipeId: 'craft_wire', batches: 1, remaining: 1, routes: [] };
  const loaded = new Set<string>();
  for (let i = 0; i < 450 && unit('bench').goal?.remaining; i++) {
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      {
        engineOrigin: { x: 0, z: 0 },
        ground: { sample: () => 0, obstacles: [] },
        excavate: () => false,
      }
    );
    const cargo = unit('truck').cargo;
    if (cargo && !loaded.has(cargo.itemId)) {
      loaded.add(cargo.itemId);
      Object.assign(state, restoreProduction(JSON.parse(JSON.stringify(state))));
      expect(unit('truck').cargo).toEqual(cargo);
    }
  }
  expect([...loaded], JSON.stringify(state.units)).toEqual(['iron_ore', 'iron']);
  expect(unit('bench').goal?.remaining, JSON.stringify(state.units)).toBe(0);
  expect(unit('bench').stock.wire).toBe(3);
  expect(unit('mill').produced?.iron).toBe(2);
  expect(state.hauled).toBe(6);
  expect(unit('truck').motion?.odometer).toBeGreaterThan(60);
  expect(unit('truck').energyWh).toBeLessThan(200);
  expect(unit('truck').autopilot).toBeFalsy();
});

it.each(['belt', 'rover'])(
  'mines a surveyed vein, sends ore from the dock by %s and refined silicon by rover',
  (transport) => {
    const state = newProduction();
    const positions = [
      ['truck', 'hauler_01', -22],
      ['mill', 'refinery_01', 2],
      ['bench', 'replicator_01', -12],
      ['rig', 'excavator_01', 12],
    ] as const;
    const sites = positions.map(([id, blueprintId, x]) => ({
      id,
      blueprintId,
      position: { x, y: 0, z: 0 },
    }));
    const unit = (id: string) => unitFor(state, id);
    const id = 'ore-v1:raster:384:192';
    state.ore = discoverOre(newOreState(), [
      {
        id,
        itemId: 'silica_ore',
        center: { x: 9228, y: -8, z: 4620 },
        surfaceY: 0,
        radius: 3.7,
        capacity: 48,
        spent: 0,
      },
    ]);
    if (transport === 'belt') state.lines = [belt('rig', 'mill', 'regolith', true)];
    unit('bench').goal = { recipeId: 'craft_silicon_wafer', batches: 1, remaining: 1, routes: [] };
    let returning = false;
    for (let i = 0; i < 400 && unit('bench').goal?.remaining; i++) {
      advanceProduction(
        state,
        sites,
        () => 1,
        {},
        {
          engineOrigin: { x: 0, z: 0 },
          ground: { sample: () => 0, obstacles: [] },
          mobileDrill: true,
          mineOre: (_, draft) => {
            // Substitute a single successful terrain cut. Debits, drill travel,
            // dock inventory, all freight and processor work use the real tick.
            const ore = draft.ore;
            if (!ore) throw new Error('Missing ore ledger');
            bankOre(ore, id, ORE_VOLUME_PER_UNIT);
            expect(claimOre(ore, id, 1)).toBe(1);
            return { itemId: 'silica_ore', status: 'Mined' };
          },
          excavate: () => false,
        }
      );
      const returningLoad = unit('rig').drill?.item;
      if (returningLoad && !returning) {
        returning = true;
        expect(unit('rig').stock.silica_ore ?? 0).toBe(0);
        expect(unit('mill').stock.silica_ore ?? 0).toBe(0);
        Object.assign(state, restoreProduction(JSON.parse(JSON.stringify(state))));
      }
    }
    expect(returning, JSON.stringify(state.units)).toBe(true);
    expect(unit('bench').stock.silicon_wafer, JSON.stringify(state.units)).toBe(2);
    expect(state.ore.deposits[id].spent).toBe(4);
    expect(state.hauled).toBe(transport === 'belt' ? 2 : 6);
  }
);

it('holds intermediate parts for the final assembly even with a live outbound belt', () => {
  const { state, unit, tick } = colony();
  unit('bench').goal = { recipeId: 'craft_solar_cell', batches: 1, remaining: 1, routes: [] };
  unit('bench').stock.silicon_wafer = 3;
  unit('bench').produced = { silicon_wafer: 3 };
  state.lines = [belt('bench', 'store', 'silicon_wafer', true)];
  for (let i = 0; i < 10; i++) tick();
  expect(unit('bench').stock.silicon_wafer).toBe(2);
  expect(unit('store').stock.silicon_wafer).toBe(1);
  delete unit('bench').goal;
  for (let i = 0; i < 10; i++) tick();
  expect(unit('store').stock.silicon_wafer).toBe(3);
});

it('credits an earlier in-flight pickup after a source change and remembers a parked truck', () => {
  const { state, raw, unit, plan } = colony();
  raw.from = 'store';
  unit('store').stock.iron_ore = 4;
  unit('mill').stock.iron_ore = 1;
  settleGoalDelivery(state, 'rig', 'mill', 'iron_ore', 1);
  expect(plan()?.quantity).toBe(1);
  setManualFreight(unit('truck'));
  unit('truck').goalOptOut = true;
  expect(restoreProduction(JSON.parse(JSON.stringify(state))).units.truck.goalOptOut).toBe(true);
});

it('releases loaded goal cargo from the source reserve without releasing pending pickup stock', async () => {
  const { state, unit, tick } = colony();
  unit('bench').goal!.routes = [{ from: 'rig', to: 'mill', item: 'iron_ore', amount: 2 }];
  unit('rig').stock.iron_ore = 2; // Two other units have already been loaded.
  Object.assign(unit('helper'), { sourceId: 'rig', destinationId: 'mill', itemId: 'iron_ore',
    autopilot: true, cargo: { itemId: 'iron_ore', quantity: 2, remaining: 0 } });
  state.lines = [belt('rig', 'store', 'iron_ore', true)];
  for (let i = 0; i < 5; i++) tick();
  expect(unit('store').stock.iron_ore).toBe(2);
  expect(unit('helper').cargo?.quantity).toBe(2);
  expect(unit('bench').goal!.routes[0].amount).toBe(2);
  settleGoalDelivery(state, 'rig', 'mill', 'iron_ore', 2);
  expect(unit('bench').goal!.routes[0].amount).toBe(0);
});

it('does not mistake an incompatible saved Auto belt for a usable goal route', () => {
  const { state } = colony();
  state.lines = [belt('ice', 'mill', 'iron_ore', true)];
  const sites: ProductionSite[] = [
    { id: 'ice', blueprintId: 'polar_harvester_01', position: { x: 0, y: 0, z: 0 } },
    { id: 'mill', blueprintId: 'refinery_01', position: { x: 10, y: 0, z: 0 } },
  ];
  expect(goalBelt(state, 'ice', 'mill', 'iron_ore', true, sites)).toBe(false);
  state.lines[0].auto = false;
  expect(goalBelt(state, 'ice', 'mill', 'iron_ore', true, sites)).toBe(true);
});

it('allows another haul to use stock left after a pending goal pickup', () => {
  const { state, unit } = colony();
  unit('bench').goal!.routes = [{ from: 'rig', to: 'mill', item: 'iron_ore', amount: 2 }];
  unit('rig').stock.iron_ore = 4;
  Object.assign(unit('helper'), { sourceId: 'rig', destinationId: 'mill', itemId: 'iron_ore',
    autopilot: true, dispatchQuantity: 2 });
  Object.assign(unit('other'), { recipeId: 'refine_iron_ore', batches: 1 });
  const sites: ProductionSite[] = [
    { id: 'truck', blueprintId: 'hauler_01', position: { x: 0, y: 0, z: 0 } },
    { id: 'helper', blueprintId: 'hauler_01', position: { x: -5, y: 0, z: 0 } },
    { id: 'rig', blueprintId: 'excavator_01', position: { x: -10, y: 0, z: 0 } },
    { id: 'mill', blueprintId: 'refinery_01', position: { x: 10, y: 0, z: 0 } },
    { id: 'other', blueprintId: 'refinery_01', position: { x: 20, y: 0, z: 0 } },
    { id: 'bench', blueprintId: 'replicator_01', position: { x: 30, y: 0, z: 0 } },
  ];
  expect(freightDispatch(state, sites, sites[0]).job).toMatchObject({ sourceId: 'rig', destinationId: 'other', itemId: 'iron_ore', quantity: 2 });
});
