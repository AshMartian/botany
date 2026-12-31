import { resolveConveyorPort } from '../building/ConveyorGeometry';
import { BELT_TRAVEL, beltSpeed, lineTools, type SiteLine } from '../building/SitePlan';
import { forkKey } from './BranchFlow';
import { beltLimits } from './BeltRoutePolicy';
import {
  conveyorCargo,
  conveyorPaths,
  conveyorSites,
  networkSpan,
  type ConveyorParcel,
} from './ConveyorNetwork';
import type { FactoryAllocation } from './FactoryEnergy';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import { goalIncoming, settleGoalDelivery, storageGoal } from './GoalFreight';
import { goalRoutes } from './GoalRoutes';
import { automationCapability } from './MachineAutomation';
import type { ProductionSite, ProductionState } from './Production';

type Target = (id: string) => boolean;
type Power = (site: ProductionSite) => number;
interface Meter {
  drive: number;
  status: string;
}
interface Candidate {
  path: SiteLine[];
  source: ProductionSite;
  destination: ProductionSite;
  item: string;
  key: string;
  priority: number;
  weight: number;
}
export function incomingParcels(state: ProductionState, id: string) {
  return state.conveyorParcels?.filter((p) => p.to === id).length ?? 0;
}
export function conveyorSeconds(line: SiteLine) {
  return ((line.surveyLength ?? lineTools.belt.step) * BELT_TRAVEL) / lineTools.belt.step;
}

function spanMeter(
  state: ProductionState,
  live: ReadonlyMap<string, ProductionSite>,
  line: SiteLine,
  power: Power,
  grid: number,
  energy?: FactoryAllocation
): Meter {
  const stop = (status: string) => ({ drive: 0, status });
  const a = live.get(line.from),
    b = live.get(line.to);
  if (line.paused) return stop('Paused');
  if (line.split?.weight === 0) return stop('Outlet closed');
  if (
    !a ||
    !b ||
    !resolveConveyorPort(a, true, line.fromPort) ||
    !resolveConveyorPort(b, false, line.toPort)
  )
    return stop('Port unavailable');
  for (const s of [a, b]) {
    if (state.recovery?.['building:' + s.id]?.phase === 'reserved') return stop('Port closing');
    const capability = automationCapability(s.blueprintId);
    const reason = capability.availability(
      s,
      state.units[s.id],
      state,
      s === a ? 'source' : 'destination'
    );
    if (reason) return stop(reason);
    if (!capability.conveyorTransit && !power(s)) return stop('Port offline');
  }
  const dedicated = energy && (a.factoryLayout === 1 || b.factoryLayout === 1);
  if (dedicated ? !energy.line(line.id) : grid <= 0) return stop('Belt unpowered');
  return { drive: beltSpeed(line, dedicated ? 1 : grid), status: 'Moving' };
}

export function conveyorDemand(
  state: ProductionState,
  destination: ProductionSite,
  item: string,
  atTarget?: Target
) {
  const target = automationCapability(destination.blueprintId);
  const unit = state.units[destination.id];
  if (
    !target.accepts(item) ||
    target.reason(destination, unit, atTarget) ||
    target.availability(destination, unit, state, 'destination') ||
    state.recovery?.['building:' + destination.id]?.phase === 'reserved'
  )
    return 0;
  return Math.max(
    0,
    Math.min(
      bufferCapacity(destination.blueprintId) -
        usedCapacity(unit) -
        incomingParcels(state, destination.id),
      target.requested(destination, unit, item, atTarget) -
        goalIncoming(state, destination.id, item)
    )
  );
}

/** Demand for the Auto picker on this span, including an unfinished preview
 * graph. Demand is independent of stock. planConveyors.available adds stock,
 * power, share, Keep, capacity and all remaining dispatch gates. */
export function spanDemand(
  state: ProductionState,
  sites: readonly ProductionSite[],
  span: SiteLine,
  item: string,
  atTarget?: Target
) {
  const graph = {
    ...state,
    lines: [...(state.lines ?? []).filter((l) => l.id !== span.id), { ...span, auto: true }],
  };
  const nodes = new Set(state.conveyorJunctions?.map((s) => s.id));
  const all = new Map(sites.map((s) => [s.id, s]));
  const sources = new Set([span.from]);
  for (const id of sources) {
    if (!nodes.has(id)) continue;
    for (const edge of graph.lines) {
      if (
        edge.kind === 'belt' &&
        edge.to === id &&
        !edge.paused &&
        edge.split?.weight !== 0 &&
        (edge.auto || edge.item === item)
      )
        sources.add(edge.from);
    }
  }
  const destinations = new Set<string>();
  for (const from of sources) {
    const s = all.get(from);
    if (!s || nodes.has(from)) continue;
    const producer = automationCapability(s.blueprintId);
    if (
      producer.availability(s, state.units[from], state, 'source') ||
      (producer.fixedOutputs && producer.outputs() && !producer.outputs()?.includes(item))
    )
      continue;
    for (const path of conveyorPaths(graph, from, item)) {
      if (!path.some((l) => l.id === span.id)) continue;
      const to = path[path.length - 1].to;
      destinations.add(to);
    }
  }
  let requested = 0;
  for (const id of destinations) {
    const dest = all.get(id);
    if (dest) requested += conveyorDemand(state, dest, item, atTarget);
  }
  return requested;
}

function destinationIssue(
  state: ProductionState,
  dest: ProductionSite,
  item: string,
  auto: boolean,
  atTarget?: Target,
  delivery = false
) {
  const target = automationCapability(dest.blueprintId),
    unit = state.units[dest.id];
  const reason = target.reason(dest, unit, atTarget);
  if (reason) return reason;
  if (
    usedCapacity(unit) + (delivery ? 0 : incomingParcels(state, dest.id)) >=
    bufferCapacity(dest.blueprintId)
  )
    return 'Destination full';
  if (auto) {
    const requested = delivery
      ? target.requested(dest, unit, item, atTarget)
      : conveyorDemand(state, dest, item, atTarget);
    if (!target.accepts(item) || !(requested >= 1)) return 'Waiting for demand';
  } else if (!target.manualAccepts(item) || !target.manualAllows(dest, unit, item))
    return 'Check receiver';
}

/** One end-to-end check, including Keep and the original goal owner even if
 * several junctions separate the real source and sink. */
function eligible(state: ProductionState, option: Candidate, atTarget?: Target) {
  const { source, destination, item, path } = option;
  const from = source.id,
    to = destination.id;
  const producer = automationCapability(source.blueprintId),
    unit = state.units[from];
  const auto = path.some((line) => line.auto);
  const reserve = Math.max(...path.map((l) => l.reserve));
  const route = { ...path[0], from, to, item, auto, reserve };
  const { keep, supplied } = beltLimits(state, route, goalRoutes(state), source);
  if (supplied || !(unit?.stock[item] > keep)) return false;
  if (
    auto &&
    (!(producer.exportable(source, unit, item) >= 1) ||
      (producer.fixedOutputs && producer.outputs() && !producer.outputs()?.includes(item)))
  )
    return false;
  return !destinationIssue(state, destination, item, auto, atTarget);
}

/** Each physical span has one slot. A parcel reserves its remaining spans at
 * pickup, releasing each as it exits. No competing pickup can overtake it or
 * deadlock on a cycle. A paused final span can hold its own load at entry. */
export function planConveyors(
  state: ProductionState,
  sites: ReadonlyMap<string, ProductionSite>,
  power: Power,
  grid: number,
  energy?: FactoryAllocation,
  atTarget?: Target
) {
  const meters = new Map<string, Meter>(),
    loads: ConveyorParcel[] = [];
  const shares = { ...state.conveyorShares };
  const available = new Map<string, Set<string>>();
  const result = { meters, loads, shares, available };
  if (!state.conveyorJunctions?.length) return result;
  const live = new Map(sites);
  for (const s of conveyorSites(state, { x: 0, z: 0 })) live.set(s.id, s);
  const occupied = new Set(state.conveyorParcels?.flatMap((p) => p.path.slice(p.leg)));
  // A configured fork shares one dispatch budget. Counting its busy output
  // as idle would alternate 75/25 branches 50/50 as each load enters a leg.
  // A blocked output immediately releases that budget to the other branches.
  const busy = new Set<string>();
  const speeds = new Map<string, number>(),
    starts = new Set<ProductionSite>();
  for (const line of state.lines ?? []) {
    if (!networkSpan(state, line)) continue;
    const meter = spanMeter(state, live, line, power, grid, energy);
    speeds.set(line.id, meter.drive);
    const parcel = conveyorCargo(state, line.id);
    const receiver = parcel && live.get(parcel.to);
    if (parcel && meter.drive && receiver) {
      const status = destinationIssue(state, receiver, parcel.item, parcel.auto, atTarget, true);
      if (!status && line.split) busy.add(forkKey(line));
      if (status && parcel.progress >= 1 && parcel.to === line.to) {
        meter.status = status;
        meter.drive = 0;
      }
    }
    if (!meter.drive || parcel) meters.set(line.id, meter);
    else
      meters.set(line.id, {
        drive: 0,
        status: occupied.has(line.id) ? 'Cargo en route' : 'Waiting for demand',
      });
    const site = live.get(line.from);
    if (site && !automationCapability(site.blueprintId).conveyorTransit) starts.add(site);
  }
  const choices: Candidate[] = [];
  for (const source of starts) {
    const unit = state.units[source.id];
    for (const [item, stock] of Object.entries(unit?.stock ?? {})) {
      if (!stock) continue;
      for (const path of conveyorPaths(
        state,
        source.id,
        item,
        false,
        (l) =>
          !!speeds.get(l.id) &&
          !occupied.has(l.id) &&
          (!l.split || !busy.has(forkKey(l))) &&
          stock > l.reserve
      )) {
        const destination = live.get(path[path.length - 1].to);
        if (!destination) continue;
        const key = JSON.stringify([source.id, item, destination.id, ...path.map((l) => l.id)]);
        const option = {
          source,
          destination,
          path,
          item,
          key,
          priority: path.reduce((n, l) => n + (l.split?.priority ?? 1) - 1, 0),
          weight: Math.max(
            Number.EPSILON,
            path.reduce((n, l) => n * ((l.split?.weight ?? 100) / 100), 1)
          ),
        };
        if (!eligible(state, option, atTarget)) continue;
        choices.push(option);
        for (const l of path) {
          const items = available.get(l.id) ?? new Set<string>();
          items.add(item);
          available.set(l.id, items);
        }
      }
    }
  }
  // Weighted virtual finish times survive a reload. Compare only eligible
  // receivers. Idle consumers cannot hold the only slot on a trunk.
  const finish = (option: Candidate) => (shares[option.key] ?? 0) + 1 / option.weight;
  choices.sort(
    (a, b) => b.priority - a.priority || finish(a) - finish(b) || (a.key < b.key ? -1 : 1)
  );
  const projected = {
    ...state,
    units: { ...state.units },
    conveyorParcels: [...(state.conveyorParcels ?? [])],
  };
  for (const option of choices) {
    const { source, destination, path, item, key } = option;
    if (
      path.some((l) => occupied.has(l.id) || (l.split && busy.has(forkKey(l)))) ||
      !eligible(projected, option, atTarget)
    )
      continue;
    const unit = projected.units[source.id];
    projected.units[source.id] = {
      ...unit,
      stock: { ...unit.stock, [item]: unit.stock[item] - 1 },
    };
    const parcel = {
      from: source.id,
      to: destination.id,
      item,
      auto: path.some((l) => !!l.auto),
      path: path.map((l) => l.id),
      leg: 0,
      progress: path[0].progress / BELT_TRAVEL,
    };
    projected.conveyorParcels.push(parcel);
    loads.push(parcel);
    shares[key] = finish(option);
    for (const line of path) {
      occupied.add(line.id);
      if (line.split) busy.add(forkKey(line));
      meters.set(
        line.id,
        line === path[0]
          ? { drive: speeds.get(line.id) ?? 0, status: 'Moving' }
          : { drive: 0, status: 'Cargo en route' }
      );
    }
  }
  return result;
}
export function pickupConveyors(state: ProductionState, plan: ReturnType<typeof planConveyors>) {
  if (!plan.loads.length) return;
  state.conveyorShares = plan.shares;
  for (const p of plan.loads) {
    state.units[p.from].stock[p.item]--;
    (state.conveyorParcels ??= []).push(p);
  }
}

export function advanceParcels(
  state: ProductionState,
  live: ReadonlyMap<string, ProductionSite>,
  atTarget?: Target
) {
  if (!state.conveyorParcels?.length) return;
  const lines = new Map(state.lines?.map((l) => [l.id, l]));
  state.conveyorParcels = state.conveyorParcels.filter((p) => {
    const line = lines.get(p.path[p.leg]);
    if (!line || !line.drive) return true;
    p.progress = Math.min(1, p.progress + line.drive / conveyorSeconds(line));
    line.progress = Math.min(BELT_TRAVEL - 1e-9, p.progress * BELT_TRAVEL);
    if (p.progress < 1 - 1e-9) return true;
    if (p.leg === p.path.length - 1) {
      const receiver = live.get(p.to);
      const target = storageGoal(state.units[p.from], p.item);
      const supplied =
        target?.id === p.to && (state.units[p.to]?.stock[p.item] ?? 0) >= target.target;
      const issue = supplied
        ? 'Input supplied'
        : receiver
          ? destinationIssue(state, receiver, p.item, p.auto, atTarget, true)
          : 'Port unavailable';
      if (issue) {
        line.status = issue;
        line.drive = 0;
        return true;
      }
      const unit = (state.units[p.to] ??= { stock: {}, batches: 0, progress: 0 });
      unit.stock[p.item] = (unit.stock[p.item] ?? 0) + 1;
      settleGoalDelivery(state, p.from, p.to, p.item, 1);
    }
    line.progress = 0;
    p.progress = 0;
    p.leg++;
    return p.leg < p.path.length;
  });
}
