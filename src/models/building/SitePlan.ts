import { pipeAnchors, pipeCurve, raisedPipe, spatialDistance } from './PipeHeight';
import { rotationYaw } from './FoundationFootprint';
import { previewBoundary, boundaryTouchesRun } from './StructureBoundaries';
import { METHANE_GENERATOR, generatorFuel } from '@/models/machines/MethaneGenerator';
import { POWERPACK } from '../machines/Powerpack';
import { AutomationRegistry } from '@/models/machines/AutomationSDK';
import { structureUpgrade } from '@/models/building/StructureUpgrades';
import { gasPipe, isGas, gasPorts } from '../machines/PipeMedia';
import { percentages, sameFork, validSplit, type Split } from '../machines/BranchFlow';
import { runPath, runClearance } from './RunPath';
import { requiredBufferItem, bufferMismatch, servesMeals } from '../machines/PlanetIndustry';
import {
  allowsConveyorPort,
  conveyorAnchors,
  conveyorDistance,
  conveyorConflict,
  conveyorGeometryIssue,
  conveyorIntersects,
  conveyorPath,
  explicitConveyor,
  localSite,
  resolveConveyorPort,
  type ConveyorContext,
} from './ConveyorGeometry';
import { addStructure, type Obstacle } from './StructureObstacles';
import { BuildRegistry } from './BuildRegistry';
import {
  getMachineDemandKw,
  getMachineGenerationKw,
  MachineRegistry,
} from '@/models/machines/MachineSDK';
import { EXTRACTOR, FARM, PAD, PIPE, SEEDER, TANK } from '@/models/machines/Irrigation';
import type { Point2 } from '@/models/machines/Spatial';
import type { ProductionSite } from '@/models/machines/Production';

export const lineTools = {
  wire: {
    name: 'Wire',
    color: '#ffb555',
    range: 24,
    step: 8,
    guide:
      'Connect a generator, solar array or wind turbine to a consumer. Use pylons or Powerpacks to extend the run. Factories require a wired supply to charge. Other grid loads save 10%.',
  },
  pipe: {
    name: 'Pipe',
    color: '#54dafa',
    range: 36,
    step: 9,
    guide:
      'Start at a pump, tank or junction. Connect a water hub or choose a dedicated inlet for a garden or seeder. Automatic hoses reach 18 m.',
  },
  belt: {
    name: 'Conveyor',
    color: '#a5ea92',
    range: 48,
    step: 8,
    guide:
      'Connect two stationary buffers. Choose what moves and how much stays at the source. A full destination pauses deliveries.',
  },
} as const;
export type LineKind = keyof typeof lineTools;
export const kinds = Object.keys(lineTools) as LineKind[];
export interface LineDraft {
  kind: LineKind;
  from: string;
  to: string;
  /** Metres from the first port, invariant under atlas travel and origin rebasing. */
  bends: (Point2 & { y?: number })[];
  /** Stable class port IDs. A missing pair and no bend heights denote a legacy belt. */
  fromPort?: string;
  toPort?: string;
  item: string;
  /** Move any available item from the source buffer. Absent on legacy filtered belts. */
  auto?: boolean;
  reserve: number;
  fast: boolean;
}
export interface SiteLine extends LineDraft {
  id: string;
  sections: number;
  /** Committed survey metres for offscreen travel. Recompute from live geometry on edit. */
  surveyLength?: number;
  /** Tapped spans split actual material credit. Never spend rounded display sections twice. */
  paidSections?: number;
  /** Metres of existing terrain-following deck beyond an old horizontal bill. */
  inheritedRise?: number;
  progress: number;
  paused: boolean;
  status?: string;
  /** Outgoing port policy. Omitted on legacy, independent runs. */
  split?: Split;
  /** Effective powered seconds during the previous conveyor step. */
  drive?: number;
  /** Gas pipes default to automatic direction; locks are relative to A and B. */
  gasDirection?: 'auto' | 'forward' | 'reverse';
  /** Prevent an automatic storage-to-storage delivery immediately bouncing back. */
  gasAutoTarget?: string;
  gasAutoSeen?: number;
  gasTransit?: 'forward' | 'reverse';
}
export function wireRelay(id?: string) {
  return id === 'power_pylon_01' || id === POWERPACK.host;
}
export function port(kind: LineKind, id: string, source: boolean, item = 'water') {
  if (kind === 'belt') return allowsConveyorPort(id, source);
  if (kind === 'pipe' && id === 'digester_01') return source && item === 'methane';
  if (kind === 'pipe' && id === METHANE_GENERATOR.host) return !source && generatorFuel(item);
  if (kind === 'pipe' && isGas(item)) return gasPorts.includes(id);
  if (kind === 'pipe')
    return (
      [EXTRACTOR, TANK, PIPE].includes(id) ||
      (!source && [FARM, SEEDER, 'refinery_01'].includes(id))
    );
  const def = MachineRegistry.get(id);
  return (
    wireRelay(id) || (!!def && (source ? getMachineGenerationKw(def) : getMachineDemandKw(def)) > 0)
  );
}
/** The automatic mode respects dedicated input ports. */
export function beltAccepts(blueprint: string, item: string) {
  const capability = AutomationRegistry.get(blueprint);
  if (capability) return capability.manualAccepts(item);
  if (requiredBufferItem(blueprint)) return !bufferMismatch(blueprint, item);
  if (blueprint === 'refinery_01')
    return ['water', 'iron_ore', 'silica_ore', 'regolith'].includes(item);
  return true;
}
// Progress is stored in powered seconds at standard speed, even on fast belts.
export const BELT_TRAVEL = 4;
export function beltSpeed(line: Pick<SiteLine, 'fast'>, efficiency: number) {
  return Math.min(1, Math.max(0, efficiency)) * (line.fast ? 2 : 1);
}
export function validLine(l: SiteLine, items: string[]) {
  return (
    !!l &&
    kinds.includes(l.kind) &&
    (l.split === undefined || validSplit(l.split)) &&
    (l.gasDirection === undefined ||
      (gasPipe(l) && ['auto', 'forward', 'reverse'].includes(l.gasDirection))) &&
    (l.gasAutoTarget === undefined ||
      (gasPipe(l) && typeof l.gasAutoTarget === 'string' && !!l.gasAutoTarget)) &&
    (l.gasAutoSeen === undefined ||
      (gasPipe(l) && Number.isSafeInteger(l.gasAutoSeen) && l.gasAutoSeen >= 0)) &&
    (l.gasTransit === undefined || (gasPipe(l) && ['forward', 'reverse'].includes(l.gasTransit))) &&
    (l.drive === undefined ||
      ((l.kind === 'belt' || gasPipe(l)) &&
        Number.isFinite(l.drive) &&
        l.drive >= 0 &&
        l.drive <= 2)) &&
    [l.from, l.to, l.id].every((id) => typeof id === 'string' && id.length > 0) &&
    l.from !== l.to &&
    [l.fromPort, l.toPort].every(
      (id) => id === undefined || (l.kind === 'belt' && typeof id === 'string' && !!id.trim())
    ) &&
    Array.isArray(l.bends) &&
    l.bends.length <= 8 &&
    l.bends.every(
      (p) =>
        p &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.z) &&
        (p.y === undefined || (l.kind !== 'wire' && Number.isFinite(p.y))) &&
        Math.hypot(p.x, p.z, p.y ?? 0) <= lineTools[l.kind].range + 1e-6
    ) &&
    Number.isInteger(l.sections) &&
    l.sections > 0 &&
    l.sections <= Math.ceil(lineTools[l.kind].range / lineTools[l.kind].step) &&
    (l.paidSections === undefined ||
      (explicitConveyor(l) &&
        Number.isFinite(l.paidSections) &&
        l.paidSections > 0 &&
        l.paidSections < 7 &&
        l.paidSections < l.sections + 1)) &&
    (l.inheritedRise === undefined ||
      (l.paidSections !== undefined &&
        Number.isFinite(l.inheritedRise) &&
        l.inheritedRise >= 0 &&
        l.inheritedRise <= lineTools.belt.range)) &&
    (l.surveyLength === undefined ||
      (explicitConveyor(l) &&
        Number.isFinite(l.surveyLength) &&
        l.surveyLength >= 0.5 &&
        l.surveyLength <= l.sections * lineTools.belt.step + 1e-6 &&
        l.surveyLength <=
          (l.paidSections ?? l.sections) * lineTools.belt.step + (l.inheritedRise ?? 0) + 1e-6)) &&
    typeof l.paused === 'boolean' &&
    (l.auto === undefined || (l.kind === 'belt' && typeof l.auto === 'boolean')) &&
    typeof l.fast === 'boolean' &&
    Number.isInteger(l.reserve) &&
    l.reserve >= 0 &&
    l.reserve <= 240 &&
    Number.isFinite(l.progress) &&
    l.progress >= 0 &&
    l.progress < BELT_TRAVEL &&
    items.includes(l.item) &&
    (l.status === undefined || typeof l.status === 'string')
  );
}
export function linePoints(line: LineDraft, start: Point2 & { y?: number }, end: Point2 & { y?: number }, ground?: (x: number,z: number) => number | undefined) {
  if (raisedPipe(line)) return pipeAnchors(line, { ...start, y: start.y ?? 0 }, { ...end, y: end.y ?? start.y ?? 0 }, ground);
  return [start, ...line.bends.map((p) => ({ x: start.x + p.x, z: start.z + p.z })), end];
}
// Survey anchors remain editable and billable. Rendering, picking, clearance
// and navigation follow the actual run between those anchors.
export function linePath(line: LineDraft, start: Point2 & { y?: number }, end?: Point2 & { y?: number }, ground?: (x:number,z:number)=>number|undefined) {
  const points = linePoints(line, start, end ?? start, ground);
  if (!end) points.pop();
  return raisedPipe(line) ? pipeCurve(points as import('../machines/Spatial').WorldPoint[]) : runPath(line.kind, points);
}
export const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);
export function projectLeg(a: Point2, b: Point2, p: Point2) {
  const x = b.x - a.x,
    z = b.z - a.z;
  if (!x && !z) return a;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.z - a.z) * z) / (x * x + z * z)));
  const ay = (a as { y?: number }).y, by = (b as { y?: number }).y;
  return { x: a.x + x * t, z: a.z + z * t, ...(ay !== undefined && by !== undefined ? { y: ay + (by - ay) * t } : {}) };
}
export function clearance(a: Point2, b: Point2, p: Point2) {
  return distance(p, projectLeg(a, b, p));
}
export function intersectsRun(points: Point2[], kind: LineKind, center: Point2, radius: number) {
  const limit = radius + runClearance[kind];
  for (let i = 1; i < points.length; i++) {
    if (clearance(points[i - 1], points[i], center) < limit) return true;
  }
  return false;
}
// Keep the displayed percentages and the dispatch weights in sync when the
// player adds, reroutes or removes an outlet from a manual group.
export function rebalance(lines: SiteLine[], anchor: SiteLine) {
  const group = lines.filter((l) => sameFork(l, anchor));
  if (!group.some((l) => l.split)) return;
  if (group.length === 1) {
    delete group[0].split;
    return;
  }
  const policy = percentages(group);
  group.forEach((l, i) => (l.split = policy[i]));
}

export function lineCost(kind: LineKind, sections: number) {
  const cost: Record<string, number> = {};
  if (sections > 0) {
    if (kind !== 'wire') cost.Iron = sections;
    if (kind !== 'pipe') cost.Wire = sections;
  }
  return cost;
}
export function quoteLine(
  line: LineDraft,
  sites: readonly ProductionSite[],
  existing: readonly SiteLine[],
  editId = '',
  context: ConveyorContext = {}
) {
  const a = sites.find((s) => s.id === line.from),
    b = sites.find((s) => s.id === line.to);
  const tool = lineTools[line.kind],
    previous = existing.find((l) => l.id === editId);
  const explicit = explicitConveyor(line);
  const pipe = raisedPipe(line);
  const anchors = explicit && a && b ? conveyorAnchors(line, a, b, context) : [];
  const points = explicit ? anchors : a && b ? pipe ? pipeAnchors(line, a.position, b.position, context.ground) : linePoints(line, a.position, b.position) : [];
  const legs = explicit
    ? anchors.slice(1).map((p, i) => conveyorDistance(p, anchors[i]))
    : pipe ? (points as import('../machines/Spatial').WorldPoint[]).slice(1).map((p, i) => spatialDistance(p, (points as import('../machines/Spatial').WorldPoint[])[i]))
      : points.slice(1).map((p, i) => distance(p, points[i]));
  const deck = explicit && a && b ? conveyorPath(line, a, b, context) : [];
  const path = explicit ? deck : pipe ? pipeCurve(points as import('../machines/Spatial').WorldPoint[]) : runPath(line.kind, points);
  const length = legs.reduce((n, d) => n + d, 0);
  // World/engine round trips introduce sub-micrometre noise at exact section boundaries.
  const sections = Math.ceil((length - (explicit ? 1e-6 : 0)) / tool.step);
  const paid = previous?.paidSections;
  const add =
    paid === undefined
      ? Math.max(0, sections - (previous?.sections ?? 0))
      : Math.max(0, Math.ceil((length - (previous?.inheritedRise ?? 0) - 1e-6) / tool.step - paid));
  const cost = lineCost(line.kind, add);
  function issue() {
    if (editId && (!previous || previous.kind !== line.kind))
      return 'Reopen this line before editing.';
    if (!a || !port(line.kind, a.blueprintId, true, line.item)) return 'Choose a starting port.';
    if (!b || !port(line.kind, b.blueprintId, false, line.item) || a === b)
      return 'Choose a different destination.';
    if (
      explicit &&
      (!resolveConveyorPort(a, true, line.fromPort) || !resolveConveyorPort(b, false, line.toPort))
    )
      return 'Choose an available conveyor port.';
    if (
      line.kind !== 'belt' &&
      (line.fromPort !== undefined ||
        line.toPort !== undefined ||
        (line.kind === 'wire' && line.bends.some((p) => p.y !== undefined)))
    )
      return 'Choose a conveyor for deck ports, or a pipe for raised bends.';
    if (pipe) {
      if (line.bends.some((p) => p.y !== undefined && (!Number.isFinite(p.y) || Math.abs(p.y) > 8)))
        return 'Keep pipe bends within 8 m of A.';
      for (let i=1; i<path.length; i++) {
        const a = path[i-1] as import('../machines/Spatial').WorldPoint, b = path[i] as import('../machines/Spatial').WorldPoint;
        const count = Math.max(1,Math.ceil(distance(a,b)/0.5));
        for (let j=0; j<=count; j++) {
          const t=j/count, x=a.x+(b.x-a.x)*t, z=a.z+(b.z-a.z)*t;
          const ground = context.ground?.(x,z);
          if (context.ground && ground === undefined) return 'Ground loading · wait for the pipe route.';
          if (ground !== undefined && a.y+(b.y-a.y)*t < ground + 0.17) return 'Raise the pipe above the ground.';
        }
      }
    }
    if (line.kind === 'belt' && !line.auto && servesMeals(a.blueprintId) && line.item !== 'spoiled_food')
      return 'Only spoiled food leaves a meal counter.';
    if (line.kind === 'belt' && !line.auto && !beltAccepts(b.blueprintId, line.item))
      return (
        bufferMismatch(b.blueprintId, line.item) ||
        'Feed Iron Ore, Silica Ore, Regolith or Water to the Refinery.'
      );
    if (!Number.isInteger(line.reserve) || line.reserve < 0 || line.reserve > 240)
      return 'Keep 0–240 whole items.';
    if (!Number.isFinite(length) || length > tool.range)
      return 'Shorten the run to ' + tool.range + ' m or add another station.';
    if (explicit) {
      const issue = conveyorGeometryIssue(anchors, deck, context);
      if (issue) return issue;
    }
    if (line.bends.length > 8 || legs.some((d) => d < 0.5))
      return 'Use up to 8 bends, at least 0.5 m apart.';
    const spacingIssue = 'Leave 1.4 m between belts or raise the crossing by 1.25 m.';
    if (explicit && conveyorConflict(deck, deck)) return spacingIssue;
    const nodes = explicit ? new Map(sites.map((s) => [s.id, s])) : undefined;
    for (const l of existing) {
      if (l.id === editId || l.kind !== line.kind) continue;
      if (
        line.kind === 'pipe' &&
        [a, b].some((s) => s.blueprintId === PIPE && [l.from, l.to].includes(s.id)) &&
        (gasPipe(l) ? l.item : 'water') !== (gasPipe(line) ? line.item : 'water')
      )
        return 'Use a separate junction for each fluid.';
      if (line.kind === 'pipe' && l.to === b.id && [SEEDER, FARM].includes(b.blueprintId))
        return 'Edit the existing inlet for this building.';
      // A Sabatier co-produces both gases: allow one dedicated run per inlet.
      if (b.blueprintId === METHANE_GENERATOR.host && gasPipe(l) && l.item !== line.item) continue;
      if (
        (l.from === a.id &&
          l.to === b.id &&
          (!explicit ||
            ((line.fromPort ?? 'buffer') === (l.fromPort ?? 'buffer') &&
              (line.toPort ?? 'buffer') === (l.toPort ?? 'buffer'))) &&
          (line.kind !== 'belt' || line.auto || l.auto || line.item === l.item)) ||
        (l.to === a.id && l.from === b.id && line.kind !== 'belt')
      )
        return line.kind === 'belt'
          ? 'Already linked. Pick another destination.'
          : 'This connection already exists. Edit it below.';
      if (nodes) {
        const from = nodes.get(l.from),
          to = nodes.get(l.to);
        if (!from || !to) continue;
        const other = conveyorPath(l, from, to, context);
        if (!other.length && context.ground) {
          // Missing terrain anywhere on an existing span invalidates its height
          // survey. Its horizontal footprint is still known. Only a possible
          // overlap needs both surveys loaded, never a distant offscreen belt.
          const footprint = conveyorPath(l, from, to, { ...context, ground: undefined });
          const flatten = (p: Point2) => ({ x: p.x, y: 0, z: p.z });
          if (conveyorConflict(deck.map(flatten), footprint.map(flatten)))
            return 'Move closer to survey both belts at the crossing.';
          continue;
        }
        const shared = anchors.filter((_, i) => {
          if (i > 0 && i < anchors.length - 1) return false;
          const site = i === 0 ? a : b,
            port = (i === 0 ? line.fromPort : line.toPort) ?? 'buffer';
          return (
            (site === from && port === (l.fromPort ?? 'buffer')) ||
            (site === to && port === (l.toPort ?? 'buffer'))
          );
        });
        if (conveyorConflict(deck, other, shared)) return spacingIssue;
      }
    }
    for (const s of sites) {
      if (
        s === a ||
        s === b ||
        [PAD, 'hauler_01'].includes(s.blueprintId) ||
        AutomationRegistry.get(s.blueprintId)?.conveyorTransit
      )
        continue;
      const bp = BuildRegistry.getById(s.blueprintId);
      if (explicit) {
        const boxes: Obstacle[] = [];
        addStructure(boxes, localSite(s, context.origin), context.expanded?.(s.id));
        if (boxes.some((box) => conveyorIntersects(deck, box)))
          return 'Raise the belt or bend around ' + (bp?.name ?? 'the structure') + '.';
        continue;
      }
      const upgrade = structureUpgrade(s);
      if (
        bp &&
        boundaryTouchesRun(
          previewBoundary(
            {
              ...bp,
              placementFactoryLayout: s.factoryLayout ?? 0,
              previewFactoryExpansion: context.expanded?.(s.id),
              floorPlan: s.floorPlan,
              previewScale: upgrade ? { width: upgrade.width, height: 1 } : undefined,
            },
            s.position,
            rotationYaw(s.rotation)
          ),
          path,
          runClearance[line.kind]
        )
      )
        return 'Add a bend around ' + (bp?.name ?? 'the structure') + '.';
    }
    return '';
  }
  return {
    points,
    deck,
    length,
    cost,
    sections: Math.max(sections, previous?.sections ?? 0),
    ...(paid === undefined
      ? {}
      : { paidSections: paid + add, inheritedRise: previous?.inheritedRise }),
    issue: issue(),
  };
}
export function wiredSites(
  sites: readonly Pick<ProductionSite, 'id' | 'blueprintId'>[],
  disabled: Record<string, boolean>,
  lines: readonly SiteLine[],
  // Flow diagnostics also show backup power. Only a generator earns the wired demand discount.
  chargedRelay?: (id: string) => boolean
) {
  const live = new Set<string>();
  if (!lines.some((l) => l.kind === 'wire')) return live;
  const outputs = new Map<string, string[]>();
  for (const l of lines)
    if (l.kind === 'wire' && !l.paused && !disabled[l.to]) {
      const destinations = outputs.get(l.from) ?? [];
      destinations.push(l.to);
      outputs.set(l.from, destinations);
    }
  const nodes = new Map(sites.map((s) => [s.id, s.blueprintId]));
  const queue = sites
    .filter(
      (s) =>
        !disabled[s.id] &&
        (wireRelay(s.blueprintId) ? chargedRelay?.(s.id) : port('wire', s.blueprintId, true))
    )
    .map((s) => s.id);
  for (const id of queue) {
    live.add(id);
    for (const to of outputs.get(id) ?? []) {
      const type = nodes.get(to);
      if (!type || live.has(to) || !port('wire', type, false)) continue;
      live.add(to);
      if (wireRelay(type)) queue.push(to);
    }
  }
  return live;
}
