import type { ProductionSite, ProductionState, ProductionUnit } from './Production';
import { getMachineGenerationKw, getMachineDemandKw, MachineRegistry } from './MachineSDK';
import { wiredSites, type SiteLine } from '../building/SitePlan';
import type { BayKind, FactoryBelt } from './FactoryBays';

// One simulation step is one second. Dispatch in kW, persist energy in kWh.
export const BATTERY_KWH = 0.25;
export const BAY_KW: Record<BayKind, number> = { mill: 5, press: 6, assembler: 8 };
export const BELT_KW = 0.5;
export const IDLE_KW = 0.1;
export const beltKey = (belt: FactoryBelt) => belt.from + '>' + belt.to + ':' + belt.item;

export interface FactoryMeter {
  chargeKwh: number;
  usedKwh: number;
  inputKw: number;
  demandKw: number;
  drawKw: number;
  connected: boolean;
  powered: number[];
  runningBelts: string[];
  runningLines: string[];
}
export interface FactoryAllocation {
  bay: (id: string, index: number) => boolean;
  belt: (id: string, belt: FactoryBelt) => boolean;
  line: (lineId: string) => boolean;
  gridEfficiency: number;
}
export function validMeter(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const m = value as FactoryMeter;
  return (
    [m.chargeKwh, m.usedKwh, m.inputKw, m.demandKw, m.drawKw].every(
      (v) => Number.isFinite(v) && v >= 0
    ) &&
    m.chargeKwh <= BATTERY_KWH &&
    m.drawKw <= m.demandKw + 1e-7 &&
    typeof m.connected === 'boolean' &&
    Array.isArray(m.powered) &&
    m.powered.every((i) => Number.isInteger(i) && i >= 0 && i < 8) &&
    [m.runningBelts, m.runningLines].every(
      (a) => Array.isArray(a) && a.every((id) => typeof id === 'string')
    )
  );
}
export function isModular(site?: Pick<ProductionSite, 'factoryLayout' | 'blueprintId'>) {
  return site?.blueprintId === 'industrial_factory_01' && site.factoryLayout === 1;
}

type Site = Pick<ProductionSite, 'id' | 'blueprintId' | 'factoryLayout'>;
export function motorDemand(unit?: ProductionUnit) {
  let kw = 0;
  for (const b of unit?.bays ?? []) if (b && !b.off) kw += b.batches ? BAY_KW[b.kind] : IDLE_KW;
  for (const b of unit?.belts ?? []) if (!b.off) kw += BELT_KW;
  return kw;
}
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
function fresh(unit: ProductionUnit): FactoryMeter {
  return {
    chargeKwh: unit.meter?.chargeKwh ?? 0,
    usedKwh: unit.meter?.usedKwh ?? 0,
    inputKw: 0,
    demandKw: 0,
    drawKw: 0,
    connected: false,
    powered: [],
    runningBelts: [],
    runningLines: [],
  };
}

// Each generator has one budget even when parallel cables or pylon cycles
// lead to the same destination. Consumers cannot relay power.
export function dispatchFactoryEnergy(
  state: ProductionState,
  sites: readonly Site[],
  disabled: Readonly<Record<string, boolean>>
): FactoryAllocation {
  const meters = new Map<string, FactoryMeter>();
  const running = new Set<string>();
  const result: FactoryAllocation = {
    bay: (id, i) => !!meters.get(id)?.powered.includes(i),
    belt: (id, b) => !!meters.get(id)?.runningBelts.includes(beltKey(b)),
    line: (id) => running.has(id),
    gridEfficiency: 1,
  };
  const factories = sites.filter((s) => isModular(s)).sort(byId);
  if (!factories.length) return result;
  const live = new Map(
    sites
      .filter((s) => !disabled[s.id] && state.recovery?.['building:' + s.id]?.phase !== 'reserved')
      .map((s) => [s.id, s])
  );
  const outgoing = new Map<string, string[]>();
  const external = new Map<string, SiteLine[]>();
  const lines = state.lines ?? [];
  let otherDemand = 0;
  for (const line of lines) {
    if (line.paused || !live.has(line.from) || !live.has(line.to)) continue;
    if (line.kind === 'wire') {
      const targets = outgoing.get(line.from) ?? [];
      targets.push(line.to);
      outgoing.set(line.from, targets);
    }
    if (line.kind === 'belt') {
      const id = isModular(live.get(line.from))
        ? line.from
        : isModular(live.get(line.to))
          ? line.to
          : null;
      if (id === null) {
        otherDemand += line.fast ? 2 : 1;
        continue;
      }
      const loads = external.get(id) ?? [];
      loads.push(line);
      external.set(id, loads);
    }
  }
  for (const s of factories) {
    const unit = (state.units[s.id] ??= { stock: {}, progress: 0, batches: 0 });
    const meter = (unit.meter = fresh(unit));
    meters.set(s.id, meter);
    if (!live.has(s.id)) continue;
    meter.demandKw =
      motorDemand(unit) + (external.get(s.id) ?? []).reduce((n, l) => n + (l.fast ? 2 : 1), 0);
  }
  const wired = wiredSites(sites, disabled, lines);
  const supplies: { available: number; targets: FactoryMeter[] }[] = [];
  for (const site of [...live.values()].sort(byId)) {
    if (isModular(site)) continue;
    const def = MachineRegistry.get(site.blueprintId);
    if (!def) continue;
    otherDemand += getMachineDemandKw(def) * (wired.has(site.id) ? 0.9 : 1);
    const available = getMachineGenerationKw(def);
    if (available <= 0) continue;
    const seen = new Set([site.id]);
    const targets: FactoryMeter[] = [];
    for (const id of seen) {
      if (id !== site.id && live.get(id)?.blueprintId !== 'power_pylon_01') continue;
      for (const next of outgoing.get(id) ?? []) {
        if (seen.has(next)) continue;
        if (live.get(next)?.blueprintId === 'power_pylon_01') seen.add(next);
        const m = meters.get(next);
        if (m) {
          seen.add(next);
          m.connected = true;
          targets.push(m);
        }
      }
    }
    supplies.push({ available, targets });
  }
  // Split generation at each fork. Reuse spare capacity from smaller loads.
  function share(supply: (typeof supplies)[number], charge: boolean, limit: number) {
    const need = (m: FactoryMeter) =>
      Math.max(0, m.demandKw - m.inputKw + (charge ? (BATTERY_KWH - m.chargeKwh) * 3600 : 0));
    let targets = supply.targets.filter((t) => need(t) > 1e-8);
    while (targets.length && Math.min(limit, supply.available) > 1e-8) {
      const portion = Math.min(limit, supply.available) / targets.length;
      for (const m of targets) {
        const kw = Math.min(portion, need(m));
        m.inputKw += kw;
        supply.available -= kw;
        limit -= kw;
      }
      targets = targets.filter((t) => need(t) > 1e-8);
    }
  }
  supplies.sort((a, b) => a.targets.length - b.targets.length);
  for (const s of supplies) share(s, false, s.available);
  let surplus = supplies.reduce((n, s) => n + s.available, 0) - otherDemand;
  result.gridEfficiency = otherDemand > 0 ? Math.max(0, Math.min(1, 1 + surplus / otherDemand)) : 1;
  for (const s of supplies) {
    const before = s.available;
    share(s, true, surplus);
    surplus -= before - s.available;
  }
  for (const [id, m] of meters) {
    if (!live.has(id)) continue;
    const unit = state.units[id];
    let budget = m.inputKw + m.chargeKwh * 3600;
    const pay = (kw: number) => {
      if (budget + 1e-8 < kw) return false;
      budget -= kw;
      m.drawKw += kw;
      return true;
    };
    // Supply lines first, then machines in saved priority order. A partial
    // second remains in the pack until it can fund a complete motor step.
    for (const b of unit.belts ?? []) if (!b.off && pay(BELT_KW)) m.runningBelts.push(beltKey(b));
    for (const l of (external.get(id) ?? []).sort(byId)) {
      if (pay(l.fast ? 2 : 1)) {
        running.add(l.id);
        m.runningLines.push(l.id);
      }
    }
    unit.bays?.forEach((b, i) => {
      if (b && !b.off && pay(b.batches ? BAY_KW[b.kind] : IDLE_KW)) m.powered.push(i);
    });
    m.chargeKwh = Math.max(0, Math.min(BATTERY_KWH, budget / 3600));
    m.usedKwh += m.drawKw / 3600;
  }
  return result;
}
