import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it } from 'vitest';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { plotCost, presetPlan } from '@/models/building/FloorPlan';
import { furnishingCost, furnishingCosts, kits } from '@/models/building/InteriorLayout';
import { quoteLine, type LineDraft } from '@/models/building/SitePlan';
import { bayCatalog, emptyBays } from '@/models/machines/FactoryBays';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { routeWater, survey } from '@/models/machines/Irrigation';
import { materialId } from '@/models/machines/MaterialAccess';
import {
  advanceProduction,
  newProduction,
  productionItem,
  recipeInputs,
  restoreProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import { REGOLITH_CELL_CAPACITY } from '@/models/machines/ResourceBudgets';
import { planMaterials } from '@/models/machines/Progression';
import { AIR, airAt } from '@/models/scene/Climate';
import { useProductionStore } from '@/stores/productionStore';
import { planPantry, useColonyStore } from '@/stores/colonyStore';
import { computePowerGridStats } from '@/stores/machineStore';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

type Bill = Record<string, number>;
const show = (...values: unknown[]) => {
  if (process.env.COLONY_ECONOMY_REPORT) console.info(...values);
};
const site = (id: string, blueprintId: string, x: number, z = 0): ProductionSite => ({
  id,
  blueprintId,
  position: { x, y: 0, z },
  factoryLayout: blueprintId === 'industrial_factory_01' ? 1 : undefined,
});
function bill(ids: string[], extras: Bill[] = []) {
  const total: Bill = {};
  const buildings = ids.map((id) => {
    const bp = BuildRegistry.getById(id);
    if (!bp) throw Error('Missing building ' + id);
    return bp.resourceCost;
  });
  for (const cost of [...buildings, ...extras]) {
    for (const [name, amount] of Object.entries(cost)) total[name] = (total[name] ?? 0) + amount;
  }
  return total;
}

// Replay each batch against concrete inventory IDs. A planner can quote the right total
// and still double-spend stock or list an order before its prerequisites.
function replay(cost: Bill) {
  const plan = planMaterials(cost, {});
  const stock: Bill = {};
  const spend = (id: string, amount: number) => {
    expect(Number.isInteger(amount) && amount > 0, id).toBe(true);
    expect(stock[id] ?? 0, id).toBeGreaterThanOrEqual(amount);
    stock[id] -= amount;
  };
  for (const [name, amount] of Object.entries(plan.gather)) {
    const id = materialId(name);
    expect(productionItem(id).name).toBe(name);
    stock[id] = amount;
  }
  let batches = 0;
  for (const step of plan.steps) {
    const recipe = CraftingRegistry.getById(step.recipeId);
    if (!recipe) throw Error('Unknown recipe ' + step.recipeId);
    for (const [id, amount] of Object.entries(recipeInputs(step.recipeId)))
      spend(id, amount * step.batches);
    const id = recipe.outputItemId;
    stock[id] = (stock[id] ?? 0) + recipe.outputQuantity * step.batches;
    batches += step.batches;
  }
  for (const [name, amount] of Object.entries(cost)) spend(materialId(name), amount);
  return { ...plan, batches };
}

it('can fund every configured recipe and blueprint from its quoted inputs', () => {
  const { designs, recipes } = new FabricationCatalog();
  show(designs.length, 'designs', recipes.length, 'recipes');
  for (const recipe of recipes) {
    if (recipe.requiresBuildingId)
      expect(BuildRegistry.getById(recipe.requiresBuildingId), recipe.name).toBeDefined();
    expect(productionItem(recipe.outputItemId).id).toBe(recipe.outputItemId);
    const plan = replay(recipe.inputs);
    show(
      recipe.name,
      recipe.inputs,
      'per',
      recipe.outputQuantity,
      recipe.outputItemId,
      recipe.automationOnly ?? recipe.requiresBuildingId ?? 'hand',
      plan.gather
    );
  }
  for (const bp of designs) {
    const { gather, batches } = replay(bp.resourceCost);
    show(bp.id, bp.name, bp.resourceCost, gather, batches);
  }
  for (const [key, cost] of Object.entries(furnishingCosts)) show(key, cost, replay(cost).gather);
  for (const [key, parts] of Object.entries(kits)) {
    const cost = furnishingCost(parts);
    show('Kit', key, cost, replay(cost).gather);
  }
  for (const style of ['Court', 'Wing', 'Spire']) {
    const cost = plotCost(bill(['residential_tower_01']), presetPlan(style));
    show('Tower', style, cost, replay(cost).gather);
  }
  for (const bay of Object.values(bayCatalog)) show(bay.name, bay.cost, replay(bay.cost).gather);
  const start = bill(['replicator_01', 'solar_array_01', 'excavator_01']);
  show('Bootstrap', start, replay(start));
});

// Item graphs alone miss machine lockouts, e.g. a factory requiring parts that
// can only be manufactured inside that factory. This is a reachability test,
// independent of placement, level, available quantities or elapsed research.
it('can reach each design without already owning a machine needed to make its parts', () => {
  const catalog = new FabricationCatalog();
  const built = new Set<string>(),
    made = new Set<string>(),
    routes = new Set<string>();
  const available = (cost: Bill) =>
    Object.keys(cost).every((name) => {
      const id = catalog.id(name);
      return (
        made.has(id) ||
        catalog.gathering(id).some((source) => !source.station || built.has(source.station))
      );
    });
  let previous = -1;
  while (previous !== built.size + made.size) {
    previous = built.size + made.size;
    for (const bp of catalog.designs) if (available(bp.resourceCost)) built.add(bp.id);
    for (const recipe of catalog.recipes) {
      if (recipe.requiresBuildingId && !built.has(recipe.requiresBuildingId)) continue;
      if (
        recipe.automationOnly &&
        !catalog
          .stations(recipe)
          .some(({ bp, bay }) => built.has(bp.id) && (!bay || available(bay.cost)))
      )
        continue;
      if (available(recipe.inputs)) {
        made.add(recipe.outputItemId);
        routes.add(recipe.id);
      }
    }
  }
  expect(catalog.designs.filter((bp) => !built.has(bp.id))).toEqual([]);
  expect(catalog.recipes.filter((r) => !routes.has(r.id))).toEqual([]);
});

type Connection = Pick<LineDraft, 'kind' | 'from' | 'to' | 'item'>;
function connect(
  state: ReturnType<typeof newProduction>,
  sites: ProductionSite[],
  connections: Connection[]
) {
  const costs: Bill[] = [];
  state.lines ??= [];
  for (const link of connections) {
    const draft = { ...link, bends: [], reserve: 0, fast: false };
    const { issue, cost, sections } = quoteLine(draft, sites, state.lines);
    expect(issue).toBe('');
    costs.push(cost);
    state.lines.push({ ...draft, id: draft.from, sections, paused: false, progress: 0 });
  }
  return costs;
}
it('delivers the four membranes for an exchange through a real production line across a save', () => {
  const sites = [
    site('factory', 'industrial_factory_01', 0),
    site('rep', 'replicator_01', -14),
    site('dig', 'excavator_01', -22),
    site('wind', 'wind_turbine_01', 0, 16),
    site('solar', 'solar_array_01', 14),
  ];
  let state = newProduction();
  const costs = [
    bayCatalog.assembler.cost,
    ...connect(state, sites, [
      { kind: 'belt', from: 'dig', to: 'rep', item: 'regolith' },
      { kind: 'belt', from: 'rep', to: 'factory', item: 'fiber_roll' },
      { kind: 'wire', from: 'wind', to: 'factory', item: 'regolith' },
    ]),
  ];
  const ids = sites.map((s) => s.blueprintId);
  const line = replay(bill(ids, costs));
  const exchange = replay(bill([...ids, 'atmosphere_exchange_01'], costs));
  show('Line', costs, line.gather, 'with exchange', exchange.gather);
  expect(exchange.gather.Regolith).toBeLessThanOrEqual(REGOLITH_CELL_CAPACITY);
  Object.assign(unitFor(state, 'rep'), { recipeId: 'spin_fiber', batches: 4, stock: { water: 4 } });
  const factory = unitFor(state, 'factory');
  factory.stock = { silicon_wafer: 4 };
  factory.bays = emptyBays();
  factory.bays[0] = { kind: 'assembler', recipeId: 'laminate_membrane', batches: 4, progress: 0 };
  const deliveries: number[] = [];
  let peak = 0;
  for (let t = 1; t <= 150; t++) {
    if (t === 62) state = restoreProduction(JSON.parse(JSON.stringify(state)));
    const power = dispatchFactoryEnergy(state, sites, {});
    expect(power.gridEfficiency).toBe(1);
    advanceProduction(
      state,
      sites,
      () => 1,
      {},
      undefined,
      undefined,
      1,
      power.gridEfficiency,
      power
    );
    peak = Math.max(
      peak,
      computePowerGridStats(sites, {}, undefined, state.lines, state).totalDemandKw
    );
    if ((state.units.factory.stock.exchange_membrane ?? 0) > deliveries.length) deliveries.push(t);
  }
  show('Membranes', deliveries, 'peak kW', peak, state.completed);
  expect(deliveries).toEqual([65, 85, 105, 125]);
  expect(peak).toBeLessThanOrEqual(computePowerGridStats(sites).totalGenerationKw);
  expect(state.units.factory.stock.exchange_membrane).toBe(
    bill(['atmosphere_exchange_01'])['Exchange Membrane']
  );
  expect(state.units.rep.stock.water ?? 0).toBe(0);
  expect(state.units.factory.stock.silicon_wafer ?? 0).toBe(0);
});

function settle(
  sites: ProductionSite[],
  seconds: number,
  stage: 'starter' | 'forests' | 'runout' | 'resupply' = 'starter'
) {
  const production = useProductionStore().data;
  const colony = useColonyStore(),
    d = colony.data;
  const grid = computePowerGridStats(sites, d.disabled, undefined, production.lines, production);
  const plan = replay(bill(sites.map((s) => s.blueprintId)));
  show('Buildings before lines and supplies', plan.gather, plan.batches, grid);
  expect(grid.efficiency).toBe(1);
  const previousAwards = d.atmosphere.awards,
    initialSettlers = d.settlers;
  const arrivals: number[] = [],
    awards: number[] = [];
  let depleted = 0,
    shortage = 0,
    condensing = 0,
    irrigationResumed = 0;
  let shortageReasons: string[] = [];
  const continued = stage === 'runout' || stage === 'resupply';
  const pumps = sites.filter((s) => s.blueprintId === 'water_extractor_01');
  for (let t = 1; t <= seconds; t++) {
    if (stage !== 'starter')
      advanceProduction(
        production,
        sites,
        () => 1,
        {},
        undefined,
        colony.flightTime,
        colony.level,
        grid.efficiency,
        undefined,
        d
      );
    const routes = routeWater(
      sites,
      d.disabled,
      grid.efficiency,
      d.spent,
      d.stored,
      1,
      planPantry(sites, d, grid.efficiency, production.biology).remaining
    );
    colony.tick(sites, routes, grid.efficiency, grid.netPowerKw);
    if (d.settlers > initialSettlers + arrivals.length) arrivals.push(d.clock);
    if (d.atmosphere.awards > previousAwards + awards.length) awards.push(d.clock);
    if (!continued && !depleted && pumps.every((s) => survey(s.position, d.spent).left <= 1e-6))
      depleted = d.clock;
    if (!shortage && d.shortageReasons.length) {
      shortage = d.clock;
      shortageReasons = [...d.shortageReasons];
    }
    if (
      stage === 'forests' &&
      !condensing &&
      colony.climateReport?.residentsCondensing === d.settlers
    )
      condensing = d.clock;
    if (continued && !irrigationResumed && [...routes.values()].some((c) => c.storedDelta < 0))
      irrigationResumed = d.clock;
    if (stage === 'forests' && awards.length) break;
    if (stage === 'runout' && d.settlers < initialSettlers) break;
  }
  const climate = colony.climateReport;
  show('At', d.clock, 'seconds', {
    arrivals,
    awards,
    ...(continued ? { irrigationResumed } : { depleted, condensing }),
    shortage,
    shortageReasons,
    quarries: production.groundSpent,
    settlers: d.settlers,
    food: d.food,
    stored: d.stored,
    spent: d.spent,
    air: airAt(d.atmosphere),
    capture: climate?.captured,
  });
  return {
    d,
    climate,
    arrivals,
    awards,
    depleted,
    shortage,
    shortageReasons,
    condensing,
    irrigationResumed,
  };
}

it.each([0, 132])('checks ice reserves after ten minutes with a pump at x=%i', (x) => {
  const ids = [
    'water_extractor_01',
    'water_tank_01',
    'hydroponics_01',
    'habitat_dome_01',
    'commons_01',
    'landing_pad_01',
    'replicator_01',
    'excavator_01',
    'storage_depot_01',
    'hauler_01',
    'rover_pad_01',
    ...Array(4).fill('solar_array_01'),
  ];
  const sites = ids.map((bp, i) => site(String(i), bp, x + i * 12));
  const { d, arrivals, depleted, shortage } = settle(sites, 600);
  expect(arrivals).toHaveLength(4);
  if (x === 0) {
    expect(depleted).toBeGreaterThan(0);
    expect(shortage).toBeGreaterThan(depleted);
    expect(d.settlers).toBe(0);
  } else {
    expect(shortage).toBe(0);
    expect(d.settlers).toBe(4);
    expect(d.stored['1']).toBeGreaterThan(8);
  }
});

it(
  'supports three operating districts and awards expansion during live irrigation',
  () => {
    const district = [
      'water_extractor_01',
      'water_tank_01',
      'hydroponics_01',
      'moss_seeder_01',
      'habitat_dome_01',
      'commons_01',
      'landing_pad_01',
      'atmosphere_exchange_01',
      'wind_turbine_01',
      'solar_array_01',
      'solar_array_01',
    ];
    const sites = [132, 756, 1416].flatMap((x, j) =>
      district.map((bp, i) => site(j + '-' + i, bp, x + i * 12))
    );
    // The seeder branches off the tank while the larger buildings stay clear of the utility row.
    for (const s of sites.filter((s) => s.blueprintId === 'moss_seeder_01')) {
      s.position.x -= 24;
      s.position.z = 12;
    }
    const one = replay(bill(district));
    show('Single district', one.gather, one.batches);
    const { d, climate, awards, shortage } = settle(sites, 1020);
    expect(climate?.districts).toBe(3);
    expect(climate?.residentsRecycling).toBe(12);
    expect(Math.min(...Object.values(d.stored))).toBeGreaterThan(20);
    expect(awards).toHaveLength(2);
    expect(d.settlers).toBe(12);
    expect(shortage).toBe(0);

    // The extended report continues to the oxygen goal and optionally tests resource exhaustion.
    if (!process.env.COLONY_ECONOMY_REPORT) return;
    const production = useProductionStore().data;
    const additions: ProductionSite[] = [],
      belts: Connection[] = [];
    const exchanges = sites.filter((s) => s.blueprintId === 'atmosphere_exchange_01');
    for (const { id, position } of exchanges) {
      for (let i = -1; i <= 1; i++) {
        const x = position.x + i * 30;
        const source = site('soil-' + id + i, 'soil_reclaimer_01', x, 24);
        const forest = site('forest-' + id + i, 'mycelium_dome_01', x, 40);
        additions.push(source, forest);
        unitFor(production, source.id).stock = { regolith: 10 };
        belts.push({ kind: 'belt', from: source.id, to: forest.id, item: 'soil' });
      }
      for (let i = 0; i < 4; i++)
        additions.push(site('array-' + id + i, 'solar_array_01', position.x + (i - 1.5) * 20, -24));
    }
    const allSites = [...sites, ...additions];
    const costs = connect(production, allSites, belts);
    const expansion = replay(
      bill(
        additions.map((s) => s.blueprintId),
        [...costs, { Regolith: 90 }]
      )
    );
    show('Forest expansion with 90 feedstock', expansion.gather, expansion.batches);
    const end = settle(allSites, 3600, 'forests');
    expect(end.shortage).toBe(0);
    expect(end.d.settlers).toBe(12);
    expect(end.d.atmosphere.awards).toBe(3);
    expect(end.d.xp).toBe(130);
    for (const { to } of belts) expect(production.biology?.beds[to].forest).toBe(1);
    expect(airAt(end.d.atmosphere).oxygen).toBeGreaterThanOrEqual(20);
    expect(end.climate?.inhabitedDistricts).toBe(3);
    expect(end.climate?.residentsCondensing).toBe(12);
    expect(end.condensing).toBeGreaterThan(awards[1]);
    expect(end.depleted).toBeGreaterThan(end.condensing);
    expect(end.d.residents.every((r) => Number.isFinite(r.hydration))).toBe(true);
    for (const station of end.climate?.stations ?? []) {
      expect(station.residents).toBe(4);
      expect(station.canopy).toBe(1);
    }
    if (process.env.COLONY_ECONOMY_REPORT === 'long') compareResupply(allSites, exchanges);
  },
  process.env.COLONY_ECONOMY_REPORT === 'long' ? 180000 : 30000
);

// Compare both strategies from the same save, including partial machine loads.
function compareResupply(sites: ProductionSite[], exchanges: ProductionSite[]) {
  const colony = useColonyStore(),
    machines = useProductionStore();
  const snapshot = JSON.stringify({ colony: colony.data, production: machines.data });
  const atGoal = colony.data.clock;
  const baseline = settle(sites, 10800, 'runout');
  expect(baseline.irrigationResumed).toBeGreaterThan(atGoal);
  expect(baseline.shortage).toBeGreaterThan(baseline.irrigationResumed);
  expect(baseline.shortageReasons).toContain('Drinking water');
  expect(baseline.d.settlers).toBe(11);
  const restored = JSON.parse(snapshot);
  colony.data = restored.colony;
  machines.data = restoreProduction(restored.production);
  const diggers = exchanges.map(({ id, position }) =>
    site('dig-' + id, 'excavator_01', position.x, 12)
  );
  const all = [...sites, ...diggers];
  const links = connect(
    machines.data,
    all,
    exchanges.map(({ id }) => ({
      kind: 'belt',
      from: 'dig-' + id,
      to: 'soil-' + id + '0',
      item: 'regolith',
    }))
  );
  const costs = replay(
    bill(
      diggers.map((s) => s.blueprintId),
      links
    )
  );
  show('One digger per district', costs.gather, costs.batches);
  const reserve = { ...colony.data.stored };
  const supplied = settle(all, 10800 - atGoal, 'resupply');
  expect(supplied.shortage).toBe(0);
  expect(supplied.irrigationResumed).toBe(0);
  expect(supplied.d.settlers).toBe(12);
  expect(supplied.d.stored).toEqual(reserve);
  expect(supplied.d.food).toBeGreaterThan(260);
  expect(supplied.climate?.residentsCondensing).toBe(12);
  expect(supplied.climate?.regulating).toBe(true);
  expect(airAt(supplied.d.atmosphere).oxygen).toBeCloseTo(AIR.oxygenTarget, 6);
  expect(supplied.d.residents.every((r) => Number.isFinite(r.hydration))).toBe(true);
  const spent = Object.values(machines.data.groundSpent);
  expect(spent).toHaveLength(3);
  expect(spent.every((q) => q > 0 && q < REGOLITH_CELL_CAPACITY)).toBe(true);
}
