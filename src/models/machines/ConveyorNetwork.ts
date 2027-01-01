import {
  conveyorAnchors,
  conveyorDistance,
  conveyorLength,
  conveyorPath,
  projectConveyor,
  resolveConveyorPort,
  type ConveyorContext,
} from '../building/ConveyorGeometry';
import {
  BELT_TRAVEL,
  lineCost,
  lineTools,
  quoteLine,
  rebalance,
  validLine,
  type LineDraft,
  type SiteLine,
} from '../building/SitePlan';
import { validAges } from './Freshness';
import { AutomationCapability, AutomationRegistry, bufferPort } from './AutomationSDK';
import { newAutoBeltIssue } from './BeltRoutePolicy';
import { sameFork } from './BranchFlow';
import { productionItemIds, type ProductionSite, type ProductionState } from './Production';
import { localPosition, worldPosition, type Point2, type WorldPoint } from './Spatial';
import { allLines, planningSites } from './Worksite';

const fitting = 'conveyor_junction';
class ConveyorJunction extends AutomationCapability {
  readonly conveyorTransit = true;
  conveyorPorts() {
    return [{ ...bufferPort, label: 'Junction', offset: { x: 0, y: 0, z: 0 } }];
  }
  outputs() {
    return undefined;
  }
  accepts() {
    return true;
  }
  requested() {
    return 0;
  }
  exportable() {
    return 0;
  }
}
AutomationRegistry.register(fitting, new ConveyorJunction());

export interface ConveyorNode {
  id: string;
  globalPosition: WorldPoint;
}
export interface ConveyorParcel {
  foodAges?: Record<string, number>;
  /** Older loads may lack an ID. Every new pickup gets one, even on an identical path. */
  id?: string;
  from: string;
  to: string;
  item: string;
  auto: boolean;
  path: string[];
  leg: number;
  /** Fraction of current span. One is a load held at the receiving dock. */
  progress: number;
}

export function conveyorSites(state: ProductionState, origin: Point2) {
  return (state.conveyorJunctions ?? []).map(({ id, globalPosition }) => ({
    id,
    globalPosition,
    blueprintId: fitting,
    position: localPosition(globalPosition, origin),
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: '',
  }));
}
export function networkSpan(state: ProductionState, line: LineDraft) {
  return (
    line.kind === 'belt' &&
    !!state.conveyorJunctions?.some(({ id }) => line.from === id || line.to === id)
  );
}
export function conveyorCargo(state: ProductionState, id: string) {
  return state.conveyorParcels?.find((p) => p.path[p.leg] === id);
}
export function assignedCargo(state: ProductionState, id: string) {
  return state.conveyorParcels?.some((p) => p.path.includes(id));
}
export function pruneJunctions(state: ProductionState) {
  if (!state.conveyorJunctions?.length) return;
  const used = new Set(allLines(state).flatMap((l) => [l.from, l.to]));
  state.conveyorJunctions = state.conveyorJunctions.filter(({ id }) => used.has(id));
}
export function validNetwork(state: ProductionState, items: string[]) {
  const nodes = new Set<string>(),
    occupied = new Set<string>();
  if (
    state.conveyorShares !== undefined &&
    (!state.conveyorShares ||
      typeof state.conveyorShares !== 'object' ||
      Array.isArray(state.conveyorShares) ||
      Object.values(state.conveyorShares).some((n) => !Number.isFinite(n) || n < 0))
  )
    return false;
  if (
    (state.conveyorJunctions !== undefined && !Array.isArray(state.conveyorJunctions)) ||
    (state.conveyorParcels !== undefined && !Array.isArray(state.conveyorParcels))
  )
    return false;
  for (const node of state.conveyorJunctions ?? []) {
    if (
      !node ||
      typeof node.id !== 'string' ||
      !node.id ||
      nodes.has(node.id) ||
      state.units[node.id] ||
      state.worksites?.[node.id] ||
      !node.globalPosition ||
      ![node.globalPosition.x, node.globalPosition.y, node.globalPosition.z].every(Number.isFinite)
    )
      return false;
    nodes.add(node.id);
  }
  const lines = new Map(state.lines?.map((l) => [l.id, l]));
  const ids = new Set<string>();
  for (const p of state.conveyorParcels ?? []) {
    if (
      !p ||
      (p.id !== undefined && (typeof p.id !== 'string' || !p.id.trim() || ids.has(p.id))) ||
      !Array.isArray(p.path) ||
      p.path.length < 2 ||
      !items.includes(p.item) ||
      !validAges(p) ||
      (p.foodAges !== undefined &&
        (p.item !== 'food' || Object.values(p.foodAges).reduce((n, q) => n + q, 0) !== 1)) ||
      typeof p.auto !== 'boolean' ||
      !Number.isInteger(p.leg) ||
      p.leg < 0 ||
      p.leg >= p.path.length ||
      !Number.isFinite(p.progress) ||
      p.progress < 0 ||
      p.progress > 1 ||
      nodes.has(p.from) ||
      nodes.has(p.to)
    )
      return false;
    if (p.id) ids.add(p.id);
    const seen = new Set([p.from]);
    let at = p.from;
    for (const [index, id] of p.path.entries()) {
      const line = lines.get(id);
      if (
        !line ||
        line.kind !== 'belt' ||
        line.from !== at ||
        seen.has(line.to) ||
        (index < p.path.length - 1 && !nodes.has(line.to))
      )
        return false;
      if (index >= p.leg) {
        if (occupied.has(id)) return false;
        occupied.add(id);
      }
      seen.add(line.to);
      at = line.to;
    }
    if (at !== p.to) return false;
  }
  return true;
}

/** Free endpoints and projected taps use global deck metres, never engine-relative picks. */
export type ConveyorEndpoint =
  | { site: string; port?: string }
  | { point: WorldPoint; tap?: SiteLine };
export interface ConveyorDraft
  extends Pick<LineDraft, 'bends' | 'auto' | 'item' | 'reserve' | 'fast'> {
  from: ConveyorEndpoint;
  to: ConveyorEndpoint;
  expected?: SiteLine;
}
export function liveConveyorContext(state: ProductionState, origin: Point2) {
  return {
    origin,
    expanded: (id: string) => state.units[id]?.expanded ?? false,
    ground: (x: number, z: number) => globalThis.terrainManager?.sampleHeightAtEngine(x, z)?.y,
  };
}

export function sameConveyor(a: SiteLine | undefined, b: SiteLine) {
  const signature = (l: SiteLine) =>
    JSON.stringify([
      l.id,
      l.kind,
      l.from,
      l.to,
      l.fromPort,
      l.toPort,
      l.bends.map(({ x, y, z }) => [x, y, z]),
      l.sections,
      l.paidSections,
      l.inheritedRise,
      l.surveyLength,
      l.fast,
      l.reserve,
      !!l.auto,
      l.item,
      l.split?.priority,
      l.split?.weight,
      l.paused,
    ]);
  return !!a && a.kind === 'belt' && signature(a) === signature(b);
}
export function conveyorAvailability(
  state: ProductionState,
  line: LineDraft,
  sites: readonly ProductionSite[]
) {
  for (const id of [line.from, line.to]) {
    if (state.recovery?.['building:' + id]?.phase === 'reserved')
      return 'This building is being dismantled.';
    const site = sites.find((s) => s.id === id);
    if (!site) return 'Port unavailable.';
    const issue = AutomationRegistry.get(site.blueprintId)?.availability(
      site,
      state.units[id],
      state,
      id === line.from ? 'source' : 'destination'
    );
    if (issue) return issue;
  }
}

function splitCargo(state: ProductionState, first: SiteLine, second: SiteLine, ratio: number) {
  second.progress = 0;
  for (const parcel of state.conveyorParcels ?? []) {
    const index = parcel.path.indexOf(first.id);
    if (index < 0) continue;
    parcel.path.splice(index + 1, 0, second.id);
    if (index < parcel.leg) parcel.leg++;
    else if (index === parcel.leg) {
      first.progress = 0;
      if (parcel.progress >= ratio) {
        parcel.leg++;
        parcel.progress = (parcel.progress - ratio) / (1 - ratio);
      } else parcel.progress /= ratio;
      const current = parcel.leg === index ? first : second;
      current.progress = Math.min(BELT_TRAVEL - 1e-9, parcel.progress * BELT_TRAVEL);
    }
  }
}

export type ConveyorSurvey = Pick<ReturnType<typeof quoteConveyor>, 'path' | 'cost' | 'length'>;

/** Snapshot before waiting for the transaction, including the actual deck
 * rather than just section count (a lateral move may have the same bill). */
export function surveySignature({ path, cost, length }: ConveyorSurvey) {
  return JSON.stringify([path, length, cost]);
}

const stale = 'Belt changed. Select it again.';
/** Pure draft. Preview IDs are local to this disposable graph. Only the locked
 * transaction calls this with a durable ID allocator. */
export function quoteConveyor(
  state: ProductionState,
  built: readonly ProductionSite[],
  draft: ConveyorDraft,
  context: Required<ConveyorContext>,
  allocate?: () => string
) {
  let index = 0;
  const id = () => allocate?.() ?? 'preview-' + ++index;
  const lines = (state.lines ?? []).map((l) => ({ ...l }));
  const junctions = [...(state.conveyorJunctions ?? [])];
  const parcels = (state.conveyorParcels ?? []).map((p) => ({ ...p, path: [...p.path] }));
  const graph = { ...state, lines, conveyorJunctions: junctions, conveyorParcels: parcels };
  const sites = planningSites(graph, built, context.origin);
  const changed: SiteLine[] = [];
  let length = 0,
    sections = 0,
    path: WorldPoint[] = [],
    cost: Record<string, number> = {};
  let line: SiteLine | undefined;
  let waitingForPorts = false;
  const previous = lines.find((l) => l.id === draft.expected?.id);
  const site = (id: string) => sites.find((s) => s.id === id);
  const planned = (id: string) =>
    !built.some((s) => s.id === id) && !junctions.some((s) => s.id === id);
  function endpoint(input: ConveyorEndpoint, source: boolean) {
    if ('site' in input) {
      const node = site(input.site);
      const port = node && resolveConveyorPort(node, source, input.port, context.origin);
      if (!node || !port) throw Error('Choose an available conveyor port.');
      return { id: node.id, port: port.id };
    }
    if (![input.point?.x, input.point?.y, input.point?.z].every(Number.isFinite))
      throw Error('Choose a deck point.');
    let point = localPosition(input.point, context.origin);
    const original = input.tap && lines.find((l) => l.id === input.tap?.id);
    if (input.tap && (!sameConveyor(original, input.tap) || original === previous))
      throw Error(stale);
    const a = original && site(original.from),
      b = original && site(original.to);
    const anchors = original && a && b ? conveyorAnchors(original, a, b, context) : [];
    const deck = original && a && b ? conveyorPath(original, a, b, context) : [];
    const hit = projectConveyor(deck, point);
    if (original) {
      if (!hit || hit.distance > 0.05 || !a || !b)
        throw Error('Select a point on the surveyed belt.');
      point = hit.point;
    }
    const node = { id: id(), globalPosition: worldPosition({ position: point }, context.origin) };
    junctions.push(node);
    const hub = { ...node, blueprintId: fitting, position: point };
    sites.push(hub);
    if (original && a && b && hit) {
      const cut = projectConveyor(anchors, point);
      if (!cut) throw Error('Choose a point on the survey.');
      const ratio = hit.along / conveyorLength(deck);
      if (!(ratio > 0 && ratio < 1))
        throw Error('Choose the end port or tap farther along the belt.');
      const bends = (start: WorldPoint, left: boolean) =>
        original.bends.flatMap((bend, i) => {
          const anchor = anchors[i + 1];
          if (i < cut.leg !== left || conveyorDistance(anchor, point) < 0.5) return [];
          return [
            {
              x: anchor.x - start.x,
              z: anchor.z - start.z,
              ...(bend.y === undefined ? {} : { y: anchor.y - start.y }),
            },
          ];
        });
      const first = {
        ...original,
        bends: bends(anchors[0], true),
        to: node.id,
        fromPort: resolveConveyorPort(a, true, original.fromPort)?.id,
        toPort: bufferPort.id,
      };
      const second = {
        ...original,
        id: id(),
        bends: bends(point, false),
        from: node.id,
        fromPort: bufferPort.id,
        toPort: resolveConveyorPort(b, false, original.toPort)?.id,
      };
      delete second.split;
      const lengths = [
        conveyorLength(conveyorAnchors(first, a, hub, context)),
        conveyorLength(conveyorAnchors(second, hub, b, context)),
      ];
      const total = lengths[0] + lengths[1],
        paid = original.paidSections ?? original.sections;
      // Cutting never buys two rounded ends. The sum of paid fractions
      // survives every later split, including credit from an earlier shortening.
      const rise = Math.max(original.inheritedRise ?? 0, total - paid * lineTools.belt.step);
      for (const [i, half] of [first, second].entries()) {
        half.paidSections = (paid * lengths[i]) / total;
        half.inheritedRise = (rise * lengths[i]) / total;
        half.surveyLength = lengths[i];
        half.sections = Math.min(
          6,
          Math.ceil(Math.max(half.paidSections, lengths[i] / lineTools.belt.step))
        );
        delete half.status;
        delete half.drive;
        changed.push(half);
      }
      splitCargo(graph, first, second, ratio);
      lines.splice(lines.indexOf(original), 1, first, second);
    }
    return { id: node.id, port: bufferPort.id };
  }

  function validate() {
    if (draft.expected && !sameConveyor(previous, draft.expected)) throw Error(stale);
    const from = endpoint(draft.from, true),
      to = endpoint(draft.to, false);
    if (
      previous &&
      (from.id !== previous.from || to.id !== previous.to) &&
      assignedCargo(state, previous.id)
    )
      throw Error('Wait for assigned cargo before changing endpoints.');
    const run: LineDraft = {
      kind: 'belt',
      from: from.id,
      to: to.id,
      fromPort: from.port,
      toPort: to.port,
      bends: draft.bends.map(({ x, y, z }) => ({ x, y, z })),
      item: draft.item,
      auto: draft.auto,
      reserve: draft.reserve,
      fast: draft.fast,
    };
    const quote = quoteLine(run, sites, allLines(graph), previous?.id, context);
    length = quote.length;
    sections = quote.sections;
    const a = site(run.from),
      b = site(run.to);
    if (!a || !b) throw Error(stale);
    path = quote.deck;
    const fittings = junctions.length - (state.conveyorJunctions?.length ?? 0);
    cost = lineCost('belt', (quote.cost.Iron ?? 0) + fittings);
    if (quote.issue) throw Error(quote.issue);
    const issue = !previous && newAutoBeltIssue(run, sites);
    if (issue) throw Error(issue);
    line = {
      ...run,
      id: previous?.id ?? id(),
      paused: previous?.paused ?? false,
      progress: previous?.progress ?? 0,
      sections,
      surveyLength: length,
      paidSections: quote.paidSections,
      inheritedRise: quote.inheritedRise,
    };
    if (previous) {
      if (sameFork(previous, line)) line.split = previous.split;
      lines.splice(lines.indexOf(previous), 1, line);
      if (!sameFork(previous, line)) rebalance(lines, previous);
    } else lines.push(line);
    rebalance(lines, line);
    for (const half of changed) {
      const q = quoteLine(half, sites, allLines(graph), half.id, context);
      if (q.issue) throw Error(q.issue);
    }
    changed.push(line);
    const items = productionItemIds();
    for (const span of changed) {
      if (!validLine(span, items)) throw Error('Check the belt settings.');
      const issue = conveyorAvailability(state, span, sites);
      if (issue) throw Error(issue);
      if (planned(span.from) || planned(span.to)) {
        waitingForPorts = true;
        throw Error('Plan the run until both ports are built.');
      }
    }
    pruneJunctions(graph);
    if (!validNetwork(graph, items)) throw Error('Check the cargo path.');
  }
  let issue = '';
  try {
    validate();
  } catch (error) {
    issue = error instanceof Error ? error.message : 'Check this conveyor route.';
  }
  return {
    issue,
    waitingForPorts,
    length,
    sections,
    cost,
    path,
    line,
    sites,
    changed,
    lines,
    junctions: graph.conveyorJunctions,
    parcels,
  };
}

/** Search directed spans only. A real buffer terminates the route even if it
 * also has outlets. In particular a depot never becomes an implicit relay. */
export function conveyorPaths(
  state: ProductionState,
  from: string,
  item: string,
  includeClosed = false,
  usable?: (line: SiteLine) => boolean,
  order?: (a: SiteLine, b: SiteLine) => number
) {
  const nodes = new Set(state.conveyorJunctions?.map((node) => node.id));
  const outgoing = new Map<string, SiteLine[]>();
  for (const line of state.lines ?? []) {
    if (
      line.kind !== 'belt' ||
      (!line.auto && line.item !== item) ||
      (!includeClosed && (line.paused || line.split?.weight === 0))
    )
      continue;
    const group = outgoing.get(line.from) ?? [];
    group.push(line);
    outgoing.set(line.from, group);
  }
  // Prefer the local policy winner when many diamonds reconverge. Keep
  // a witness for each distinct upstream edge at every junction and for
  // each eligibility mode. This bounds expansion to 2 * E per junction
  // without enumerating every combination of branches across a graph.
  const compare = order ?? ((a: SiteLine, b: SiteLine) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  for (const group of outgoing.values()) group.sort(compare).reverse();
  const witnesses = new Map<string, Set<string>>();
  const pending: SiteLine[][] = [[]];
  const ends: SiteLine[][] = [];
  while (pending.length) {
    const path = pending.pop() ?? [];
    const at = path.length ? path[path.length - 1].to : from;
    if (path.length) {
      const key = JSON.stringify([at, path.some((l) => l.auto)]);
      const seen = witnesses.get(key) ?? new Set<string>();
      if (path.every((l) => seen.has(l.id))) continue;
      for (const line of path) seen.add(line.id);
      witnesses.set(key, seen);
    }
    for (const edge of outgoing.get(at) ?? []) {
      if (edge.to === at || path.some((l) => l.from === edge.to) || (usable && !usable(edge)))
        continue;
      const next = [...path, edge];
      if (nodes.has(edge.to)) pending.push(next);
      else ends.push(next);
    }
  }
  return ends;
}
