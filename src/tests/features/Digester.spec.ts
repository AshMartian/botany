import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { it, expect } from 'vitest';
import { COMPOSTER, AWAIT_NUTRIENTS, newBiosphere } from '@/models/biology/Biosphere';
import { type SiteLine, port } from '@/models/building/SitePlan';
import { FOOD_LIFE } from '@/models/machines/Freshness';
import { organicRoom } from '@/models/machines/OrganicInlet';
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
    { itemId: 'spoiled_food', quantity: 1 },
    { itemId: 'biomass', quantity: 1, alternative: true },
  ]);
  stock.water = 1;
  stock.food = 1;
  run(data, DIGEST_SECONDS / 2);
  expect(read()).toMatchObject({ state: 'running', progress: 0.5 });
  run(data, DIGEST_SECONDS / 2);
  expect(read()).toMatchObject({ state: 'ready', label: '1 nutrients · 1 methane' });
});

it('loads food by hand, delivers nutrients and persists two enriched soil', async () => {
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
  expect(await production.transfer(reclaimer.id, 'enriched_soil', 2, 'withdraw')).toBe(true);
  production.$reset();
  expect(await production.load()).toBe(true);
  expect(pack.getItemById('enriched_soil')?.quantity).toBe(2);
  expect(pack.getItemById('methane')?.quantity).toBe(1);
  expect(production.data.units.reclaimer.stock).toEqual({
    nutrients: 0,
    regolith: 0,
    enriched_soil: 0,
  });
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
  unitFor(state, 'store').stock = { food: 1, spoiled_food: 1, biomass: 1, water: 2 };
  unitFor(state, 'reclaimer').stock = { regolith: 2 };
  unitFor(state, 'gen').stock = { oxygen: 4 };
  run(state, 4, sites);
  expect(state.units.digester.stock).toEqual({ spoiled_food: 1 });
  run(state, 35, sites);
  state = reload(state);
  run(state, 100, sites);
  expect(state.units.soil.stock.enriched_soil).toBe(4);
  expect(state.biology?.waste).toBe(10);
  expect(state.units.store.stock).toEqual({ food: 1, spoiled_food: 0, biomass: 0, water: 0 });
  expect(state.units.digester.stock).toEqual({
    spoiled_food: 0,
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
      enriched_soil: 2,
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

it.each(['storage_depot_01', 'hydroponics_01', 'freezer_01', 'restaurant_01', 'grocery_01'])(
  'routes only spoiled food from %s to an automatic digester',
  (blueprint) => {
    const state = newProduction();
    const source = site('source', blueprint, -8);
    const sites = [source, digester];
    state.lines = [line('source', 'digester')];
    unitFor(state, source.id).stock = { food: 1, spoiled_food: 1 };
    unitFor(state, digester.id).stock = { water: 2 };
    run(state, 80, sites);
    expect(state.units.source.stock).toEqual({ food: 1, spoiled_food: 0 });
    expect(state.units.digester.stock).toEqual({
      spoiled_food: 0,
      water: 1,
      methane: 1,
      nutrients: 1,
    });
  }
);

it('honors an explicit fresh-food line without exporting meal counter reservations', () => {
  const state = newProduction();
  const chest = site('chest', 'freezer_01', -8);
  const counter = site('counter', 'restaurant_01', 8);
  state.lines = [chest, counter].map((s) => ({
    ...line(s.id, 'digester'),
    auto: false,
    item: 'food',
  }));
  for (const source of [chest, counter]) unitFor(state, source.id).stock.food = 1;
  unitFor(state, digester.id).stock.water = 2;
  run(state, 80, [chest, counter, digester]);
  expect(state.units.counter.stock.food).toBe(1);
  expect(state.units.chest.stock.food).toBe(0);
  expect(state.units.digester.stock).toMatchObject({ water: 1, nutrients: 1, methane: 1 });
  expect(state.units.digester.foodAges).toBeUndefined();
});

it('prioritizes waste over biomass on junction routes without consuming the last water slot', () => {
  const state = newProduction();
  const store = site('store', 'storage_depot_01', -8);
  state.lines = [line('store', 'joint'), line('joint', 'digester')];
  state.conveyorJunctions = [{ id: 'joint', globalPosition: { x: -4, y: 0.29, z: 0 } }];
  unitFor(state, store.id).stock = { food: 1, spoiled_food: 1, biomass: 1 };
  run(state, 1, [store, digester]);
  expect(state.conveyorParcels?.[0]?.item).toBe('spoiled_food');
  run(state, 20, [store, digester]);
  expect(state.units.digester.stock.spoiled_food).toBe(1);
  expect(organicRoom(DIGESTER, { nutrients: 7 }, 'spoiled_food', 8)).toBe(0);
  expect(organicRoom(DIGESTER, { spoiled_food: 7 }, 'water', 8)).toBe(1);
});

it('preserves the oldest portion on a belt, spoils it in transit and forwards the waste', () => {
  let state = newProduction();
  const store = site('store', 'storage_depot_01', -16);
  const grocery = site('shop', 'grocery_01', -8);
  const sites = [store, grocery, digester];
  state.lines = [line('store', 'joint'), line('joint', 'shop'), line('shop', 'digester')];
  state.conveyorJunctions = [{ id: 'joint', globalPosition: { x: -12, y: 0.29, z: 0 } }];
  const shelf = unitFor(state, store.id);
  shelf.stock.food = 2;
  shelf.foodAges = { 0: 1, [FOOD_LIFE - 2]: 1 };
  unitFor(state, digester.id).stock.water = 1;
  run(state, 1, sites);
  expect(state.conveyorParcels?.[0]?.foodAges).toEqual({ [FOOD_LIFE - 1]: 1 });
  state = reload(state);
  run(state, 1, sites);
  expect(state.conveyorParcels?.[0]?.item).toBe('spoiled_food');
  state = reload(state);
  run(state, 90, sites);
  expect(state.conveyorParcels).toHaveLength(0);
  expect(state.units.shop.stock).toEqual({ spoiled_food: 0, food: 1 });
  expect(state.units.digester.stock).toMatchObject({ nutrients: 1, methane: 1 });
});

it.each([true, false])('delivers exactly one enriched soil dose to a garden (Auto %s)', (auto) => {
  const state = newProduction();
  const garden = site('garden', 'hydroponics_01', 16);
  state.lines = [{ ...line('reclaimer', 'garden'), auto, item: 'enriched_soil' }];
  unitFor(state, reclaimer.id).stock = { enriched_soil: 2, soil: 1 };
  run(state, 16, [reclaimer, garden]);
  expect(state.units.garden.stock).toEqual({ enriched_soil: 1 });
  expect(state.units.reclaimer.stock).toEqual({ enriched_soil: 1, soil: 1 });
});

it('holds expired portions for a connected digester even when a mixed depot line runs first', () => {
  const state = newProduction();
  const garden = site('garden', 'hydroponics_01', -8);
  const store = site('store', 'storage_depot_01', -16);
  state.lines = [line('garden', 'store'), line('garden', 'digester')];
  unitFor(state, garden.id).stock = { spoiled_food: 2, food: 1 };
  run(state, 20, [garden, store, digester]);
  expect(state.units.store.stock).toEqual({ food: 1 });
  expect(state.units.digester.stock).toEqual({ spoiled_food: 1 });
  expect(state.units.garden.stock).toEqual({ spoiled_food: 1, food: 0 });
});

it('turns an expired garden ration into five new meals over four harvests without pack transfers', async () => {
  const { growSoy } = await import('@/stores/soyActions');
  const { newSoyTray } = await import('@/models/biology/Soy');
  const { ColonyDraft } = await import('@/services/ColonySession');
  const { initial } = await import('@/models/ColonyState');
  const garden = site('garden', 'hydroponics_01', -8);
  const sites = [garden, digester, reclaimer];
  let production = newProduction();
  production.soy = { garden: newSoyTray(14) };
  production.biology = newBiosphere();
  production.lines = [
    line('garden', 'digester'),
    line('digester', 'reclaimer'),
    line('reclaimer', 'garden'),
  ];
  const bin = unitFor(production, garden.id);
  bin.stock.food = 1;
  bin.foodAges = { [FOOD_LIFE - 1]: 1 };
  unitFor(production, digester.id).stock.water = 1;
  unitFor(production, reclaimer.id).stock.regolith = 1;
  run(production, 20, sites);
  production = reload(production);
  run(production, 65, sites);
  expect(production.units.garden.stock.enriched_soil).toBe(1);
  expect(production.units.digester.stock.methane).toBe(1);
  expect(production.units.reclaimer.stock.enriched_soil).toBe(1);
  const colony = new ColonyDraft(initial());
  colony.data.food = 1;
  const water = new Map([
    ['garden', { litresPerMinute: 1, clients: 1, links: [], status: 'Irrigating', storedDelta: 0, drawn: 0 }],
  ]);
  const draft = { production, colony, items: [], polarSpent: {} };
  for (let i = 0; i < 120; i++) {
    run(production, 1, sites);
    growSoy(draft, sites, water);
  }
  expect(reload(production).units.garden.stock.food).toBe(5);
  expect(production.soy?.garden.harvests).toBe(4);
  expect(draft.items).toEqual([]);
});
