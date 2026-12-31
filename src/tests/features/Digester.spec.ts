import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { it, expect } from 'vitest';
import { COMPOSTER, AWAIT_NUTRIENTS, newBiosphere } from '@/models/biology/Biosphere';
import { type SiteLine, port } from '@/models/building/SitePlan';
import { bufferCapacity } from '@/models/machines/FactoryFlow';
import { DIGESTER, DIGEST_SECONDS, digesterStatus } from '@/models/machines/Digester';
import { automationFlow } from '@/models/machines/AutomationFlow';
import { emptyBays, beltItems } from '@/models/machines/FactoryBays';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { METHANE_GENERATOR, methanePowerKw } from '@/models/machines/MethaneGenerator';
import {
  advanceProduction,
  newProduction,
  productionItem,
  restoreProduction,
  unitFor,
  type ProductionState,
  type ProductionSite,
} from '@/models/machines/Production';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';

function site(id: string, blueprintId: string, x = 0) {
  return {
    id,
    blueprintId,
    position: { x, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'food-cycle',
  };
}
const digester = site('digester', DIGESTER);
const reclaimer = site('reclaimer', COMPOSTER, 8);
const reload = (state: ProductionState) => restoreProduction(JSON.parse(JSON.stringify(state)));
function run(
  state: ProductionState,
  ticks: number,
  sites: ProductionSite[] = [digester],
  power = 1
) {
  for (let i = 0; i < ticks; i++) advanceProduction(state, sites, () => power, {});
}
function line(from: string, to: string, kind: SiteLine['kind'] = 'belt'): SiteLine {
  return {
    id: from + '-' + to,
    from,
    to,
    kind,
    ...(kind === 'belt'
      ? { auto: true, fromPort: 'buffer', toPort: 'buffer', surveyLength: 8 }
      : {}),
    item: kind === 'pipe' ? 'methane' : 'iron',
    progress: 0,
    reserve: 0,
    paused: false,
    bends: [],
    fast: false,
    sections: 1,
  };
}

it('holds stock through power loss and reload, paying once for both outputs', () => {
  let state = newProduction();
  const stock = unitFor(state, digester.id).stock;
  stock.biomass = 1;
  stock.food = 1;
  run(state, 60);
  expect(state.units.digester.progress).toBe(0);
  stock.water = 2;
  run(state, DIGEST_SECONDS - 1);
  run(state, 8, [digester], 0);
  expect(state.units.digester).toMatchObject({
    progress: DIGEST_SECONDS - 1,
    stock: { food: 1, biomass: 1, water: 2 },
  });
  state = reload(state);
  run(state, 1);
  expect(state.units.digester.stock).toEqual({
    food: 1,
    biomass: 0,
    water: 1,
    methane: 1,
    nutrients: 1,
  });
  run(state, 120);
  expect(reload(state).units.digester.stock).toEqual({
    food: 0,
    biomass: 0,
    water: 0,
    methane: 2,
    nutrients: 2,
  });
});

it('directs players to make room when outputs block a new batch', () => {
  const capacity = bufferCapacity(DIGESTER);
  expect(digesterStatus({ nutrients: capacity })).toBe('Take outputs');
  expect(digesterStatus({ methane: capacity - 1 })).toBe('Take outputs');
  expect(digesterStatus({ methane: capacity - 2 })).toBe('Load water');
  expect(digesterStatus({ nutrients: capacity - 2, water: 1, food: 1 })).toBe('Digesting food');
});

it('shows water and either feedstock, then switches to progress and collection', () => {
  const data = newProduction();
  const stock = unitFor(data, digester.id).stock;
  const read = () =>
    automationFlow({
      data,
      sites: [digester],
      disabled: {},
      circuits: new Map(),
      stored: {},
      efficiency: 1,
      level: 1,
    }).machines.get(digester.id);
  expect(read()?.missing).toEqual([
    { itemId: 'water', quantity: 1 },
    { itemId: 'biomass', quantity: 1 },
    { itemId: 'food', quantity: 1, alternative: true },
  ]);
  stock.water = 1;
  stock.food = 1;
  run(data, DIGEST_SECONDS / 2);
  expect(read()).toMatchObject({ state: 'running', progress: 0.5 });
  run(data, DIGEST_SECONDS / 2);
  expect(read()).toMatchObject({ state: 'ready', label: '1 nutrients · 1 methane' });
});

it('loads food by hand, delivers nutrients and persists two soil', async () => {
  localStorage.clear();
  setActivePinia(createPinia());
  const player = digester.placedByPlayerId;
  usePlayerStore().setPlayerId(player);
  const pack = useInventoryStore();
  await pack.initializeInventory(player);
  const production = useProductionStore();
  const sites = [digester, reclaimer];
  useBuildingStore().placedBuildings = sites;
  expect(await production.load()).toBe(true);
  for (const item of ['food', 'water', 'regolith']) {
    expect(await pack.addItem(player, productionItem(item))).toBe(1);
    expect(
      await production.transfer(
        item === 'regolith' ? reclaimer.id : digester.id,
        item,
        1,
        'deposit'
      )
    ).toBe(true);
  }
  const step = (seconds: number) =>
    production.transact(({ production }) => {
      run(production, seconds, sites);
      return '';
    });
  expect(await step(DIGEST_SECONDS)).toBe(true);
  for (const item of ['nutrients', 'methane']) {
    expect(await production.transfer(digester.id, item, 1, 'withdraw')).toBe(true);
  }
  expect(await production.transfer(reclaimer.id, 'nutrients', 1, 'deposit')).toBe(true);
  expect(await step(8)).toBe(true);
  expect(await production.transfer(reclaimer.id, 'soil', 2, 'withdraw')).toBe(true);
  production.$reset();
  expect(await production.load()).toBe(true);
  expect(pack.getItemById('soil')?.quantity).toBe(2);
  expect(pack.getItemById('methane')?.quantity).toBe(1);
  expect(production.data.units.reclaimer.stock).toEqual({ nutrients: 0, regolith: 0, soil: 0 });
  expect(production.data.units.digester.stock).toEqual({
    water: 0,
    food: 0,
    nutrients: 0,
    methane: 0,
  });
});

it('runs a mixed Auto inlet and routes nutrients, soil and usable methane to three destinations', () => {
  let state = newProduction();
  const sites = [
    site('store', 'storage_depot_01', -8),
    digester,
    reclaimer,
    site('soil', 'storage_depot_01', 16),
    site('gen', METHANE_GENERATOR.host, 4),
  ];
  state.lines = [
    line('store', 'digester'),
    line('digester', 'reclaimer'),
    line('reclaimer', 'soil'),
    line('digester', 'gen', 'pipe'),
  ];
  expect(port('pipe', DIGESTER, true, 'methane')).toBe(true);
  expect(port('pipe', DIGESTER, true, 'oxygen')).toBe(false);
  expect(port('pipe', DIGESTER, false, 'methane')).toBe(false);
  state.biology = { ...newBiosphere(), waste: 10 };
  unitFor(state, 'store').stock = { food: 1, biomass: 1, water: 2 };
  unitFor(state, 'reclaimer').stock = { regolith: 2 };
  unitFor(state, 'gen').stock = { oxygen: 4 };
  run(state, 39, sites);
  state = reload(state);
  run(state, 100, sites);
  expect(state.units.soil.stock.soil).toBe(4);
  expect(state.biology?.waste).toBe(10);
  expect(state.units.store.stock).toEqual({ food: 0, biomass: 0, water: 0 });
  expect(state.units.digester.stock).toEqual({
    food: 0,
    biomass: 0,
    water: 0,
    nutrients: 0,
    methane: 0,
  });
  expect(state.units.gen.stock).toEqual({ methane: 2, oxygen: 4 });
  expect(methanePowerKw(state.units.gen, 120, true)).toBe(12);
  expect(methanePowerKw(state.units.gen, 1, true)).toBe(0);
});

it.each(['digest_crop_residue', 'digest_soy_food'])(
  'feeds a second powered mill with %s and banks methane',
  (id) => {
    setActivePinia(createPinia());
    const sites: ProductionSite[] = [
      { ...site('plant', 'industrial_factory_01'), factoryLayout: 1 },
      site('sun', 'solar_array_01', 8),
    ];
    let state = newProduction();
    const plant = unitFor(state, 'plant');
    const feed = id === 'digest_crop_residue' ? 'biomass' : 'food';
    plant.stock = { [feed]: 1, water: 1, regolith: 1 };
    plant.bays = emptyBays();
    [id, 'enrich_soil'].forEach((recipeId, i) => {
      expect(useBuildingStore().canCraftRecipe(recipeId).ok).toBe(false);
      plant.bays![i] = { recipeId, kind: 'mill', batches: 1, progress: 0 };
    });
    expect(beltItems(plant.bays, 0, 1)).toContain('nutrients');
    plant.belts = [{ from: 0, to: 1, item: 'nutrients' }];
    run(state, 60, sites);
    expect(plant.stock).toEqual({ [feed]: 1, water: 1, regolith: 1 });
    state.lines = [line('sun', 'plant', 'wire')];
    for (let i = 0; i < 70; i++) {
      const energy = dispatchFactoryEnergy(state, sites, {});
      advanceProduction(
        state,
        sites,
        () => 1,
        {},
        undefined,
        undefined,
        1,
        energy.gridEfficiency,
        energy
      );
      if (i === 21) state = reload(state);
    }
    expect(state.units.plant.stock).toEqual({
      [feed]: 0,
      water: 0,
      regolith: 0,
      methane: 1,
      soil: 2,
    });
    expect(state.completed).toEqual({ [id]: 1, enrich_soil: 1 });
  }
);

it('keeps regolith for a dedicated nutrient line and resumes waste recycling when paused', () => {
  const state = newProduction();
  state.biology = { ...newBiosphere(), waste: 1 };
  state.lines = [line('digester', 'junction'), line('junction', 'reclaimer')];
  state.conveyorJunctions = [{ id: 'junction', globalPosition: { x: 4, y: 0.29, z: 0 } }];
  const sites = [digester, reclaimer];
  const u = unitFor(state, reclaimer.id);
  u.stock = { regolith: 1 };
  run(state, 20, sites);
  expect(u.status).toBe(AWAIT_NUTRIENTS);
  expect(u.stock).toEqual({ regolith: 1 });
  state.lines[0].paused = true;
  run(state, 8, sites);
  expect(state.biology.waste).toBe(0);
  expect(u.stock).toEqual({ regolith: 0, soil: 1 });
});
