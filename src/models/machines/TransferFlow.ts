import { moveFood } from './Freshness';
import { METHANE_GENERATOR } from '@/models/machines/MethaneGenerator';
import { explicitConveyor, resolveConveyorPort } from '../building/ConveyorGeometry';
import { beltSourceAvailable } from './BeltSource';
import { automationCapability } from './MachineAutomation';
import { goalRoutes } from './GoalRoutes';
import { goalIncoming, settleGoalDelivery, unreservedSpace } from './GoalFreight';
import { beltLimits } from './BeltRoutePolicy';
import { nextTurn, recordTurn } from './ConveyorForks';
import {
  advanceParcels,
  planConveyors,
  pickupConveyors,
  conveyorUrgency,
  conveyorReserve,
  reserveForConsumer,
} from './ConveyorRouting';
import { DOME, MAT } from '../biology/Biosphere';
import { BELT_TRAVEL, beltSpeed, beltAccepts, port, type SiteLine } from '../building/SitePlan';
import { gasPipe } from './PipeMedia';
import { forkKey, routeShares, type Sink } from './BranchFlow';
import type { FactoryAllocation } from './FactoryEnergy';
import type { ProductionState, ProductionSite } from './Production';
import { PIPE } from './Irrigation';
import { CraftingRegistry, recipeOutputs } from '../building/CraftingRecipe';
import { atmosphericProcess } from './AtmosphericProcessing';
import { ingredientId } from './FactoryBays';

export function productionPower(
  disabled: Readonly<Record<string, boolean>>,
  grid: number,
  energy?: Pick<FactoryAllocation, 'siteEfficiency'>
) {
  return (site: ProductionSite) => {
    if (disabled[site.id]) return 0;
    if (site.blueprintId === PIPE || site.blueprintId === METHANE_GENERATOR.host) return 1;
    const delivered = energy?.siteEfficiency?.get(site.id);
    if (delivered !== undefined) return delivered;
    return [MAT, DOME, 'replicator_01', 'refinery_01', 'hauler_01'].includes(site.blueprintId) ||
      site.factoryLayout === 1
      ? 1
      : grid;
  };
}

interface Move {
  from: string;
  line: SiteLine;
  drive: number;
  item: string;
  pathReserve: number;
  to: string;
  reverse: boolean;
}
interface Meter {
  drive: number;
  status: string;
  reverse?: boolean;
}
// Auto belts select only stock accepted by the destination; sorting keeps selection stable.
export function beltItem(
  state: ProductionState,
  line: SiteLine,
  destination: ProductionSite,
  source?: ProductionSite,
  atTarget?: (id: string) => boolean,
  sites?: ReadonlyMap<string, ProductionSite>
) {
  if (!line.auto) return line.item;
  const target = automationCapability(destination.blueprintId);
  const inputs = target.preferredCargo(false);
  const preferences = inputs.length
    ? inputs
    : source
      ? automationCapability(source.blueprintId).preferredCargo(true)
      : [];
  const rank = (item: string) =>
    preferences.includes(item) ? preferences.length - preferences.indexOf(item) : 0;
  return Object.keys(state.units[line.from]?.stock ?? {})
    .sort((a, b) => {
      return rank(b) - rank(a) || (a < b ? -1 : a > b ? 1 : 0);
    })
    .find((item) => {
      if (sites && reserveForConsumer(state, sites, line.from, destination, item)) return false;
      const limits = beltLimits(state, { ...line, item }, goalRoutes(state), source);
      return (
        automationCapability(destination.blueprintId).accepts(item) &&
        automationCapability(destination.blueprintId).requested(
          destination,
          state.units[destination.id],
          item,
          atTarget
        ) > goalIncoming(state, destination.id, item) &&
        !limits.supplied &&
        beltSourceAvailable(source, state.units[line.from], item) > 0 &&
        (state.units[line.from]?.stock[item] ?? 0) > limits.keep
      );
    });
}
export function autoBeltWait(
  state: ProductionState,
  line: SiteLine,
  destination: ProductionSite,
  source?: ProductionSite,
  atTarget?: (id: string) => boolean
) {
  const receiver = automationCapability(destination.blueprintId);
  const producer = source && automationCapability(source.blueprintId);
  const outputs = producer?.outputs();
  const reason =
    (source && producer?.availability(source, state.units[source.id], state, 'source')) ??
    receiver.availability(destination, state.units[destination.id], state, 'destination') ??
    receiver.reason(destination, state.units[destination.id], atTarget);
  if (reason)
    return { label: reason, detail: 'Supplies are held at the source until conditions change.' };
  if (outputs && !outputs.some((id) => receiver.accepts(id)))
    return {
      label: 'No compatible output',
      detail: 'Choose a receiver that accepts this machine’s products.',
    };
  const unit = state.units[line.from];
  const items = Object.keys(unit?.stock ?? {}).filter((id) => receiver.accepts(id));
  if (producer && items.some((id) => producer.ambiguous(unit, id)))
    return {
      label: 'Output origin unknown',
      detail:
        'This older buffer has no output record. Choose a filtered conveyor to move a specific item.',
    };
  const stocked = items.filter((id) => beltSourceAvailable(source, unit, id) > 0);
  if (!stocked.length) {
    const buffered = items.filter((id) => (unit?.stock[id] ?? 0) > 0);
    if (!buffered.length)
      return { label: 'Waiting for stock', detail: 'Add compatible output to the pickup buffer.' };
    if (outputs && !buffered.some((id) => outputs.includes(id)))
      return {
        label: 'Waiting for output',
        detail: 'Queue production or wait for finished output at the source.',
      };
    return {
      label: 'Stock reserved for work',
      detail: 'Source orders or supply commitments need this stock.',
    };
  }
  if (
    stocked.every(
      (id) =>
        receiver.requested(destination, state.units[destination.id], id, atTarget) <=
        goalIncoming(state, destination.id, id)
    )
  )
    if (
      stocked.some(
        (id) => receiver.requested(destination, state.units[destination.id], id, atTarget) > 0
      )
    )
      return {
        label: 'Inputs en route',
        detail: 'The next inputs are already travelling to this receiver.',
      };
    else {
      const label = receiver.demandWait(destination, state.units[destination.id]);
      return {
        label,
        detail:
          label === 'Orders paused'
            ? 'Resume orders at the receiver.'
            : label === 'No work queued'
              ? 'Queue a recipe at the receiver.'
              : label === 'No demand for this stock'
                ? 'Supply the ingredients requested by the receiver.'
                : 'The receiver needs no more of this available cargo.',
      };
    }
  if (stocked.every((id) => (unit?.stock[id] ?? 0) <= line.reserve))
    return {
      label: 'Stock held at pickup',
      detail: 'Keep or supply commitments hold this stock at the source.',
    };
  return {
    label: 'Stock reserved for work',
    detail: 'Source orders, construction supply or a connected consumer retain this stock.',
  };
}
// Plan one tick, without moving stock. Shares and eligibility are identical in
// the live inspector and the production transaction.
export function transferFlow(
  state: ProductionState,
  live: Map<string, ProductionSite>,
  power: (site: ProductionSite) => number,
  grid: number,
  energy?: FactoryAllocation,
  atTarget?: (blueprintId: string) => boolean
) {
  const goals = goalRoutes(state);
  const dispatch = planConveyors(state, live, power, grid, energy, atTarget);
  const meters = new Map<string, Meter>(),
    moves: Move[] = [];
  const forks = new Map<string, SiteLine[]>(),
    pipes = new Map<string, SiteLine[]>();
  const actualLines = new Map((state.lines ?? []).map((line) => [line.id, line]));
  const room = (s: ProductionSite) => unreservedSpace(state, s) > 0;
  const unavailable = (s: ProductionSite) =>
    state.recovery?.['building:' + s.id]?.phase === 'reserved';
  for (const l of state.lines ?? []) {
    if (l.paused || dispatch.meters.has(l.id) || (l.kind !== 'belt' && !gasPipe(l))) continue;
    const a = live.get(l.from),
      b = live.get(l.to);
    const m = { drive: 0, status: 'Port unavailable' };
    meters.set(l.id, m);
    if (
      !a ||
      !b ||
      unavailable(a) ||
      unavailable(b) ||
      (explicitConveyor(l) &&
        (!resolveConveyorPort(a, true, l.fromPort) || !resolveConveyorPort(b, false, l.toPort))) ||
      !port(l.kind, a.blueprintId, true, l.item) ||
      !port(l.kind, b.blueprintId, false, l.item)
    )
      continue;
    if (gasPipe(l)) {
      // Pressurized canisters can restart an empty grid. Only stored gas
      // moves: the plant still requires electricity to produce the next unit.
      const passive =
        b.blueprintId === METHANE_GENERATOR.host &&
        !!energy?.disabled &&
        !energy.disabled[a.id] &&
        !energy.disabled[b.id];
      if (!passive && (!power(a) || !power(b))) {
        m.status = 'Port offline';
        continue;
      }
      const list = pipes.get(l.from) ?? [];
      if (l.gasDirection !== 'reverse') list.push(l);
      pipes.set(l.from, list);
      if (l.gasDirection !== 'forward' && b.blueprintId !== METHANE_GENERATOR.host) {
        const reverse = pipes.get(l.to) ?? [];
        reverse.push({ ...l, from: l.to, to: l.from });
        pipes.set(l.to, reverse);
      }
      m.status = 'Check gas supply and outlet';
      continue;
    }
    const unavailableReason =
      automationCapability(a.blueprintId).availability(a, state.units[a.id], state, 'source') ??
      automationCapability(b.blueprintId).availability(b, state.units[b.id], state, 'destination');
    if (unavailableReason) {
      m.status = unavailableReason;
      continue;
    }
    const receiverReason = automationCapability(b.blueprintId).reason(
      b,
      state.units[b.id],
      atTarget
    );
    if (receiverReason) {
      m.status = receiverReason;
      continue;
    }
    const selected = beltItem(state, l, b, a, atTarget, live);

    if (!selected) {
      m.status = autoBeltWait(state, l, b, a, atTarget).label;
      continue;
    }
    const reserve = conveyorReserve(
      state,
      { source: a, destination: b, path: [l], item: selected },
      dispatch.claims,
      atTarget
    );
    if ((state.units[a.id]?.stock[selected] ?? 0) <= reserve) {
      m.status = 'Stock reserved for work';
      continue;
    }
    const cargoLine = l.auto ? { ...l, item: selected } : l;
    if (!l.auto && !beltAccepts(b.blueprintId, selected)) continue;
    const dedicated = energy && (a.factoryLayout === 1 || b.factoryLayout === 1);
    if (
      (dedicated ? !energy.line(l.id) : grid <= 0 || !power(a) || !power(b)) ||
      (a.blueprintId === 'freezer_01' && !power(a)) ||
      (b.blueprintId === 'freezer_01' && !power(b))
    ) {
      m.status = 'Off · check grid and ports';
      continue;
    }
    const { keep, supplied } = beltLimits(state, cargoLine, goals, a);
    if (supplied) {
      m.status = 'Input supplied';
      continue;
    }
    if ((state.units[a.id]?.stock[selected] ?? 0) <= keep) {
      m.status = 'Waiting for stock';
      continue;
    }
    if (
      !l.auto &&
      !automationCapability(b.blueprintId).manualAllows(
        b,
        state.units[b.id],
        selected,
        goalIncoming(state, b.id, selected)
      )
    ) {
      m.status = 'Check output goal or buffered inputs';
      continue;
    }
    if (!room(b)) {
      m.status = 'Destination full';
      continue;
    }
    const key = forkKey(l),
      group = forks.get(key) ?? [];
    group.push(l);
    forks.set(key, group);
    m.drive = beltSpeed(l, dedicated ? 1 : grid);
  }
  function send(path: SiteLine[], drive: number) {
    for (const l of path) {
      const m = meters.get(l.id);
      if (m) {
        const original = actualLines.get(l.id)!;
        m.reverse = original.from !== l.from;
        m.drive += drive;
        m.status = m.reverse ? 'Moving reverse' : 'Moving';
      }
    }
    const terminal = path[path.length - 1];
    const line = actualLines.get(terminal.id)!;
    const destination = live.get(terminal.to);
    const item =
      destination && line.kind === 'belt'
        ? beltItem(state, line, destination, live.get(line.from), atTarget, live)
        : line.item;

    if (item)
      moves.push({
        line,
        from: path[0].from,
        to: terminal.to,
        reverse: line.from !== terminal.from,
        drive,
        item,
        pathReserve: Math.max(...path.map((edge) => edge.reserve)),
      });
  }
  for (const group of forks.values()) {
    const split = group.some((l) => l.split);
    const sinks = group.map((l) => {
      const m = meters.get(l.id) as Meter;
      const capacity = m.drive;
      m.drive = 0;
      m.status = l.split?.weight === 0 ? 'Outlet closed' : 'Waiting for priority';
      return { capacity, path: [l], receive: (n: number) => send([l], n) };
    });
    routeShares(
      split ? Math.max(...sinks.map((s) => s.capacity)) : sinks.reduce((n, s) => n + s.capacity, 0),
      sinks,
      true,
      undefined,
      (line) => {
        const dest = live.get(line.to);
        const item = dest && beltItem(state, line, dest, live.get(line.from), atTarget);
        return (
          (line.split?.priority ?? 1) * 3 + (dest && item ? conveyorUrgency(state, dest, item) : 0)
        );
      }
    );
  }
  // A gas joint has no inventory. Each path ends at a real buffer. Meter
  // every span, but settle exactly once, at the terminal, in whole batches.
  for (const [id, starts] of pipes) {
    if (live.get(id)?.blueprintId === PIPE) continue;
    for (const item of new Set(starts.map((l) => l.item))) {
      const source = live.get(id)!;
      const sourceUnit = state.units[id];
      const sourceRecipe = sourceUnit?.recipeId && CraftingRegistry.getById(sourceUnit.recipeId);
      const sourceNeeds =
        sourceRecipe && sourceUnit?.batches
          ? (Object.entries(sourceRecipe.inputs).find(
              ([name]) => ingredientId(name) === item
            )?.[1] ?? 0)
          : 0;
      const producer =
        !!atmosphericProcess(source.blueprintId)?.outputs[item] ||
        !!(sourceRecipe && recipeOutputs(sourceRecipe)[item]);
      const paths = new Map<string, SiteLine[]>([[id, []]]);
      const sinks: Sink[] = [];
      for (const [at, path] of paths) {
        for (const l of pipes.get(at) ?? []) {
          if (l.item !== item || paths.has(l.to)) continue;
          const b = live.get(l.to);
          if (!b) continue;
          const next = [...path, l];
          const first = actualLines.get(next[0].id)!;
          const sourceStock = state.units[id]?.stock[item] ?? 0;
          const heldArrival =
            !producer &&
            first.gasDirection !== 'forward' &&
            first.gasDirection !== 'reverse' &&
            first.gasAutoTarget === id &&
            sourceStock <= (first.gasAutoSeen ?? 0);
          const stocked =
            !heldArrival &&
            sourceStock > Math.max(sourceNeeds, ...next.map((edge) => edge.reserve));
          paths.set(l.to, next);
          if (b.blueprintId === PIPE) continue;
          const accepting =
            room(b) &&
            automationCapability(b.blueprintId).manualAllows(
              b,
              state.units[b.id],
              item,
              goalIncoming(state, b.id, item)
            );
          const capacity = Math.min(
            ...next.map((edge) => {
              const meter = meters.get(edge.id)!;
              const reverse = actualLines.get(edge.id)!.from !== edge.from;
              return meter.drive && meter.reverse !== reverse ? 0 : 1 - meter.drive;
            })
          );
          for (const edge of next) {
            const m = meters.get(edge.id);
            if (m && !m.drive)
              m.status = !stocked
                ? 'Waiting for ' + item
                : !accepting
                  ? 'Destination full'
                  : edge.split?.weight === 0
                    ? 'Outlet closed'
                    : 'Waiting for priority';
          }
          if (stocked && accepting)
            sinks.push({ capacity, path: next, receive: (n) => send(next, n) });
        }
      }
      routeShares(1, sinks, true, (l) => 1 - (meters.get(l.id)?.drive ?? 0));
    }
  }
  for (const [id, meter] of dispatch.meters) meters.set(id, meter);
  for (const {
    path: [line],
    item,
  } of dispatch.direct)
    moves.push({
      from: line.from,
      to: line.to,
      line,
      drive: meters.get(line.id)?.drive ?? 0,
      item,
      pathReserve: line.reserve,
      reverse: false,
    });
  return { meters, moves, dispatch };
}

// A received unit cannot be sent on a second run during the same tick.
export function advanceTransfers(...args: Parameters<typeof transferFlow>) {
  const [state, live, , , , atTarget] = args;
  if (!state.lines?.length) return;
  for (const line of state.lines)
    if (gasPipe(line) && line.gasAutoTarget && line.gasAutoSeen !== undefined) {
      line.gasAutoSeen = Math.min(
        line.gasAutoSeen,
        state.units[line.gasAutoTarget]?.stock[line.item] ?? 0
      );
    }
  const { meters, moves, dispatch } = transferFlow(...args);
  pickupConveyors(state, dispatch);
  const goals = goalRoutes(state);
  const incoming = new Map<string, number>();
  for (const l of state.lines) {
    const m = meters.get(l.id);
    if (m) Object.assign(l, m);
  }
  // Competing direct timers settle through the same fair-turn policy as shared
  // pickups. Timers and parallel belt capacity remain independent.
  const groups = new Map<string, Move[]>();
  for (const move of moves) {
    const group = groups.get(move.from) ?? [];
    group.push(move);
    groups.set(move.from, group);
  }
  moves.length = 0;
  for (const group of groups.values()) {
    const ready = group.filter(
      (move) =>
        move.line.kind === 'belt' &&
        move.drive > 0 &&
        move.line.progress + move.drive >= BELT_TRAVEL
    );
    const choices = ready.flatMap((move) => {
      const source = live.get(move.from),
        destination = live.get(move.to);
      return source && destination
        ? [
            {
              source,
              destination,
              item: move.item,
              path: [move.line],
              urgency: conveyorUrgency(state, destination, move.item),
            },
          ]
        : [];
    });
    const first = choices.length
      ? nextTurn(choices, (state.conveyorShares ??= {})).path[0].id
      : undefined;
    moves.push(
      ...group.filter((move) => move.line.id === first),
      ...group.filter((move) => move.line.id !== first)
    );
  }
  for (const { from, to, line, drive, item, pathReserve, reverse } of moves) {
    const src = state.units[from]?.stock,
      b = live.get(to);
    const key = (id: string) => JSON.stringify([id, item]);
    const { keep, supplied } = gasPipe(line)
      ? { keep: line.reserve, supplied: false }
      : beltLimits(state, line.auto ? { ...line, item } : line, goals, live.get(from));
    if (supplied) {
      line.status = 'Input supplied';
      line.drive = 0;
      continue;
    }
    if (
      !src ||
      !b ||
      (src[item] ?? 0) - (incoming.get(key(from)) ?? 0) <= Math.max(keep, pathReserve) ||
      (line.auto &&
        beltSourceAvailable(live.get(from), state.units[from], item) -
          (incoming.get(key(from)) ?? 0) <=
          0)
    ) {
      line.status = 'Waiting for stock';
      line.drive = 0;
      continue;
    }
    const receiver = (state.units[b.id] ??= { stock: {}, batches: 0, progress: 0 });
    const target = automationCapability(b.blueprintId);
    const origin = live.get(from);
    const unavailableReason =
      (origin &&
        automationCapability(origin.blueprintId).availability(
          origin,
          state.units[from],
          state,
          'source'
        )) ??
      target.availability(b, receiver, state, 'destination');
    if (unavailableReason) {
      line.status = unavailableReason;
      line.drive = 0;
      continue;
    }
    if (
      line.kind === 'belt' &&
      origin &&
      (src[item] ?? 0) <=
        conveyorReserve(
          state,
          { source: origin, destination: b, path: [line], item },
          dispatch.claims,
          atTarget
        )
    ) {
      line.status = 'Stock reserved for work';
      line.drive = 0;
      continue;
    }
    const reserved = goalIncoming(state, b.id, item);
    if (
      (line.auto && target.requested(b, receiver, item, atTarget) <= reserved) ||
      (!line.auto && !target.manualAllows(b, receiver, item, reserved))
    ) {
      line.status = 'Input supplied';
      line.drive = 0;
      continue;
    }
    if (unreservedSpace(state, b) < 1) {
      line.status = 'Destination full';
      line.drive = 0;
      continue;
    }
    if (gasPipe(line)) {
      const direction = reverse ? 'reverse' : 'forward';
      if (line.gasTransit && line.gasTransit !== direction) line.progress = 0;
      line.gasTransit = direction;
    }
    line.progress += drive;
    if (line.progress + 1e-9 < BELT_TRAVEL) continue;
    line.progress = Math.max(0, line.progress - BELT_TRAVEL);
    if (item === 'food') moveFood(state.units[from], receiver, 1);
    src[item]--;
    receiver.stock[item] = (receiver.stock[item] ?? 0) + 1;
    if (gasPipe(line) && (!line.gasDirection || line.gasDirection === 'auto')) {
      line.gasAutoTarget = to;
      line.gasAutoSeen = receiver.stock[item];
    }
    if (line.kind === 'belt') {
      if (origin)
        recordTurn((state.conveyorShares ??= {}), {
          source: origin,
          destination: b,
          path: [line],
          item,
        });
      settleGoalDelivery(state, from, b.id, item, 1, goals);
    }
    incoming.set(key(b.id), (incoming.get(key(b.id)) ?? 0) + 1);
  }
  advanceParcels(state, live, atTarget);
}
