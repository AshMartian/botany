import { goalRoutes, type GoalRoute } from './GoalRoutes';
import {
  goalBeltAllows,
  goalIncoming,
  goalInputs,
  goalReserve,
  settleGoalDelivery,
  storageGoal,
} from './GoalFreight';
import { storageBalance } from './StorageGoals';
import { refineryIntake, REFINERY } from './Refinery';
import { buildInput, buildReserve, buildBelt } from './BuildFreight';
import { DOME, MAT } from '../biology/Biosphere';
import { BELT_TRAVEL, beltSpeed, beltAccepts, port, type SiteLine } from '../building/SitePlan';
import { gasPipe } from './PipeMedia';
import { forkKey, routeShares, type Sink } from './BranchFlow';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import type { FactoryAllocation } from './FactoryEnergy';
import type { ProductionState, ProductionSite } from './Production';
import { PIPE } from './Irrigation';
import { CraftingRegistry, recipeOutputs } from '../building/CraftingRecipe';
import { atmosphericProcess } from './AtmosphericProcessing';
import { ingredientId } from './FactoryBays';

export function productionPower(
  disabled: Readonly<Record<string, boolean>>,
  grid: number,
  energy?: FactoryAllocation
) {
  return (site: ProductionSite) => {
    if (disabled[site.id]) return 0;
    if (site.blueprintId === PIPE) return 1;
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
// Recheck at settlement, since two runs can feed the same last slot.
function beltLimits(state: ProductionState, line: SiteLine, goals: GoalRoute[]) {
  const d = state.buildFreight?.find((request) => buildBelt(request, line));
  const { from, to, item } = line;
  const source = state.units[from];
  if (line.kind === 'belt' && !goalBeltAllows(state, line, item))
    return { keep: line.reserve, supplied: true };
  const local =
    d || source?.goal?.remaining || source?.supplyFor || source?.automatic
      ? Math.max(buildReserve(source, item), goalInputs(source, item))
      : 0;
  let supplied =
    !!d &&
    buildInput(d, to, item) &&
    (state.units[to]?.stock[item] ?? 0) >= buildReserve(state.units[to], item);
  if (goals.length && line.kind === 'belt') {
    const matching = goals.filter((r) => r.to === to && r.item === item);
    const assigned = matching.filter((r) => r.from === from);
    if (assigned.length) {
      const storage = storageGoal(source, item);
      // Also keep the slots needed for other items already aboard a rover.
      const balance = storage && storageBalance(state, storage, item);
      const incoming = balance?.incoming ?? goalIncoming(state, to, item);
      supplied =
        balance?.needed === 0 || incoming >= assigned.reduce((sum, r) => sum + r.amount, 0);
    } else {
      // A mixed belt mustn't fill the hopper with unrelated output while
      // waiting for an ingredient. Keep explicit unrelated runs independent.
      if (matching.length || (line.auto && goals.some((r) => r.from === from && r.to === to)))
        supplied = true;
      return { keep: Math.max(line.reserve, local + goalReserve(goals, from, item)), supplied };
    }
  }
  return { keep: Math.max(line.reserve, local), supplied };
}
// Auto belts select only stock accepted by the destination; sorting keeps selection stable.
export function beltItem(
  state: ProductionState,
  line: SiteLine,
  destination: ProductionSite,
  goals = goalRoutes(state)
) {
  if (!line.auto) return line.item;
  return Object.keys(state.units[line.from]?.stock ?? {})
    .sort()
    .find((item) => {
      const limits = beltLimits(state, { ...line, item }, goals);
      return (
        beltAccepts(destination.blueprintId, item) &&
        (destination.blueprintId !== REFINERY ||
          !!refineryIntake(state.units[destination.id], item)) &&
        !limits.supplied &&
        (state.units[line.from]?.stock[item] ?? 0) > limits.keep
      );
    });
}
export function autoBeltWait(state: ProductionState, line: SiteLine, destination: ProductionSite) {
  const stocked = Object.entries(state.units[line.from]?.stock ?? {}).filter(
    ([id, count]) => count > 0 && beltAccepts(destination.blueprintId, id)
  );
  if (!stocked.length)
    return { label: 'Waiting for stock', detail: 'Add compatible items to the pickup buffer.' };
  const blockedByReceiver = stocked.every(
    ([id]) =>
      destination.blueprintId === REFINERY && !refineryIntake(state.units[destination.id], id)
  );
  if (blockedByReceiver)
    return {
      label: 'Receiver not requesting stock',
      detail: 'Check the refinery goal and buffered inputs.',
    };
  if (stocked.every(([, count]) => count <= line.reserve))
    return { label: 'Stock held at pickup', detail: 'Lower Keep at A or add more of an item.' };
  return {
    label: 'Stock reserved for work',
    detail: 'Check the source orders and construction supply.',
  };
}
// Plan one tick, without moving stock. Shares and eligibility are identical in
// the live inspector and the production transaction.
export function transferFlow(
  state: ProductionState,
  live: Map<string, ProductionSite>,
  power: (site: ProductionSite) => number,
  grid: number,
  energy?: FactoryAllocation
) {
  const goals = goalRoutes(state);
  const meters = new Map<string, Meter>(),
    moves: Move[] = [];
  const forks = new Map<string, SiteLine[]>(),
    pipes = new Map<string, SiteLine[]>();
  const actualLines = new Map((state.lines ?? []).map((line) => [line.id, line]));
  const room = (s: ProductionSite) =>
    usedCapacity(state.units[s.id]) < bufferCapacity(s.blueprintId);
  const unavailable = (s: ProductionSite) =>
    state.recovery?.['building:' + s.id]?.phase === 'reserved';
  for (const l of state.lines ?? []) {
    if (l.paused || (l.kind !== 'belt' && !gasPipe(l))) continue;
    const a = live.get(l.from),
      b = live.get(l.to);
    const m = { drive: 0, status: 'Port unavailable' };
    meters.set(l.id, m);
    if (
      !a ||
      !b ||
      unavailable(a) ||
      unavailable(b) ||
      !port(l.kind, a.blueprintId, true, l.item) ||
      !port(l.kind, b.blueprintId, false, l.item)
    )
      continue;
    if (gasPipe(l)) {
      if (!power(a) || !power(b)) {
        m.status = 'Port offline';
        continue;
      }
      const list = pipes.get(l.from) ?? [];
      if (l.gasDirection !== 'reverse') list.push(l);
      pipes.set(l.from, list);
      if (l.gasDirection !== 'forward') {
        const reverse = pipes.get(l.to) ?? [];
        reverse.push({ ...l, from: l.to, to: l.from });
        pipes.set(l.to, reverse);
      }
      m.status = 'Check gas supply and outlet';
      continue;
    }
    const selected = beltItem(state, l, b, goals);
    if (!selected) {
      m.status = autoBeltWait(state, l, b).label;
      continue;
    }
    const cargoLine = l.auto ? { ...l, item: selected } : l;
    if (b.blueprintId === 'rover_pad_01' && selected !== 'maintenance_kit') continue;
    if (b.blueprintId === DOME && state.biology?.beds[b.id]?.health === 0) {
      m.status = 'Dome lost';
      continue;
    }
    const dedicated = energy && (a.factoryLayout === 1 || b.factoryLayout === 1);
    if (dedicated ? !energy.line(l.id) : grid <= 0 || !power(a) || !power(b)) {
      m.status = 'Off · check grid and ports';
      continue;
    }
    const { keep, supplied } = beltLimits(state, cargoLine, goals);
    if (supplied) {
      m.status = 'Input supplied';
      continue;
    }
    if ((state.units[a.id]?.stock[selected] ?? 0) <= keep) {
      m.status = 'Waiting for stock';
      continue;
    }
    if (b.blueprintId === REFINERY && !refineryIntake(state.units[b.id], selected)) {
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
      destination && line.kind === 'belt' ? beltItem(state, line, destination, goals) : line.item;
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
      true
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
                : !room(b)
                  ? 'Destination full'
                  : edge.split?.weight === 0
                    ? 'Outlet closed'
                    : 'Waiting for priority';
          }
          if (stocked && room(b))
            sinks.push({ capacity, path: next, receive: (n) => send(next, n) });
        }
      }
      routeShares(1, sinks, true, (l) => 1 - (meters.get(l.id)?.drive ?? 0));
    }
  }
  return { meters, moves };
}

// A received unit cannot be sent on a second run during the same tick.
export function advanceTransfers(...args: Parameters<typeof transferFlow>) {
  const [state, live] = args;
  if (!state.lines?.length) return;
  for (const line of state.lines)
    if (gasPipe(line) && line.gasAutoTarget && line.gasAutoSeen !== undefined) {
      line.gasAutoSeen = Math.min(
        line.gasAutoSeen,
        state.units[line.gasAutoTarget]?.stock[line.item] ?? 0
      );
    }
  const { meters, moves } = transferFlow(...args);
  const goals = goalRoutes(state);
  const incoming = new Map<string, number>();
  for (const l of state.lines) {
    const m = meters.get(l.id);
    if (m) Object.assign(l, m);
  }
  for (const { from, to, line, drive, item, pathReserve, reverse } of moves) {
    const src = state.units[from]?.stock,
      b = live.get(to);
    const key = (id: string) => JSON.stringify([id, item]);
    const { keep, supplied } = gasPipe(line)
      ? { keep: line.reserve, supplied: false }
      : beltLimits(state, line.auto ? { ...line, item } : line, goals);
    if (supplied) {
      line.status = 'Input supplied';
      line.drive = 0;
      continue;
    }
    if (
      !src ||
      !b ||
      (src[item] ?? 0) - (incoming.get(key(from)) ?? 0) <= Math.max(keep, pathReserve)
    ) {
      line.status = 'Waiting for stock';
      line.drive = 0;
      continue;
    }
    const receiver = (state.units[b.id] ??= { stock: {}, batches: 0, progress: 0 });
    if (b.blueprintId === REFINERY && !refineryIntake(receiver, item)) {
      line.status = 'Input supplied';
      line.drive = 0;
      continue;
    }
    if (usedCapacity(receiver) >= bufferCapacity(b.blueprintId)) {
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
    src[item]--;
    receiver.stock[item] = (receiver.stock[item] ?? 0) + 1;
    if (gasPipe(line) && (!line.gasDirection || line.gasDirection === 'auto')) {
      line.gasAutoTarget = to;
      line.gasAutoSeen = receiver.stock[item];
    }
    if (line.kind === 'belt') settleGoalDelivery(state, from, b.id, item, 1, goals);
    incoming.set(key(b.id), (incoming.get(key(b.id)) ?? 0) + 1);
  }
}
