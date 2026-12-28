import type { EmissionAmounts } from './EmissionLedger';
import { bufferCapacity, storeOutput, usedCapacity } from './FactoryFlow';
import type { ProductionUnit } from './Production';

/** Stoichiometric process batches, with game-scaled rates and electrical demand.
 * Water is the existing 1 L item. Gas inventory uses normalized canister units,
 * not litres of uncompressed gas or kilograms. Do not equate gas item counts
 * with water mass. CO exhaust is vented and recorded, never exported as fuel.
 */
export const ATMOSPHERIC_PROCESSES = {
  moxie_01: {
    name: 'MOXIE Oxygen Plant',
    seconds: 60,
    powerKw: 8,
    inputs: {} as Record<string, number>,
    outputs: { oxygen: 1 } as Record<string, number>,
    co2: 2,
    coVented: 2,
    recycledWater: 0,
    description: 'Atmospheric CO₂ → oxygen. Carbon-monoxide exhaust is vented; no water is used.',
  },
  sabatier_01: {
    name: 'Sabatier Methane Plant',
    seconds: 60,
    powerKw: 18,
    inputs: { water: 2 } as Record<string, number>,
    outputs: { methane: 1, oxygen: 2 } as Record<string, number>,
    co2: 1,
    coVented: 0,
    recycledWater: 2,
    description:
      'Water electrolysis + atmospheric CO₂ methanation. Returned water is recycled internally; net use is 2 L per cycle.',
  },
} as const;
export function atmosphericProcess(id: string) {
  return Object.hasOwn(ATMOSPHERIC_PROCESSES, id)
    ? ATMOSPHERIC_PROCESSES[id as keyof typeof ATMOSPHERIC_PROCESSES]
    : undefined;
}
export interface AtmosphericLedger {
  version: 1;
  cycles: number;
  co2Captured: number;
  coVented: number;
  waterConsumed: number;
  waterRecycled: number;
  workKwh: number;
}
export function validAtmosphericLedger(value: unknown): value is AtmosphericLedger {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const v = value as AtmosphericLedger;
  return (
    v.version === 1 &&
    ['cycles', 'co2Captured', 'coVented', 'waterConsumed', 'waterRecycled'].every(
      (key) =>
        Number.isSafeInteger(v[key as keyof AtmosphericLedger]) &&
        v[key as keyof AtmosphericLedger] >= 0
    ) &&
    Number.isFinite(v.workKwh) &&
    v.workKwh >= 0
  );
}

/** One existing one-second production tick. Inputs and every co-product settle
 * together, only at completion. Neither blocked storage nor reload grants work.
 */
export function advanceAtmosphere(
  unit: ProductionUnit,
  blueprintId: string,
  efficiency: number,
  onComplete?: (event: EmissionAmounts) => void
) {
  const process = atmosphericProcess(blueprintId);
  if (!process) return false;
  const rate = Math.max(0, Math.min(1, Number.isFinite(efficiency) ? efficiency : 0));
  if (!rate) {
    unit.status = 'Paused · standby or no power';
    return true;
  }
  const inputs = Object.entries(process.inputs);
  if (inputs.some(([id, amount]) => (unit.stock[id] ?? 0) < amount)) {
    unit.status = 'Needs 2 L Water · load ice-derived water into the inlet buffer';
    return true;
  }
  const consumed = inputs.reduce((n, [, q]) => n + q, 0);
  const made = Object.values(process.outputs).reduce((n, q) => n + q, 0);
  if (usedCapacity(unit) - consumed + made > bufferCapacity(blueprintId)) {
    unit.status = 'Output buffer full · make room for all co-products';
    return true;
  }
  const ledger = (unit.atmosphere ??= {
    version: 1,
    cycles: 0,
    co2Captured: 0,
    coVented: 0,
    waterConsumed: 0,
    waterRecycled: 0,
    workKwh: 0,
  });
  const worked = Math.min(rate, Math.max(0, process.seconds - unit.progress));
  unit.progress += worked;
  ledger.workKwh += (process.powerKw * worked) / 3600;
  unit.status = 'Processing atmospheric CO₂';
  if (unit.progress + 1e-9 < process.seconds) return true;
  for (const [id, amount] of inputs) unit.stock[id] -= amount;
  for (const [id, amount] of Object.entries(process.outputs)) storeOutput(unit, id, amount);
  ledger.cycles++;
  ledger.co2Captured += process.co2;
  ledger.coVented += process.coVented;
  ledger.waterConsumed += process.inputs.water ?? 0;
  ledger.waterRecycled += process.recycledWater;
  unit.progress = 0;
  unit.status = 'Cycle complete · outputs buffered';
  onComplete?.({ co2Captured: process.co2, coVented: process.coVented });
  return true;
}
