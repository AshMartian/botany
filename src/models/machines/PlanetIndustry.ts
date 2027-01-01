import { METHANE_GENERATOR, generatorFuel } from '@/models/machines/MethaneGenerator';
import type { BuildResourceCost, ProceduralBuildingPreset } from '../building/BuildObject';
import type { ProductionState, ProductionUnit } from './Production';

export const AIR_TERMINAL = 'air_terminal_01';
export const CARBON_VAULT = 'carbon_vault_01';
export const SOLAR_MIRROR = 'solar_mirror_01';

export interface PlanetIndustry {
  id: string;
  name: string;
  preset: ProceduralBuildingPreset;
  cost: BuildResourceCost;
  radius: number;
  kw: number;
  item: string;
  quantity: number;
  seconds: number;
  effect: string;
  activity: string;
  pipeline: string;
  tags: string[];
}

// One construction bill and one recurring, physical delivery per station type.
// Only the delivery buys atmospheric work. Placing an empty station grants none.
export const PLANET_INDUSTRY: readonly PlanetIndustry[] = [
  {
    id: AIR_TERMINAL,
    name: 'Orbital Air Terminal',
    preset: 'air_terminal',
    cost: { 'Alloy Frame': 6, 'Exchange Membrane': 3, 'Power Core': 2, Wire: 6 },
    radius: 3.6,
    kw: 10,
    item: 'wire',
    quantity: 1,
    seconds: 120,
    effect: 'Exports wire for bulk buffer gas and oxygen. Imports stop at target pressure.',
    activity: 'Importing air',
    pipeline: 'Regolith → Iron → Wire',
    tags: ['Atmosphere', 'Oxygen', 'Pressure', 'Air', 'Trade', 'Factory'],
  },
  {
    id: CARBON_VAULT,
    name: 'Carbon Vault',
    preset: 'carbon_vault',
    cost: { Concrete: 6, 'Alloy Frame': 4, 'Exchange Membrane': 2, 'Power Core': 1 },
    radius: 3.1,
    kw: 6,
    item: 'regolith',
    quantity: 1,
    seconds: 60,
    effect: 'Binds atmospheric CO₂ in crushed regolith. Pauses when the CO₂ target is met.',
    activity: 'Binding CO₂',
    pipeline: 'Excavator → Regolith',
    tags: ['Atmosphere', 'CO2', 'Carbon', 'Regolith', 'Factory'],
  },
  {
    id: SOLAR_MIRROR,
    name: 'Solar Mirror Array',
    preset: 'solar_mirror',
    cost: { 'Alloy Frame': 5, 'Photovoltaic Cell': 3, 'Exchange Membrane': 1, 'Power Core': 2 },
    radius: 3.4,
    kw: 8,
    item: 'silicon_wafer',
    quantity: 1,
    seconds: 120,
    effect:
      'Launches and steers orbital reflectors to warm the planet. Keep supplying wafers to maintain heat.',
    activity: 'Steering mirrors',
    pipeline: 'Regolith → Silicon → Silicon Wafer',
    tags: ['Atmosphere', 'Climate', 'Heat', 'Temperature', 'Factory'],
  },
];

export const planetIndustry = (blueprintId: string) =>
  PLANET_INDUSTRY.find((s) => s.id === blueprintId);

export const industryPurpose = (s: PlanetIndustry) =>
  `${s.effect} Supply ${s.quantity} ${s.item.replaceAll('_', ' ')} every ${s.seconds} s and ${s.kw} kW.`;

/** Specialised receiving buffers accept one item across packs, belts and freight. */
// Residents reserve meals before pickup. Freight never exports from these counters.
export function servesMeals(blueprintId?: string) {
  return blueprintId === 'restaurant_01' || blueprintId === 'grocery_01';
}

export function requiredBufferItem(blueprintId?: string) {
  if (blueprintId === 'rover_pad_01') return 'maintenance_kit';
  if (blueprintId === 'freezer_01' || servesMeals(blueprintId))
    return 'food';
  return blueprintId ? planetIndustry(blueprintId)?.item : undefined;
}

export function bufferMismatch(blueprintId: string, item: string) {
  if (blueprintId === METHANE_GENERATOR.host && !generatorFuel(item))
    return 'Load Methane and Oxygen only.';
  if (blueprintId === 'hydroponics_01' && item !== 'enriched_soil') return 'Load enriched soil only.';
  if (blueprintId === 'digester_01' && !['water', 'food', 'spoiled_food', 'biomass'].includes(item))
    return 'Load water, waste, biomass or food.';
  const expected = requiredBufferItem(blueprintId);
  if (!expected || item === expected) return;
  if (expected === 'food') return 'Load food only.';
  if (blueprintId === 'rover_pad_01') return 'Service depots accept Maintenance Kits only.';
  return `${planetIndustry(blueprintId)?.name} accepts only ${expected.replaceAll('_', ' ')}.`;
}

export const TARGET_MET = 'Target met · conserving supplies';

export function advanceIndustry(
  state: ProductionState,
  siteId: string,
  station: PlanetIndustry,
  unit: ProductionUnit,
  efficiency: number,
  atTarget: boolean
) {
  if (atTarget) {
    unit.status = TARGET_MET;
    return;
  }
  const { item, quantity, seconds } = station;
  let remaining = unit.planetSeconds ?? 0;
  // Pay before work, including the fractional tick straddling two deliveries.
  if (remaining + 1e-9 < efficiency && (unit.stock[item] ?? 0) >= quantity) {
    unit.stock[item] -= quantity;
    remaining += seconds;
  }
  const work = Math.min(remaining, efficiency);
  if (work <= 0) {
    unit.status = 'Awaiting ' + item.replaceAll('_', ' ');
    return;
  }
  const ledger = (state.planetCycles ??= {});
  ledger[siteId] = (ledger[siteId] ?? 0) + work;
  unit.planetSeconds = remaining - work < 1e-9 ? 0 : remaining - work;
  unit.status = station.activity;
}
