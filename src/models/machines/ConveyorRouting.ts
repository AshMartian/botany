import { moveFood } from './Freshness';
import { v4 as generateUUID } from 'uuid';
import { resolveConveyorPort } from '../building/ConveyorGeometry';
import { BELT_TRAVEL, beltSpeed, lineTools, type SiteLine } from '../building/SitePlan';
import { forkKey } from './BranchFlow';
import { compareOutlets, nextTurn, recordTurn, type ConveyorChoice } from './ConveyorForks';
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
import { goalIncoming, settleGoalDelivery, storageGoal, unreservedSpace } from './GoalFreight';
import { goalRoutes } from './GoalRoutes';
import { automationCapability } from './MachineAutomation';
import type { ProductionSite, ProductionState } from './Production';

type Target = (id: string) => boolean;
type Power = (site: ProductionSite) => number;
interface Meter {
  drive: number;
  status: string;
}
export function conveyorSeconds(line: SiteLine) {
  return ((line.surveyLength ?? lineTools.belt.step) * BELT_TRAVEL) / lineTools.belt.step;
}

const completionTolerance = 1e-9;

/** Service ceiling of one occupied span. Excess motion is discarded on exit.
 * Upstream reservations and downstream holds can reduce route throughput. */
export function spanRateLimit(line: SiteLine, drive: number) {
  if (drive <= 0) return 0;
  const ticks = Math.ceil(((1 - completionTolerance) * conveyorSeconds(line)) / drive);
  return 60 / Math.max(1, ticks);
}

// Each final span can have only one reserved delivery, even when the
// physical parcel is stalled on an earlier leg.
export function strandedCargo(
  state: ProductionState,
  built: readonly ProductionSite[],
  last: string
) {
  const parcel = state.conveyorParcels?.find((p) => p.path[p.path.length - 1] === last);
  if (!parcel) return;
  const receiver = built.find((s) => s.id === parcel.to);
  if (!receiver || !automationCapability(receiver.blueprintId).permanentClosure(receiver, state))
    return;
  const source = built.find((s) => s.id === parcel.from);
  const first = state.lines?.find((l) => l.id === parcel.path[0]);
  const issue =
    !source ||
    !first ||
    !state.units[parcel.from] ||
    automationCapability(source.blueprintId).conveyorTransit ||
    state.recovery?.['building:' + parcel.from]?.phase === 'reserved' ||
    !resolveConveyorPort(source, true, first.fromPort) ||
    automationCapability(source.blueprintId).availability(
      source,
      state.units[source.id],
      state,
      'source'
    )
      ? 'Source unavailable.'
      : unreservedSpace(state, source) < 1
        ? 'Free one space at the source.'
        : '';
  return { parcel, source, issue };
}

export function returnStrandedCargo(
  state: ProductionState,
  built: readonly ProductionSite[],
  shown: ConveyorParcel
) {
  const current = strandedCargo(state, built, shown.path[shown.path.length - 1]);
  const signature = (p: ConveyorParcel) =>
    JSON.stringify([p.id, p.from, p.to, p.item, p.auto, p.path, p.leg, p.progress]);
  if (!current || signature(current.parcel) !== signature(shown))
    throw Error('Cargo changed. Check the belt again.');
  if (current.issue) throw Error(current.issue);
  const p = current.parcel;
  const line = state.lines?.find((l) => l.id === p.path[p.leg]);
  if (!line) throw Error('Belt unavailable.');
  const stock = state.units[p.from].stock;
  if (p.item === 'food') moveFood(p, state.units[p.from], 1);
  stock[p.item] = (stock[p.item] ?? 0) + 1;
  state.conveyorParcels = state.conveyorParcels?.filter((other) => other !== p);
  line.progress = 0;
  delete line.drive;
  delete line.status;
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
  const dedicated = energy && (a.factoryLayout === 1 || b.factoryLayout === 1);
  // Direct siblings keep their paid factory motor during grid outages.
  // Factory dispatch already excludes disabled or closing endpoints.
  const directMotor = dedicated && !networkSpan(state, line);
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
    if (
      (!directMotor || s.blueprintId === 'freezer_01') &&
      !capability.conveyorTransit &&
      !power(s)
    )
      return stop('Port offline');
  }
  if (dedicated ? !energy.line(line.id) : grid <= 0) return stop('Belt unpowered');
  return { drive: beltSpeed(line, dedicated ? 1 : grid), status: 'Moving' };
}

// Keep waste available to a connected digester when an ordinary storage
// outlet also accepts everything. Explicit cargo still follows its filter.
export function reserveWaste(
  state: ProductionState,
  sites: ReadonlyMap<string, ProductionSite>,
  sourceId: string,
  destination: ProductionSite,
  item: string
) {
  return (
    item === 'spoiled_food' &&
    destination.blueprintId === 'storage_depot_01' &&
    conveyorPaths(state, sourceId, item).some(
      (path) => sites.get(path[path.length - 1].to)?.blueprintId === 'digester_01'
    )
  );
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
      unreservedSpace(state, destination),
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
  const space = delivery
    ? bufferCapacity(dest.blueprintId) - usedCapacity(unit)
    : unreservedSpace(state, dest);
  if (space < 1) return 'Destination full';
  // Food can spoil after pickup. Deliver into its reserved slot even when
  // this venue only accepts edible food on new orders.
  if (delivery && item === 'spoiled_food' && target.accepts('food')) return;
  // Finish old Auto orders already on the belt before the waste-only policy.
  if (delivery && item === 'food' && dest.blueprintId === 'digester_01')
    return target.manualAllows(dest, unit, item) ? undefined : 'Check receiver';
  if (auto) {
    const requested = delivery
      ? target.requested(dest, unit, item, atTarget)
      : conveyorDemand(state, dest, item, atTarget);
    if (!target.accepts(item) || !(requested >= 1)) return 'Waiting for demand';
  } else {
    const incoming = delivery ? 0 : goalIncoming(state, dest.id, item);
    if (!target.manualAccepts(item) || !target.manualAllows(dest, unit, item, incoming))
      return 'Check receiver';
  }
}

// A standing target can be filled externally between pickup and arrival.
// The same decision must release its fork budget and keep its parcel intact.
function deliveryIssue(
  state: ProductionState,
  p: ConveyorParcel,
  receiver?: ProductionSite,
  atTarget?: Target
) {
  const target = storageGoal(state.units[p.from], p.item);
  if (target?.id === p.to && (state.units[p.to]?.stock[p.item] ?? 0) >= target.target)
    return 'Input supplied';
  return receiver
    ? destinationIssue(state, receiver, p.item, p.auto, atTarget, true)
    : 'Port unavailable';
}

function automaticOrder({ item, destination, path }: ConveyorChoice) {
  // A filtered terminal leg is an explicit order even on a shared Auto trunk.
  if (item === 'food' && destination.blueprintId === 'digester_01')
    return !!path[path.length - 1].auto;
  return path.some((line) => !!line.auto);
}

/** One end-to-end check, including Keep and the original goal owner even if
 * several junctions separate the real source and sink. */
function eligible(state: ProductionState, option: ConveyorChoice, atTarget?: Target) {
  const { source, destination, item, path } = option;
  const from = source.id,
    to = destination.id;
  const producer = automationCapability(source.blueprintId),
    unit = state.units[from];
  const auto = automaticOrder(option);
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
  const direct: ConveyorChoice[] = [];
  const result = { meters, loads, shares, available, direct };
  if (!state.conveyorJunctions?.length) return result;
  const live = new Map(sites);
  for (const s of conveyorSites(state, { x: 0, z: 0 })) live.set(s.id, s);
  const occupied = new Set(state.conveyorParcels?.flatMap((p) => p.path.slice(p.leg)));
  // A configured source can include direct siblings. Their timers
  // compete here for the same dispatch budget as shared pickups.
  const lines = state.lines ?? [];
  const configured = new Set(lines.filter((l) => l.split).map(forkKey));
  const shared = new Set(lines.filter((l) => networkSpan(state, l)).map(forkKey));
  const busy = new Set<string>();
  const speeds = new Map<string, number>(),
    starts = new Set<ProductionSite>();
  for (const line of lines) {
    if (!networkSpan(state, line) && !(configured.has(forkKey(line)) && shared.has(forkKey(line))))
      continue;
    const meter = spanMeter(state, live, line, power, grid, energy);
    speeds.set(line.id, meter.drive);
    const parcel = conveyorCargo(state, line.id);
    if (parcel && meter.drive) {
      const status = deliveryIssue(state, parcel, live.get(parcel.to), atTarget);
      if (!status && configured.has(forkKey(line))) busy.add(forkKey(line));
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
  let choices: ConveyorChoice[] = [];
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
          !!speeds.get(l.id) && !occupied.has(l.id) && !busy.has(forkKey(l)) && stock > l.reserve,
        (a, b) => compareOutlets(shares, a, b)
      )) {
        const destination = live.get(path[path.length - 1].to);
        if (!destination) continue;
        const option = { source, destination, path, item };
        if (
          path.every((line) => line.auto) &&
          reserveWaste(state, sites, source.id, destination, item)
        )
          continue;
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
  for (const id of available.keys()) meters.set(id, { drive: 0, status: 'Waiting for priority' });
  const projected = {
    ...state,
    units: { ...state.units },
    conveyorParcels: [...(state.conveyorParcels ?? [])],
  };
  while (choices.length) {
    // Prefer spoiled cargo over biomass on a shared inlet, keeping the
    // normal arbitration between eligible water and feed lines.
    const waste = new Set(
      choices
        .filter((c) => c.item === 'spoiled_food' && c.destination.blueprintId === 'digester_01')
        .map((c) => c.destination.id)
    );
    const option = nextTurn(
      waste.size
        ? choices.filter((c) => c.item !== 'biomass' || !waste.has(c.destination.id))
        : choices,
      shares
    );
    const { source, destination, path, item } = option;
    for (const line of path) {
      occupied.add(line.id);
      if (configured.has(forkKey(line))) busy.add(forkKey(line));
      meters.set(
        line.id,
        line === path[0]
          ? { drive: speeds.get(line.id) ?? 0, status: 'Moving' }
          : { drive: 0, status: 'Cargo en route' }
      );
    }
    if (path.length === 1) {
      // No physical item exists until this direct timer actually settles.
      direct.push(option);
    } else {
      const unit = projected.units[source.id];
      projected.units[source.id] = {
        ...unit,
        stock: { ...unit.stock, [item]: unit.stock[item] - 1 },
      };
      const parcel = {
        from: source.id,
        to: destination.id,
        item,
        auto: automaticOrder(option),
        path: path.map((l) => l.id),
        leg: 0,
        progress: path[0].progress / BELT_TRAVEL,
      };
      projected.conveyorParcels.push(parcel);
      loads.push(parcel);
      recordTurn(shares, option);
    }
    choices = choices.filter(
      (candidate) =>
        !candidate.path.some((l) => occupied.has(l.id) || busy.has(forkKey(l))) &&
        eligible(projected, candidate, atTarget)
    );
  }
  return result;
}
export function pickupConveyors(state: ProductionState, plan: ReturnType<typeof planConveyors>) {
  if (!plan.loads.length) return;
  state.conveyorShares = plan.shares;
  for (const p of plan.loads) {
    if (p.item === 'food') moveFood(state.units[p.from], p, 1);
    state.units[p.from].stock[p.item]--;
    (state.conveyorParcels ??= []).push({ ...p, id: generateUUID() });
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
    if (p.progress < 1 - completionTolerance) return true;
    if (p.leg === p.path.length - 1) {
      const receiver = live.get(p.to);
      const issue = deliveryIssue(state, p, receiver, atTarget);
      if (issue) {
        line.status = issue;
        line.drive = 0;
        return true;
      }
      const unit = (state.units[p.to] ??= { stock: {}, batches: 0, progress: 0 });
      if (p.item === 'food') moveFood(p, unit, 1);
      unit.stock[p.item] = (unit.stock[p.item] ?? 0) + 1;
      settleGoalDelivery(state, p.from, p.to, p.item, 1);
    }
    line.progress = 0;
    p.progress = 0;
    p.leg++;
    return p.leg < p.path.length;
  });
}
