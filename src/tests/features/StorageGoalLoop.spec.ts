import { expect, it } from 'vitest';
import {
  advanceProduction,
  bufferCapacity,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionNavigation,
} from '@/models/machines/Production';
import {
  bankOre,
  claimOre,
  discoverOre,
  newOreState,
  ORE_VOLUME_PER_UNIT,
} from '@/models/terrain/UndergroundOre';

function colony() {
  const state = newProduction();
  const unit = (id: string) => unitFor(state, id);
  const site = (id: string, blueprintId: string, x: number, z = 0) => ({
    id,
    blueprintId,
    position: { x, y: 0, z },
  });
  const sites = [site('bench', 'replicator_01', -12), site('store', 'storage_depot_01', -12, 12)];
  const navigation: ProductionNavigation = {
    engineOrigin: { x: 0, z: 0 },
    ground: { sample: () => 0, obstacles: [] },
    excavate: () => false,
  };
  unit('bench').goal = {
    recipeId: 'craft_wire',
    batches: 1,
    remaining: 1,
    routes: [],
    storage: { id: 'store', target: 5 },
  };
  function tick(steps = 1) {
    for (let i = 0; i < steps; i++) advanceProduction(state, sites, () => 1, {}, navigation);
  }
  function reload() {
    Object.assign(state, restoreProduction(JSON.parse(JSON.stringify(state))));
    expect(unit('bench').goal?.storage).toEqual({ id: 'store', target: 5 });
  }
  return { state, unit, site, sites, navigation, tick, reload };
}

it('fills by belt, idles across reload and uses the spare before crafting another batch', () => {
  const { state, unit, tick, reload } = colony();
  state.lines = [
    {
      id: 'output',
      kind: 'belt',
      from: 'bench',
      to: 'store',
      item: 'wire',
      auto: false,
      progress: 0,
      sections: 2,
      fast: false,
      paused: false,
      reserve: 0,
      bends: [],
    },
  ];
  unit('bench').stock.iron = 10;
  tick(120);
  expect(unit('store').stock.wire).toBe(5);
  expect(unit('bench').stock).toMatchObject({ iron: 6, wire: 1 });
  reload();
  tick(80);
  expect(state.completed.craft_wire).toBe(2);
  expect(unit('bench').batches).toBe(0);
  expect(unit('store').stock.wire).toBe(5);

  unit('store').stock.wire--;
  tick(60);
  expect(unit('store').stock.wire).toBe(5);
  expect(state.completed.craft_wire).toBe(2);
  unit('store').stock.wire -= 2;
  tick(80);
  expect(unit('store').stock.wire).toBe(5);
  expect(unit('bench').stock).toMatchObject({ iron: 4, wire: 1 });
  expect(state.completed.craft_wire).toBe(3);
});

it('waits for depot space, then hauls just the missing unit and parks without crafting', () => {
  const { state, unit, sites, site, tick } = colony();
  sites.push(site('truck', 'hauler_01', -22));
  const store = unit('store');
  store.stock = { wire: 4, water: bufferCapacity('storage_depot_01') - 4 };
  unit('bench').stock = { iron: 4, wire: 3 };
  tick(60);
  expect(state.hauled).toBe(0);
  expect(unit('truck').cargo).toBeUndefined();
  const goal = unit('bench').goal;
  expect(goal).toMatchObject({ blocked: true, status: 'Make room in storage' });
  store.stock.water--;
  // The incoming load reserves the final slot without blocking its own delivery.
  let delivering = false;
  for (let i = 0; i < 120; i++) {
    tick();
    expect(goal?.blocked).toBeUndefined();
    delivering ||= goal?.status === 'Terr-D · delivering to storage';
  }
  expect(delivering).toBe(true);
  expect(goal?.status).toBe('Stocked · watching supply');
  expect(state.hauled).toBe(1);
  expect(unit('store').stock.wire).toBe(5);
  expect(unit('bench').stock).toEqual({ iron: 4, wire: 2 });
  expect(state.completed).toEqual({});
  expect(unit('truck').autopilot).toBeFalsy();
});

it('mines, refines and delivers with one rover, retaining in-flight output across reload', () => {
  const { state, unit, sites, site, tick, reload, navigation } = colony();
  sites.push(
    site('truck', 'hauler_01', -22),
    site('mill', 'refinery_01', 2),
    site('rig', 'excavator_01', 12)
  );
  const id = 'ore-v1:raster:384:192';
  state.ore = discoverOre(newOreState(), [
    {
      id,
      itemId: 'iron_ore',
      center: { x: 9228, y: -8, z: 4620 },
      surfaceY: 0,
      radius: 3.7,
      capacity: 48,
      spent: 0,
    },
  ]);
  navigation.mobileDrill = true;
  // Only the terrain cut is simulated. Drill travel, ore custody and production use real ticks.
  navigation.mineOre = (_, draft) => {
    if (!draft.ore) throw new Error('Missing ore ledger');
    bankOre(draft.ore, id, ORE_VOLUME_PER_UNIT);
    expect(claimOre(draft.ore, id, 1)).toBe(1);
    return { itemId: 'iron_ore', status: 'Mined' };
  };
  const loads = new Set<string>();
  for (let i = 0; i < 900 && unit('store').stock.wire !== 5; i++) {
    tick();
    const cargo = unit('truck').cargo;
    if (!cargo || loads.has(cargo.itemId)) continue;
    loads.add(cargo.itemId);
    if (cargo.itemId === 'wire') {
      reload();
      expect(unit('truck').cargo).toEqual(cargo);
      expect(unit('truck').destinationId).toBe('store');
    }
  }
  tick(80);
  expect([...loads], JSON.stringify(state.units)).toEqual(['iron_ore', 'iron', 'wire']);
  expect(unit('store').stock.wire).toBe(5);
  expect(unit('bench').stock.wire).toBe(1);
  expect(state.ore.deposits[id].spent).toBe(8);
  expect(state.completed).toEqual({ refine_iron_ore: 4, craft_wire: 2 });
  expect(state.hauled).toBe(8 + 4 + 5);
  expect(unit('truck').cargo).toBeUndefined();
  expect(unit('truck').autopilot).toBeFalsy();

  // Spend four after the entire chain parked. The one spare and one new batch refill it.
  reload();
  unit('store').stock.wire -= 4;
  tick(650);
  expect(unit('store').stock.wire, JSON.stringify(state.units)).toBe(5);
  expect(unit('bench').stock.wire ?? 0).toBe(0);
  expect(state.ore.deposits[id].spent).toBe(12);
  expect(state.completed).toEqual({ refine_iron_ore: 6, craft_wire: 3 });
  expect(state.hauled).toBe(12 + 6 + 9);
  expect(unit('truck').autopilot).toBeFalsy();
});
