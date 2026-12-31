import { useMemoryColony } from '@/stores/colonyStore';
import { validateColony } from '@/models/ColonyState';
import 'fake-indexeddb/auto';
import { planted } from '../seededFields';
import '@/stores/terrainStore';
import { createPinia, setActivePinia } from 'pinia';
import { beforeEach, expect, it } from 'vitest';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { plotCost, presetPlan } from '@/models/building/FloorPlan';
import { furnishingCost, furnishingCosts, kits } from '@/models/building/InteriorLayout';
import { quoteLine, type LineDraft } from '@/models/building/SitePlan';
import { bayCatalog, emptyBays } from '@/models/machines/FactoryBays';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { routeWater, survey, surveyIntake, surveyIntakeCells } from '@/models/machines/Irrigation';
import { materialId } from '@/models/machines/MaterialAccess';
import {
  AIR_TERMINAL,
  CARBON_VAULT,
  SOLAR_MIRROR,
  planetIndustry,
} from '@/models/machines/PlanetIndustry';
import {
  advanceProduction,
  groundDeposit,
  newProduction,
  productionItem,
  recipeInputs,
  restoreProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import { REGOLITH_CELL_CAPACITY } from '@/models/machines/ResourceBudgets';
import { planMaterials } from '@/models/machines/Progression';
import { AIR, airAt, atClimateTarget, canUnseal } from '@/models/scene/Climate';
import { useProductionStore } from '@/stores/productionStore';
import { planPantry, useColonyStore } from '@/stores/colonyStore';
import { computePowerGridStats } from '@/stores/machineStore';

beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useMemoryColony(useColonyStore());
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

function recipeFor(id: string) {
  const recipe = CraftingRegistry.getById(id);
  if (!recipe) throw Error('Unknown recipe ' + id);
  return recipe;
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
    const recipe = recipeFor(step.recipeId);
    for (const [id, amount] of Object.entries(recipeInputs(step.recipeId)))
      spend(id, amount * step.batches);
    for (const [id, n] of Object.entries(recipeOutputs(recipe)))
      stock[id] = (stock[id] ?? 0) + n * step.batches;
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
        for (const output of Object.keys(recipeOutputs(recipe))) made.add(output);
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
  stage: 'starter' | 'forests' | 'runout' | 'resupply' | 'planet' = 'starter',
  until?: () => boolean
) {
  const machines = useProductionStore();
  machines.ready = true;
  const production = machines.data;
  const colony = useColonyStore(),
    d = colony.data;
  const grid = computePowerGridStats(sites, d.disabled, undefined, production.lines, production);
  if (stage !== 'planet') {
    const plan = replay(bill(sites.map((s) => s.blueprintId)));
    show('Buildings before lines and supplies', plan.gather, plan.batches, grid);
  }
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
  const continued = stage === 'runout' || stage === 'resupply' || stage === 'planet';
  const pumps = sites.filter((s) => s.blueprintId === 'water_extractor_01');
  for (let t = 1; t <= seconds; t++) {
    if (stage !== 'starter')
      advanceProduction(
        production,
        sites,
        (s) => (d.disabled[s.id] ? 0 : grid.efficiency),
        {},
        undefined,
        colony.flightTime,
        colony.level,
        grid.efficiency,
        undefined,
        d,
        undefined,
        (id) => atClimateTarget(d.atmosphere, id)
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
    if (!continued && !depleted && pumps.every((s) => surveyIntake(s, d.spent).left <= 1e-6))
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
    if (until?.()) break;
  }
  const climate = colony.climateReport;
  if (stage !== 'planet')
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
  // The scarce case starts with eight previously exhausted neighbours; the
  // pump may still draw from all nine cells and must deplete the real ledger.
  const center = survey(sites[0].position);
  const initialSpent: Record<string, number> = {};
  if (x === 0) {
    for (const lens of surveyIntakeCells(sites[0]))
      if (lens.key !== center.key) initialSpent[lens.key] = lens.capacity;
    useColonyStore().data.spent = { ...initialSpent };
  }
  const { d, arrivals, depleted, shortage } = settle(sites, 600);
  const consumed = Object.entries(d.spent).reduce(
    (sum, [key, quantity]) => sum + quantity - (initialSpent[key] ?? 0), 0
  );
  expect(consumed).toBeCloseTo(d.waterProduced['0'] ?? 0, 8);
  expect(arrivals).toHaveLength(4);
  if (x === 0) {
    expect(d.spent[center.key]).toBeCloseTo(center.capacity, 8);
    expect(surveyIntake(sites[0], d.spent).left).toBeCloseTo(0, 8);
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
    useProductionStore().data.biology = planted(sites);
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
  const snapshot = checkpoint();
  const atGoal = colony.data.clock;
  const baseline = settle(sites, 10800, 'runout');
  expect(baseline.irrigationResumed).toBeGreaterThan(atGoal);
  expect(baseline.shortage).toBeGreaterThan(baseline.irrigationResumed);
  expect(baseline.shortageReasons).toContain('Drinking water');
  expect(baseline.d.settlers).toBe(11);
  reload(snapshot);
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
  const withSoil = checkpoint();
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
  expect(airAt(supplied.d.atmosphere).breathable).toBe(false);
  expect(supplied.d.atmosphere.awards).toBe(3);

  reload(withSoil);
  terraform(all, exchanges);
}

function checkpoint() {
  return JSON.stringify({ colony: useColonyStore().data, production: useProductionStore().data });
}

// Rehydrate the same ledgers as a fresh session, including partially paid station time.
function reload(snapshot: string) {
  const colony = useColonyStore(),
    machines = useProductionStore();
  const saved = JSON.parse(snapshot);
  colony.data = validateColony(saved.colony);
  machines.data = restoreProduction(saved.production);
  machines.ready = true;
  expect(colony.data.atmosphere).toEqual(saved.colony.atmosphere);
  expect(colony.data.clock).toBe(saved.colony.clock);
  expect(colony.data.xp).toBe(saved.colony.xp);
}

function climateLines(sites: ProductionSite[], exchanges: ProductionSite[]) {
  const production = useProductionStore().data;
  const additions: ProductionSite[] = [],
    belts: Connection[] = [];
  for (const { id, position } of exchanges) {
    // Three parallel lanes, each starting at a different 12 m quarry cell.
    const lane = (offset: number, target: string, orders: [string, number][]) => {
      const x = position.x + offset;
      let source = site(target + '-dig-' + id, 'excavator_01', x, -60);
      additions.push(source);
      let item = 'regolith';
      for (const [recipeId, batches] of orders) {
        const refining = recipeId === 'refine_iron' || recipeId === 'refine_silicon';
        const rep = site(
          recipeId + '-' + id,
          refining ? 'refinery_01' : 'replicator_01',
          x,
          source.position.z - 16
        );
        additions.push(rep);
        Object.assign(unitFor(production, rep.id), {
          recipeId,
          batches,
          ...(refining
            ? {
                stock: { water: 30 },
                refinery: {
                  goal: recipeId === 'refine_iron' ? 'iron' : 'silicon',
                  auto: false,
                  allowRegolith: true,
                },
              }
            : {}),
        });
        belts.push({ kind: 'belt', from: source.id, to: rep.id, item });
        item = recipeFor(recipeId).outputItemId;
        source = rep;
      }
      const destination = site(target + '-' + id, target, x, source.position.z - 16);
      additions.push(destination);
      belts.push({ kind: 'belt', from: source.id, to: destination.id, item });
    };
    lane(-24, AIR_TERMINAL, [
      ['refine_iron', 40],
      ['craft_wire', 20],
    ]);
    lane(0, CARBON_VAULT, []);
    lane(24, SOLAR_MIRROR, [
      ['refine_silicon', 64],
      ['craft_silicon_wafer', 10],
    ]);
    for (let i = 0; i < 6; i++)
      additions.push(site('solar-' + id + i, 'solar_array_01', position.x + (i - 2.5) * 16, -42));
  }
  const all = [...sites, ...additions];
  const links = connect(production, all, belts);
  const cost = bill(
    additions.map((s) => s.blueprintId),
    links
  );
  const plan = replay(cost);
  show(
    'Climate expansion',
    cost,
    plan.gather,
    plan.batches,
    computePowerGridStats(all, {}, undefined, production.lines, production)
  );
  expect(belts).toHaveLength(7 * exchanges.length);
  return { all, additions };
}

// Belts start empty; the refinery water and later surveyed ore are finite
// preloaded stock. Every item must be buffered, consumed, or paid station time.
function reconcileClimateLines(additions: ProductionSite[]) {
  const state = useProductionStore().data;
  const balance: Bill = {},
    paid: Bill = {},
    mined: Bill = {};
  const post = (id: string, n: number) => (balance[id] = (balance[id] ?? 0) + n);
  for (const s of additions) {
    const { id, blueprintId } = s;
    const unit = state.units[id];
    if (blueprintId === 'excavator_01') {
      const deposit = groundDeposit(s, state.groundSpent, state.groundCapacity);
      const spent = state.groundSpent[deposit.key];
      expect(spent).toBeGreaterThan(0);
      expect(spent).toBeLessThanOrEqual(REGOLITH_CELL_CAPACITY);
      mined[id] = spent;
      post('regolith', spent);
    }
    if (blueprintId === 'refinery_01') post('water', 30);
    if (id.startsWith('silica-reserve-')) post('silica_ore', 128);
    const industry = planetIndustry(blueprintId);
    if (industry) {
      const elapsed = state.planetCycles?.[id] ?? 0;
      expect(elapsed).toBeGreaterThan(0);
      const loads = (elapsed + (unit.planetSeconds ?? 0)) / industry.seconds;
      expect(Number.isInteger(loads)).toBe(true);
      paid[id] = loads * industry.quantity;
      post(industry.item, -paid[id]);
    }
    for (const [item, count] of Object.entries(unit?.stock ?? {})) post(item, -count);
  }
  for (const recipeId of [
    'refine_iron',
    'craft_wire',
    'refine_silicon',
    'craft_silicon_wafer',
    'refine_silica_ore',
  ]) {
    const recipe = recipeFor(recipeId);
    const batches = state.completed[recipeId] ?? 0;
    if (recipeId === 'refine_silica_ore' && !batches) continue;
    expect(batches).toBeGreaterThan(0);
    for (const [item, count] of Object.entries(recipeInputs(recipeId, batches))) post(item, -count);
    // Wet lines share the same soil composition, but retain independent residues.
    if (recipe.inputs.Regolith) {
      for (const s of additions.filter(s => s.id.startsWith(recipeId + '-')))
        for (const [item, count] of Object.entries(state.units[s.id]?.produced ?? {}))
          post(item, count);
    } else post(recipe.outputItemId, recipe.outputQuantity * batches);
  }
  show('Climate ledger', { mined, paid, batches: state.completed, balance });
  expect(balance).toEqual({
    regolith: 0,
    water: 0,
    aluminium: 0, lithium: 0,
    iron: 0,
    silicon: 0,
    wire: 0,
    silicon_wafer: 0,
    ...(additions.some((s) => s.id.startsWith('silica-reserve-')) ? { silica_ore: 0 } : {}),
  });
}

it('funds all three climate machines from empty belts and fresh quarries', () => {
  const exchange = site('exchange', 'atmosphere_exchange_01', 0);
  const { all, additions } = climateLines(
    [exchange, site('aux', 'solar_array_01', 16)],
    [exchange]
  );
  const { d } = settle(all, 600, 'planet');
  const { planetReceipts, imported, sequestered, solarHeat } = d.atmosphere;
  expect(planetReceipts).toEqual(useProductionStore().data.planetCycles);
  expect(imported).toBeCloseTo(planetReceipts[AIR_TERMINAL + '-exchange'] * AIR.importPerSecond);
  expect(sequestered).toBe(planetReceipts[CARBON_VAULT + '-exchange'] * AIR.sequestrationPerSecond);
  expect(solarHeat).toBeGreaterThan(0);
  expect(d.atmosphere.awards).toBe(0);
  reconcileClimateLines(additions);
});

function terraform(sites: ProductionSite[], exchanges: ProductionSite[]) {
  const colony = useColonyStore(),
    machines = useProductionStore();
  const { all, additions } = climateLines(sites, exchanges);
  const stations = additions.filter((s) => planetIndustry(s.blueprintId));
  const atmosphere = () => colony.data.atmosphere;
  const air = () => airAt(atmosphere());
  const reserve = { ...colony.data.stored };
  const phase = (label: string, seconds: number, until?: () => boolean) => {
    const result = settle(all, seconds, 'planet', until);
    const { d, climate } = result;
    show(label, d.clock, 'seconds', d.xp, 'XP', d.atmosphere.stableSeconds, 'stable', air());
    expect(result.shortage).toBe(0);
    expect(result.irrigationResumed).toBe(0);
    expect(d.settlers).toBe(12);
    expect(climate?.inhabitedDistricts).toBe(3);
    expect(climate?.residentsCondensing).toBe(12);
    expect(d.stored).toEqual(reserve);
    expect(d.atmosphere.planetReceipts).toEqual(machines.data.planetCycles);
    return result;
  };
  phase('First automated deliveries', 300);
  expect(Object.keys(machines.data.planetCycles ?? {})).toHaveLength(9);
  const paid = { ...machines.data.planetCycles };
  const { imported, sequestered, solarHeat } = atmosphere();
  for (const s of stations) colony.data.disabled[s.id] = true;
  phase('Climate machinery offline', 60);
  expect(machines.data.planetCycles).toEqual(paid);
  expect(atmosphere().imported).toBe(imported);
  expect(atmosphere().sequestered).toBe(sequestered);
  expect(atmosphere().solarHeat).toBeLessThan(solarHeat);
  for (const s of stations) delete colony.data.disabled[s.id];

  phase('First breathable second', 2600, () => air().breathable);
  expect(atmosphere().stableSeconds).toBe(1);
  phase('Save before award', 118);
  expect(atmosphere().stableSeconds).toBe(119);
  expect(canUnseal(atmosphere())).toBe(false);
  expect(atmosphere().awards).toBe(3);
  expect(colony.data.xp).toBe(130);
  reconcileClimateLines(additions);
  reload(checkpoint());
  phase('Open sky', 1);
  expect(atmosphere().stableSeconds).toBe(120);
  expect(atmosphere().awards).toBe(4);
  expect(colony.data.xp).toBe(230);
  for (const { position } of exchanges) expect(canUnseal(atmosphere(), position)).toBe(true);
  phase('Import target', 500, () => atClimateTarget(atmosphere(), AIR_TERMINAL));
  expect(atmosphere().imported).toBe(100);

  // The ten wafer batches are deliberately finite. Let the mirrors fail
  // without toggling them off, withdrawing any stock or tampering with heat.
  phase('Wafer outage', 3200, () => !air().breathable);
  expect(air().temperature).toBeLessThan(5);
  expect(canUnseal(atmosphere())).toBe(false);
  expect(atmosphere().stableSeconds).toBe(0);
  for (const s of stations.filter((s) => s.blueprintId === SOLAR_MIRROR)) {
    expect(machines.data.units[s.id].stock.silicon_wafer ?? 0).toBe(0);
    expect(machines.data.units[s.id].planetSeconds).toBe(0);
  }
  reload(checkpoint());
  const processors = exchanges.flatMap(({ id }) => [
    'refine_silicon-' + id,
    'craft_silicon_wafer-' + id,
  ]);
  // The low-grade quarry is finite. Bring in surveyed silica ore for the
  // recovery; this remains a physical buffer and belt, not free output.
  const reserves: ProductionSite[] = [];
  const reserveLinks: Connection[] = [];
  for (const { id } of exchanges) {
    const refinery = all.find((s) => s.id === 'refine_silicon-' + id);
    if (!refinery) throw Error('Missing silicon refinery');
    const digger = all.find((s) => s.id === SOLAR_MIRROR + '-dig-' + id);
    if (!digger) throw Error('Missing silicon quarry');
    expect(
      groundDeposit(digger, machines.data.groundSpent, machines.data.groundCapacity).left
    ).toBe(0);
    const refining = machines.data.units[refinery.id];
    expect(refining.batches).toBeGreaterThan(0);
    refining.continuous = true;
    refining.batches = 1;
    const reserve = site(
      'silica-reserve-' + id,
      'storage_depot_01',
      refinery.position.x + 12,
      refinery.position.z
    );
    reserves.push(reserve);
    unitFor(machines.data, reserve.id).stock = { silica_ore: 128 };
    reserveLinks.push({ kind: 'belt', from: reserve.id, to: refinery.id, item: 'silica_ore' });
    const wafer = machines.data.units['craft_silicon_wafer-' + id];
    expect(wafer.batches).toBe(0);
    wafer.continuous = true;
    wafer.batches = 1;
  }
  all.push(...reserves);
  additions.push(...reserves);
  connect(machines.data, all, reserveLinks);
  phase('Recovery', 1000, () => atmosphere().stableSeconds === 120);
  expect(atmosphere().stableSeconds).toBe(120);
  expect(colony.data.clock).toBeLessThan(10800);
  reload(checkpoint());
  for (const id of processors) expect(machines.data.units[id].continuous).toBe(true);
  // Fail at the first interruption, even if the climate would later recover.
  const result = phase(
    'Three hours',
    10800 - colony.data.clock,
    () => atmosphere().stableSeconds < 120
  );
  expect(result.d.clock).toBe(10800);
  expect(result.d.food).toBeGreaterThan(260);
  expect(atmosphere().awards).toBe(4);
  expect(colony.data.xp).toBe(230);
  expect(atmosphere().stableSeconds).toBe(120);
  expect(air().breathable).toBe(true);
  // Imports add 100 kPa to the remaining native gas.
  expect(air().oxygen).toBeCloseTo(21, 0);
  expect(air().oxygenKPa).toBeCloseTo(21, 0);
  expect(air().pressure).toBeCloseTo(100, 0);
  expect(air().co2KPa).toBeCloseTo(0.04, 2);
  expect(air().temperature).toBeCloseTo(12, 2);
  for (const id of processors) expect(machines.data.units[id].batches).toBe(1);
  // Continuous orders use the finite silicon supply, even after a reload.
  for (const { id } of exchanges) {
    const digger = all.find((s) => s.id === SOLAR_MIRROR + '-dig-' + id);
    if (!digger) throw Error('Missing silicon digger');
    const state = machines.data;
    expect(groundDeposit(digger, state.groundSpent, state.groundCapacity).left).toBe(0);
  }
  reconcileClimateLines(additions);
}
