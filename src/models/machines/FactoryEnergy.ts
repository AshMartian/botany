import { FLOODLIGHT, floodlightSettings, type FloodlightSettings } from '../building/FloodlightSpec';
import { lampKw, type GrowLight } from './GrowLights';
import { conveyorSites } from '@/models/machines/ConveyorNetwork';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { acceptsLoad, beltKey } from './FactoryJunctions';
import { routeShares, type Sink } from './BranchFlow';
import type { ProductionSite, ProductionState, ProductionUnit } from './Production';
import {
  getMachineGenerationKw,
  getMachineDemandKw,
  MachineRegistry,
  usesAuxiliarySupply,
} from './MachineSDK';
import { METHANE_GENERATOR, methanePowerKw } from './MethaneGenerator';
import { POWERPACK, powerpackModules } from './Powerpack';
import { wireRelay, wiredSites, type SiteLine } from '../building/SitePlan';
import type { BayKind, FactoryBelt } from './FactoryBays';

// One simulation step is one second. Dispatch in kW, persist energy in kWh.
export const GRID_BATTERY = {
  host: 'power_pylon_01',
  capacityKwh: 1,
  rateKw: 12,
  cost: { lithium: 1, iron: 1, wire: 2 },
} as const;
export const BATTERY_KWH = 0.25;
export const BAY_KW: Record<BayKind, number> = { mill: 5, press: 6, assembler: 8 };
export const BELT_KW = 0.5;
export const IDLE_KW = 0.1;
export { beltKey };
const usesMotor = (b: FactoryBelt) =>
  !b.off && (acceptsLoad(b) || (!!b.cargo && (b.merge?.weight !== 0 || b.cargo.progress < 1)));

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
  disabled?: Readonly<Record<string, boolean>>;
  bay: (id: string, index: number) => boolean;
  belt: (id: string, belt: FactoryBelt) => boolean;
  line: (lineId: string) => boolean;
  gridEfficiency: number;
  /** Positive for discharge, negative for charging, per storage site. */
  batteryKw?: ReadonlyMap<string, number>;
  siteEfficiency?: ReadonlyMap<string, number>;
  wireKw?: ReadonlyMap<string, number>;
}
export interface GridDispatch extends FactoryAllocation {
  /** One dispatch feeds the simulator, the grid overview and the on-machine readouts. */
  generationKw: ReadonlyMap<string, number>;
  generatedKw: number;
  /** Discretionary grid boosts fall back to onboard power during shortages. */
  boostKw: number;
  growLights: ReadonlyMap<string, GrowLight>;
  /** Headroom needed when sunlight no longer offsets lamp demand. */
  nightLightingKw: number;
  auxiliary: ReadonlySet<string>;
  demandKw: number;
  consumedKw: number;
  consumers: number;
  /** Includes local motor buffers as well as shared batteries. */
  chargingKw: number;
  dischargingKw: number;
  unmetKw: number;
}
export function validMeter(value: unknown, bayCount = 8): boolean {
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
    m.powered.every((i) => Number.isInteger(i) && i >= 0 && i < bayCount) &&
    [m.runningBelts, m.runningLines].every(
      (a) => Array.isArray(a) && a.every((id) => typeof id === 'string')
    )
  );
}
export function isModular(site?: Pick<ProductionSite, 'factoryLayout' | 'blueprintId'>) {
  return site?.blueprintId === 'industrial_factory_01' && site.factoryLayout === 1;
}

type Site = Pick<ProductionSite, 'id' | 'blueprintId' | 'factoryLayout'> & {
  floodlight?: FloodlightSettings;
};
function bayDemand(b: NonNullable<ProductionUnit['bays']>[number]) {
  if (!b) return 0;
  return b.batches && !CraftingRegistry.getById(b.recipeId ?? '')?.retired
    ? (CraftingRegistry.getById(b.recipeId ?? '')?.batchPowerKw ?? BAY_KW[b.kind])
    : IDLE_KW;
}
export function motorDemand(unit?: ProductionUnit) {
  let kw = 0;
  for (const b of unit?.bays ?? []) if (b && !b.off) kw += bayDemand(b);
  for (const b of unit?.belts ?? []) if (usesMotor(b)) kw += BELT_KW;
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
  disabled: Readonly<Record<string, boolean>>,
  renewableFactors?: ReadonlyMap<string, number>,
  lightTargets?: ReadonlyMap<string, number>
): GridDispatch {
  const generationKw = new Map<string, number>();
  const meters = new Map<string, FactoryMeter>();
  const running = new Set<string>();
  const wireKw = new Map<string, number>(),
    siteEfficiency = new Map<string, number>();
  const batteryKw = new Map<string, number>();
  const auxiliary = new Set<string>();
  const optional = new Map<string, number>();
  const growLights = new Map<string, GrowLight>();
  const result: GridDispatch = {
    growLights,
    nightLightingKw: 0,
    auxiliary,
    boostKw: 0,
    disabled,
    generationKw,
    generatedKw: 0,
    demandKw: 0,
    consumedKw: 0,
    consumers: 0,
    chargingKw: 0,
    dischargingKw: 0,
    unmetKw: 0,
    batteryKw,
    siteEfficiency,
    wireKw,
    bay: (id, i) => !!meters.get(id)?.powered.includes(i),
    belt: (id, b) => !!meters.get(id)?.runningBelts.includes(beltKey(b)),
    line: (id) => running.has(id),
    gridEfficiency: 1,
  };
  const factories = sites.filter((s) => isModular(s)).sort(byId);
  const live = new Map(
    sites
      .filter((s) => !disabled[s.id] && state.recovery?.['building:' + s.id]?.phase !== 'reserved')
      .map((s) => [s.id, s])
  );
  for (const s of conveyorSites(state, { x: 0, z: 0 })) live.set(s.id, s);
  const outgoing = new Map<string, SiteLine[]>();
  const external = new Map<string, SiteLine[]>();
  const lines = state.lines ?? [];
  let otherDemand = 0;
  for (const line of lines) {
    if (line.paused || !live.has(line.from) || !live.has(line.to)) continue;
    if (line.kind === 'wire') {
      const targets = outgoing.get(line.from) ?? [];
      targets.push(line);
      outgoing.set(line.from, targets);
    }
    if (line.kind === 'belt') {
      result.consumers++;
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
    const motors = motorDemand(unit);
    if (motors > 0) result.consumers++;
    meter.demandKw = motors + (external.get(s.id) ?? []).reduce((n, l) => n + (l.fast ? 2 : 1), 0);
  }
  const wired = wiredSites(sites, disabled, lines);
  type Load = { id: string; demandKw: number; inputKw: number };
  const ordinary = new Map<string, Load>();
  const supplies: { available: number; paths: Map<string, SiteLine[]> }[] = [];
  const banks: {
    id: string;
    rateKw: number;
    capacityKwh: number;
    supply: (typeof supplies)[number];
  }[] = [];
  for (const site of [...live.values()].sort(byId)) {
    if (isModular(site)) continue;
    const def = MachineRegistry.get(site.blueprintId);
    if (!def) continue;
    const multiplier = wired.has(site.id) ? 0.9 : 1;
    const lamp = lampKw(site.blueprintId);
    const settings = site.blueprintId === FLOODLIGHT.id ? floodlightSettings(site.floodlight) : null;
    const peak = settings?.mode === 'off' ? 0 : settings?.strength ?? 1;
    const level = settings?.mode === 'on' ? peak : Math.min(peak, lightTargets?.get(site.id) ?? 1);
    const demandKw = (getMachineDemandKw(def) - lamp + lamp * level) * multiplier;
    if (lamp) {
      growLights.set(site.id, peak ? { level, demandKw } : { level, demandKw, idle: 'Lights off' });
      result.nightLightingKw += lamp * (peak - level) * multiplier;
    }
    if (usesAuxiliarySupply(def, wired.has(site.id))) optional.set(site.id, demandKw);
    else if (demandKw > 0) ordinary.set(site.id, { id: site.id, demandKw, inputKw: 0 });
    const rated = getMachineGenerationKw(def);
    const available =
      site.blueprintId === METHANE_GENERATOR.host
        ? methanePowerKw(state.units[site.id], 1, true)
        : rated * (renewableFactors?.get(site.id) ?? 1);
    if (rated > 0) generationKw.set(site.id, available);
    result.generatedKw += available;
    const pack = site.blueprintId === POWERPACK.host;
    if (pack) {
      const unit = (state.units[site.id] ??= { stock: {}, progress: 0, batches: 0 });
      unit.powerpackModules ??= 1;
      unit.reserveKwh ??= 0;
    }
    const charge = wireRelay(site.blueprintId) ? state.units[site.id]?.reserveKwh : undefined;
    // Keep intentional split controls in place during lulls, including closed outlets.
    if (!rated && charge === undefined) continue;
    const paths = new Map<string, SiteLine[]>([[site.id, []]]);
    for (const [id, path] of paths) {
      if (id !== site.id && !wireRelay(live.get(id)?.blueprintId)) continue;
      for (const line of outgoing.get(id) ?? []) {
        if (paths.has(line.to)) continue;
        paths.set(line.to, [...path, line]);
        const meter = meters.get(line.to);
        if (meter && (available || charge)) meter.connected = true;
      }
    }
    if (charge === undefined) supplies.push({ available, paths });
    else {
      const modules = pack ? powerpackModules(state.units[site.id]) : 1;
      const spec = pack ? POWERPACK : GRID_BATTERY;
      const rateKw = spec.rateKw * modules;
      banks.push({
        id: site.id,
        rateKw,
        capacityKwh: spec.capacityKwh * modules,
        supply: { available: Math.min(rateKw, charge * 3600), paths },
      });
    }
  }
  // A consumer reachable via a configured fork draws from cable dispatch only.
  // Other loads retain the shared grid. Charge packs only from true surplus.
  const controlled = new Set<string>();
  for (const { paths } of [...supplies, ...banks.map((b) => b.supply)])
    for (const [id, path] of paths)
      if (ordinary.has(id) && path.some((l) => l.split)) controlled.add(id);
  for (const load of ordinary.values()) if (!controlled.has(load.id)) otherDemand += load.demandKw;
  function share(
    supply: (typeof supplies)[number],
    mode: 'load' | 'grid' | 'charge' | 'backup',
    limit: number
  ) {
    if (Math.min(limit, supply.available) <= 1e-9) return;
    const sinks: Sink[] = [];
    for (const [id, path] of supply.paths) {
      const meter = meters.get(id),
        load = meter ?? ordinary.get(id);
      if (!load) continue;
      if (
        mode === 'grid'
          ? meter || controlled.has(id)
          : !meter && (mode === 'charge' || !controlled.has(id))
      )
        continue;
      const capacity =
        load.demandKw * (mode === 'grid' ? result.gridEfficiency : 1) -
        load.inputKw -
        (meter && mode === 'backup' ? meter.chargeKwh * 3600 : 0) +
        (meter && mode === 'charge' ? (BATTERY_KWH - meter.chargeKwh) * 3600 : 0);
      sinks.push({
        capacity,
        path: path.filter((l) => l.split),
        receive(kw) {
          load.inputKw += kw;
          supply.available -= kw;
          for (const l of path) wireKw.set(l.id, (wireKw.get(l.id) ?? 0) + kw);
        },
      });
    }
    routeShares(Math.min(limit, supply.available), sinks, true);
  }
  const count = (s: (typeof supplies)[number]) =>
    [...s.paths.keys()].filter((id) => meters.has(id) || controlled.has(id)).length;
  supplies.sort((a, b) => count(a) - count(b));
  for (const s of supplies) share(s, 'load', s.available);
  // Generators and local motor packs take precedence. The bank can only
  // back a wired factory or a controlled load via its own outgoing cables.
  let surplus = supplies.reduce((n, s) => n + s.available, 0) - otherDemand;
  for (const { id, supply } of banks) {
    const before = supply.available;
    share(supply, 'backup', before);
    const shared = Math.max(0, Math.min(-surplus, supply.available));
    surplus += shared;
    const draw = before - supply.available + shared;
    batteryKw.set(id, draw);
    if (shared > 0) share(supply, 'grid', shared);
  }
  for (const id of controlled) {
    const load = ordinary.get(id);
    if (load) siteEfficiency.set(id, Math.min(1, load.inputKw / load.demandKw));
  }
  result.gridEfficiency =
    otherDemand > 1e-8 ? Math.max(0, Math.min(1, 1 + surplus / otherDemand)) : 1;
  for (const s of supplies) share(s, 'grid', s.available);
  for (const s of supplies) {
    const before = s.available;
    share(s, 'charge', surplus);
    surplus -= before - s.available;
  }
  // Never recharge from another bank. Meter only the remaining surplus
  // after the factory packs and colony loads have taken their shares.
  for (const { id, rateKw, capacityKwh } of banks) {
    const unit = state.units[id];
    const kwh = unit.reserveKwh ?? 0;
    const kw =
      batteryKw.get(id) || -Math.min(rateKw, (capacityKwh - kwh) * 3600, Math.max(0, surplus));
    if (kw < 0) {
      surplus += kw;
      // Attribute direct cable charging to real remaining generator budgets.
      // Any balance is supplied by the shared grid, as for ordinary loads.
      let remaining = -kw;
      for (const source of supplies) {
        const path = source.paths.get(id);
        if (!path || path.some((line) => line.split?.weight === 0)) continue;
        const flow = Math.min(remaining, source.available);
        if (flow <= 0) continue;
        source.available -= flow;
        remaining -= flow;
        for (const line of path) wireKw.set(line.id, (wireKw.get(line.id) ?? 0) + flow);
        if (remaining <= 1e-9) break;
      }
    }
    if (kw > 0) result.dischargingKw += kw;
    else result.chargingKw -= kw;
    batteryKw.set(id, kw);
    unit.reserveKwh = Math.max(0, Math.min(capacityKwh, kwh - kw / 3600));
  }
  // Boost only with generation left after essential loads and battery
  // charging. Never borrow from a bank to replace working onboard power.
  for (const [id, kw] of optional) {
    if (surplus < kw) auxiliary.add(id);
    else {
      result.boostKw += kw;
      surplus -= kw;
      result.consumers++;
    }
  }
  result.consumers += ordinary.size;
  result.demandKw = otherDemand + result.boostKw;
  result.consumedKw = otherDemand * result.gridEfficiency + result.boostKw;
  for (const id of controlled) {
    const load = ordinary.get(id)!;
    result.demandKw += load.demandKw;
    result.consumedKw += load.inputKw;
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
    for (const b of unit.belts ?? [])
      if (usesMotor(b) && pay(BELT_KW)) m.runningBelts.push(beltKey(b));
    for (const l of (external.get(id) ?? []).sort(byId)) {
      if (pay(l.fast ? 2 : 1)) {
        running.add(l.id);
        m.runningLines.push(l.id);
      }
    }
    unit.bays?.forEach((b, i) => {
      if (b && !b.off && pay(bayDemand(b))) m.powered.push(i);
    });
    m.chargeKwh = Math.max(0, Math.min(BATTERY_KWH, budget / 3600));
    m.usedKwh += m.drawKw / 3600;
    result.demandKw += m.demandKw;
    result.consumedKw += m.drawKw;
    result.chargingKw += Math.max(0, m.inputKw - m.drawKw);
    result.dischargingKw += Math.max(0, m.drawKw - m.inputKw);
  }
  for (const [id, light] of growLights)
    light.level *= siteEfficiency.get(id) ?? result.gridEfficiency;
  result.unmetKw = Math.max(0, result.demandKw - result.consumedKw);
  return result;
}

// Clone the mutated units only. Repeated previews must never spend generator fuel,
// advance the burn timer or change any motor or reserve balance.
export function previewEnergy(
  state: ProductionState,
  sites: readonly Site[],
  disabled: Readonly<Record<string, boolean>>,
  renewableFactors?: ReadonlyMap<string, number>,
  lightTargets?: ReadonlyMap<string, number>
) {
  const units = { ...state.units };
  for (const s of sites) {
    const unit = units[s.id];
    if (!unit) continue;
    if (s.blueprintId === METHANE_GENERATOR.host)
      units[s.id] = { ...unit, stock: { ...unit.stock } };
    else if (isModular(s) || wireRelay(s.blueprintId)) units[s.id] = { ...unit };
  }
  return dispatchFactoryEnergy(
    { ...state, units },
    sites,
    disabled,
    renewableFactors,
    lightTargets
  );
}
export function hasGridBattery(state: ProductionState, sites: readonly Site[] = []) {
  return (
    sites.some((s) => s.blueprintId === POWERPACK.host) ||
    Object.values(state.units).some((unit) => unit.reserveKwh !== undefined)
  );
}
export function regulatedPower(lines: readonly SiteLine[] | undefined) {
  return lines?.some((l) => l.kind === 'wire' && l.split);
}
