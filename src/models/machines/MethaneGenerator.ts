import type { ProductionUnit } from './Production';

// Normalized process units match the Sabatier co-products. A 0.30 kWh
// Sabatier batch returns 0.20 kWh. Exhaust and steam vent without inventory.
export const METHANE_GENERATOR = {
  host: 'methane_generator_01',
  name: 'Methane Generator',
  seconds: 60,
  powerKw: 12,
  cost: { Iron: 8, Aluminium: 4, Wire: 4, 'Power Core': 1 },
  fuel: { methane: 1, oxygen: 2 },
  reserveCycles: 20,
  description:
    '12 kW day and night. Each minute burns 1 Methane and 2 Oxygen. Connect both pipes from a Sabatier plant or load canisters.',
} as const;
const generator = METHANE_GENERATOR;
export function generatorFuel(item: string): item is keyof typeof generator.fuel {
  return Object.hasOwn(generator.fuel, item);
}
// Keep space for both inputs, even with separate pipes of unequal throughput.
export function generatorRoom(stock: Record<string, number> | undefined, item: string) {
  if (!generatorFuel(item)) return 0;
  return Math.max(0, generator.reserveCycles * generator.fuel[item] - (stock?.[item] ?? 0));
}

function cycles(unit: ProductionUnit) {
  return Math.floor(Math.min(unit.stock.methane ?? 0, (unit.stock.oxygen ?? 0) / 2));
}
export function methaneRuntime(unit?: ProductionUnit) {
  return unit ? (unit.burnSeconds ?? 0) + generator.seconds * cycles(unit) : 0;
}
export function methaneStatus(unit?: ProductionUnit, dispatchedKw?: number) {
  if (dispatchedKw !== undefined && dispatchedKw > 0) return 'Generating';
  if (methaneRuntime(unit) > 0)
    return dispatchedKw === undefined ? 'Generating · 12 kW' : 'Fuel ready';
  const oxygen = 2 - (unit?.stock.oxygen ?? 0);
  if (!unit?.stock.methane) return oxygen > 0 ? 'Need CH₄ + O₂' : 'Need 1 CH₄';
  return 'Need ' + oxygen + ' O₂';
}

/** Average kW available over the interval. Pay for a complete charge before
 * generating its first watt. Unburnt time survives standby and reload. */
export function methanePowerKw(
  unit: ProductionUnit | undefined,
  seconds: number,
  consume: boolean
) {
  if (!unit || !Number.isFinite(seconds) || seconds <= 0) return 0;
  const work = Math.min(seconds, methaneRuntime(unit));
  if (!(work > 0)) return 0;
  if (consume) {
    const left = unit.burnSeconds ?? 0;
    const charges = Math.max(0, Math.ceil((work - left) / generator.seconds));
    if (charges) {
      unit.stock.methane -= charges;
      unit.stock.oxygen -= charges * 2;
    }
    unit.burnSeconds = Math.max(0, left + charges * generator.seconds - work);
  }
  return (generator.powerKw * work) / seconds;
}
