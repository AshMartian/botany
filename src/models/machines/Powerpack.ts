import type { ProductionUnit } from './Production';

export const POWERPACK = {
  host: 'powerpack_01',
  capacityKwh: 120,
  pitch: 1.4,
  rateKw: 30,
  maxModules: 4,
  cost: { Battery: 12, Aluminium: 8, Iron: 6 },
} as const;

/** A placed Powerpack includes its first module, even before the first grid step. */
export function powerpackModules(unit?: Pick<ProductionUnit, 'powerpackModules'>) {
  const count = unit?.powerpackModules;
  return count !== undefined &&
    Number.isInteger(count) &&
    count >= 1 &&
    count <= POWERPACK.maxModules
    ? count
    : 1;
}

/** The module count distinguishes a Powerpack record from a legacy 1 kWh pylon bank. */
export function validPowerpack(unit: Pick<ProductionUnit, 'powerpackModules' | 'reserveKwh'>) {
  return (
    unit.powerpackModules === powerpackModules(unit) &&
    unit.reserveKwh !== undefined &&
    Number.isFinite(unit.reserveKwh) &&
    unit.reserveKwh >= 0 &&
    unit.reserveKwh <= POWERPACK.capacityKwh * unit.powerpackModules
  );
}
