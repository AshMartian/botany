import type { ProductionSite, ProductionState } from './Production';
import { GRID_BATTERY } from './FactoryEnergy';
import { POWERPACK, powerpackModules } from './Powerpack';

interface Bank {
  id: string;
  storedKwh: number;
  rateKw: number;
}

/**
 * Storage-only estimate at full, constant demand. Model dispatch order and
 * inverter limits, advancing to each depletion rather than simulating ticks.
 * Dedicated wires can further limit which loads can use this shared reserve.
 */
export function backupSeconds(banks: readonly Bank[], demandKw: number) {
  if (demandKw <= 0) return Infinity;
  const active = banks
    .filter((b) => b.storedKwh > 0)
    .map((b) => ({ ...b, draw: 0 }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let hours = 0;
  for (let step = 0; step < active.length; step++) {
    let remaining = demandKw;
    let next = Infinity;
    for (const b of active) {
      b.draw = b.storedKwh > 1e-10 ? Math.min(b.rateKw, remaining) : 0;
      remaining -= b.draw;
      if (b.draw) next = Math.min(next, b.storedKwh / b.draw);
    }
    if (remaining > 1e-8 || !Number.isFinite(next)) break;
    for (const b of active) b.storedKwh -= b.draw * next;
    hours += next;
  }
  return Math.floor(3600 * hours + 1e-6);
}

export function gridReserve(
  state: ProductionState,
  sites: readonly Pick<ProductionSite, 'id' | 'blueprintId'>[],
  batteryKw: ReadonlyMap<string, number> | undefined,
  demandKw: number
) {
  const banks: Bank[] = [];
  let max = 0,
    stored = 0,
    kw = 0,
    rate = 0;
  for (const site of sites) {
    // Dispatch omits powered-off and reserved sites, even when they still hold energy.
    if (!batteryKw?.has(site.id)) continue;
    const unit = state.units[site.id];
    const stack = site.blueprintId === POWERPACK.host;
    const modules = stack ? powerpackModules(unit) : 1;
    const spec = stack ? POWERPACK : GRID_BATTERY;
    const storedKwh = unit?.reserveKwh ?? 0;
    const rateKw = spec.rateKw * modules;
    banks.push({ id: site.id, storedKwh, rateKw });
    max += spec.capacityKwh * modules;
    stored += storedKwh;
    if (storedKwh > 0) rate += rateKw;
    kw += batteryKw.get(site.id) ?? 0;
  }
  return { max, stored, kw, rate, demandKw, seconds: backupSeconds(banks, demandKw) };
}
