import { describe, expect, it } from 'vitest';
import { initial } from '@/models/ColonyState';
import { newSoyTray } from '@/models/biology/Soy';
import { newProduction, unitFor, type ProductionSite } from '@/models/machines/Production';
import type { Circuit } from '@/models/machines/Irrigation';
import type { Reading } from '@/models/machines/AutomationFlow';
import { colonyMaterialBalances, type ColonyBalanceInput } from '@/models/machines/ColonyBalance';

function site(id: string, blueprintId: string): ProductionSite {
  return { id, blueprintId, position: { x: 0, y: 0, z: 0 } };
}
function fixture() {
  const sites = [
    site('moxie', 'moxie_01'),
    site('sabatier', 'sabatier_01'),
    site('generator', 'methane_generator_01'),
    site('digester', 'digester_01'),
    site('farm', 'hydroponics_01'),
    site('depot', 'storage_depot_01'),
  ];
  const production = newProduction(),
    colony = initial();
  for (const s of sites) unitFor(production, s.id);
  Object.assign(production.units.depot.stock, { food: 4, biomass: 7, oxygen: 9, methane: 5 });
  production.units.sabatier.stock.water = 2;
  production.units.digester.stock = { biomass: 2, water: 2 };
  const tray = newSoyTray(14);
  production.soy = { farm: tray };
  colony.food = 3;
  colony.settlers = 2;
  const readings = new Map<string, Reading>(
    sites.map((s) => [s.id, { state: 'running', label: '', detail: '' }])
  );
  const input: ColonyBalanceInput = {
    sites,
    production,
    colony,
    readings,
    disabled: {},
    efficiency: 1,
    circuits: new Map([['farm', { litresPerMinute: 1 } as Circuit]]),
  };
  return input;
}
const rows = (input: ColonyBalanceInput) =>
  Object.fromEntries(colonyMaterialBalances(input).map((r) => [r.id, r]));

describe('colony cycle balances', () => {
  it('combines actual shared recipes, crop yield and resident demand without mutating a save', () => {
    const input = fixture(),
      before = JSON.stringify(input);
    const result = rows(input);
    expect(result.food).toMatchObject({ stored: 7, supply: 2, demand: 0.4, net: 1.6 });
    expect(result.oxygen).toMatchObject({ stored: 9, supply: 3, demand: 2, net: 1 });
    expect(result.methane).toMatchObject({ stored: 5, supply: 3, demand: 1, net: 2 });
    expect(result.biomass).toMatchObject({ stored: 9, supply: 2, demand: 2, net: 0 });
    expect(JSON.stringify(input)).toBe(before);
  });

  it('shows a deficit when producers are blocked, retaining enabled demand and paused stock', () => {
    const input = fixture();
    input.readings = new Map(
      [...input.readings].map(([id, r]) => [id, { ...r, state: 'blocked' }])
    );
    input.circuits = new Map();
    let result = rows(input);
    expect(result.oxygen).toMatchObject({ supply: 0, demand: 2, net: -2, stored: 9 });
    expect(result.methane.net).toBe(-1);
    input.disabled = { generator: true, digester: true };
    result = rows(input);
    expect(result.oxygen).toMatchObject({ demand: 0, net: 0, stored: 9 });
    expect(result.biomass).toMatchObject({ demand: 0, stored: 9 });
  });

  it('counts pending harvest only once across pantry, tray and packed outlet allocations', () => {
    const input = fixture(),
      tray = input.production.soy!.farm;
    Object.assign(tray, { produce: 100, packed: 60, biomass: 3 });
    input.colony.gardenReceipts['soy:farm'] = 39;
    input.production.units.farm.stock.food = 2;
    input.production.units.farm.produced = { food: 60, biomass: 12 };
    expect(rows(input).food.stored).toBe(10); // pantry3 + depot4 + outlet2 + pending1
    expect(rows(input).biomass.stored).toBe(12); // depot7 + digester2 + tray3
    input.colony.food++;
    input.colony.gardenReceipts['soy:farm']++;
    expect(rows(input).food.stored).toBe(10);
    input.production.units.depot.stock.food++;
    input.production.units.farm.stock.food--;
    expect(rows(input).food.stored).toBe(10);
  });

  it('keeps gas canisters separate from planetary air and excludes removed or packed stations', () => {
    const input = fixture();
    input.colony.atmosphere.oxygen += 1_000_000;
    unitFor(input.production, 'removed').stock.oxygen = 500;
    input.production.recovery = {
      'building:depot': {
        id: 'building:depot',
        buildingId: 'depot',
        blueprintId: 'storage_depot_01',
        position: { x: 0, y: 0, z: 0 },
        stock: {},
        phase: 'reserved',
      },
    };
    const result = rows(input);
    expect(result.oxygen.stored).toBe(0);
    expect(result.food.stored).toBe(3);
  });

  it('counts the reclaimer’s eight-second biomass cycle, preserving nutrient/waste priority and pause', () => {
    const input = fixture();
    input.sites = [...input.sites, site('soil', 'soil_reclaimer_01')];
    const unit = unitFor(input.production, 'soil');
    unit.stock = { regolith: 2, biomass: 2 };
    expect(rows(input).biomass.demand).toBe(9.5);
    unit.stock.nutrients = 1;
    expect(rows(input).biomass.demand).toBe(2);
    unit.stock.nutrients = 0;
    input.disabled = { soil: true };
    expect(rows(input).biomass.demand).toBe(2);
    input.disabled = {};
    unit.stock.biomass = 0;
    expect(rows(input).biomass.demand).toBe(2);
  });

  it('scales partially supplied production and uses the digester’s real food fallback', () => {
    const input = fixture();
    input.siteEfficiency = new Map([
      ['sabatier', 0.5],
      ['moxie', 0.5],
      ['digester', 0.5],
    ]);
    input.production.units.digester.stock = { food: 1, water: 1 };
    input.production.soy!.farm.planted = 7;
    input.circuits = new Map([['farm', { litresPerMinute: 0.5 } as Circuit]]);
    const result = rows(input);
    expect(result.oxygen.supply).toBe(1.5);
    expect(result.methane.supply).toBe(1.5);
    expect(result.food).toMatchObject({ supply: 1, demand: 2.4 });
    expect(result.biomass.demand).toBe(0);
  });

  it('uses internal processor power, delivered factory power and wear for running output estimates', () => {
    const input = fixture(),
      replicator = site('replicator', 'replicator_01'),
      factory = { ...site('factory', 'industrial_factory_01'), factoryLayout: 1 as const };
    input.sites = [replicator, factory];
    input.efficiency = 0;
    input.readings = new Map([
      ['replicator', { state: 'running', label: '', detail: '' }],
      ['factory', { state: 'running', label: '', detail: '' }],
    ]);
    const processor = unitFor(input.production, replicator.id),
      bays = unitFor(input.production, factory.id);
    Object.assign(processor, { recipeId: 'synthesize_methane', batches: 2, condition: 0 });
    bays.condition = 0;
    const bay = {
      kind: 'mill' as const,
      recipeId: 'digest_crop_residue',
      batches: 2,
      progress: 0,
      status: 'Processing',
    };
    bays.bays = [bay];
    expect(rows(input).methane.supply).toBeCloseTo(4.5);
    expect(rows(input).biomass.demand).toBe(3);
    input.siteEfficiency = new Map([['factory', 0.5]]);
    expect(rows(input).methane.supply).toBeCloseTo(3.375);
    expect(rows(input).biomass.demand).toBe(3);
    input.readings = new Map([['replicator', { state: 'paused', label: '', detail: '' }]]);
    bay.status = 'Power deficit';
    expect(rows(input).methane.supply).toBe(0);
  });

  it('respects blocked local food bins, enriched crop yield and the digester waste priority', () => {
    const input = fixture();
    input.readings = new Map([['farm', { state: 'blocked', label: 'Buffer full', detail: '' }]]);
    input.production.units.farm.stock = { food: 7, spoiled_food: 1 };
    expect(rows(input).food).toMatchObject({ stored: 14, supply: 0 });
    expect(rows(input).biomass.supply).toBe(0);
    input.readings = new Map([['farm', { state: 'running', label: '', detail: '' }]]);
    const tray = input.production.soy?.farm;
    if (!tray) throw Error('Missing fixture tray');
    tray.enrichedPots = 14;
    input.production.units.farm.stock = {};
    input.production.units.digester.stock.spoiled_food = 1;
    expect(rows(input).food.supply).toBe(4);
    expect(rows(input).biomass).toMatchObject({ supply: 2, demand: 0 });
  });
});
