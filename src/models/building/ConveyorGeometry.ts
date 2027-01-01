import {
  AutomationRegistry,
  bufferPort,
  type AutomationConveyorPort,
} from '../machines/AutomationSDK';
import { MachineRegistry } from '../machines/MachineSDK';
import { bioStations, DOME } from '../biology/Biosphere';
import { trimLivingPort } from '../biology/Ports';
import { requiredBufferItem } from '../machines/PlanetIndustry';
import type { ProductionSite } from '../machines/Production';
import { localPosition, worldPosition, type Point2, type WorldPoint } from '../machines/Spatial';
import { rotationYaw } from './FoundationFootprint';
import { trimFactoryPort } from './FactoryPorts';
import { roundedPath, beltCurve, runClearance } from './RunPath';
import type { LineDraft, SiteLine } from './SitePlan';
import { addStructure, type Obstacle } from './StructureObstacles';

export const conveyorLimits = { incline: 0.65, clearance: 1.25, spacing: 1.4 } as const;
export interface ConveyorContext {
  /** Omit for already-local sites. Only X/Z are rebased. */
  origin?: Point2;
  /** Local engine metres. Missing samples fail a live survey closed. */
  ground?: (x: number, z: number) => number | undefined;
  expanded?: (id: string) => boolean | number;
}

const buffers = [
  ...bioStations,
  'storage_depot_01',
  'industrial_factory_01',
  'replicator_01',
  'refinery_01',
  'excavator_01',
  'polar_harvester_01',
  'moxie_01',
  'sabatier_01',
];
export function allowsConveyorPort(id: string, source: boolean) {
  const capability = AutomationRegistry.get(id);
  const definition = MachineRegistry.get(id);
  // An explicit MachineDefinition capability opts into its declared ports,
  // including when it replaces a legacy built-in definition.
  if (!definition?.automation && (buffers.includes(id) || (!source && !!requiredBufferItem(id))))
    return true;
  if (!capability || !capability.canConnect(source)) return false;
  if (!definition) return true; // Legacy capability-only registrations.
  return definition.ports.some(
    (p) =>
      p.type === 'item' &&
      (p.direction === 'bidirectional' || p.direction === (source ? 'out' : 'in'))
  );
}
/** Legacy buffers have a physical socket even without a registered capability. */
export function conveyorPorts(
  site: ProductionSite,
  source: boolean
): readonly AutomationConveyorPort[] {
  if (!allowsConveyorPort(site.blueprintId, source)) return [];
  const capability = AutomationRegistry.get(site.blueprintId);
  if (capability && !capability.canConnect(source)) return [];
  return (capability?.conveyorPorts(site) ?? [bufferPort]).filter(
    (p) =>
      (p.direction === 'bidirectional' || p.direction === (source ? 'out' : 'in')) &&
      !!p.id.trim() &&
      [p.offset.x, p.offset.y, p.offset.z].every(Number.isFinite)
  );
}

export function localSite(site: ProductionSite, origin?: Point2): ProductionSite {
  return origin ? { ...site, position: localPosition(worldPosition(site, origin), origin) } : site;
}

export function resolveConveyorPort(
  site: ProductionSite,
  source: boolean,
  id?: string,
  origin?: Point2
) {
  const ports = conveyorPorts(site, source);
  const port = id === undefined ? ports[0] : ports.find((p) => p.id === id);
  if (!port) return;
  const { position } = localSite(site, origin);
  const yaw = rotationYaw(site.rotation),
    c = Math.cos(yaw),
    s = Math.sin(yaw);
  const { x, y, z } = port.offset;
  return {
    ...port,
    position: { x: position.x + x * c + z * s, y: position.y + y, z: position.z + z * c - x * s },
  };
}

export function explicitConveyor(line: LineDraft) {
  return (
    line.kind === 'belt' &&
    (line.fromPort !== undefined ||
      line.toPort !== undefined ||
      line.bends.some((p) => p.y !== undefined))
  );
}

const rise = bufferPort.offset.y;
const horizontal = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);
export const conveyorDistance = (a: WorldPoint, b: WorldPoint) =>
  Math.hypot(a.x - b.x, a.z - b.z, a.y - b.y);
export function conveyorLength(path: readonly WorldPoint[]) {
  return path.reduce((length, p, i) => (i ? length + conveyorDistance(path[i - 1], p) : 0), 0);
}
export function conveyorHeight(a: WorldPoint, b: WorldPoint, t: number) {
  return a.y + (b.y - a.y) * t;
}
function lerp(a: WorldPoint, b: WorldPoint, t: number) {
  return { x: a.x + (b.x - a.x) * t, y: conveyorHeight(a, b, t), z: a.z + (b.z - a.z) * t };
}

/** Survey anchors, before corner setbacks and shell clipping. Missing bend Y
 * stays on soil. Offscreen surveys without a sampler use the endpoint grade. */
export function conveyorAnchors(
  line: LineDraft,
  a: ProductionSite,
  b: ProductionSite,
  ctx: ConveyorContext = {}
): WorldPoint[] {
  const explicit = explicitConveyor(line);
  function endpoint(site: ProductionSite, source: boolean, id?: string) {
    if (explicit) return resolveConveyorPort(site, source, id, ctx.origin)?.position;
    const { x, y, z } = localSite(site, ctx.origin).position;
    return { x, y: y + rise, z };
  }
  const start = endpoint(a, true, line.fromPort),
    end = endpoint(b, false, line.toPort);
  if (!start || !end) return [];
  const anchors = [
    start,
    ...line.bends.map((p) => ({ x: start.x + p.x, y: start.y + (p.y ?? 0), z: start.z + p.z })),
    end,
  ];
  const lengths = anchors.slice(1).map((p, i) => horizontal(p, anchors[i]));
  const total = lengths.reduce((n, d) => n + d, 0);
  let travel = 0;
  for (const [i, bend] of line.bends.entries()) {
    travel += lengths[i];
    if (bend.y !== undefined) continue;
    const p = anchors[i + 1];
    if (!ctx.ground || !explicit) p.y = conveyorHeight(start, end, travel / (total || 1));
    else {
      const ground = ctx.ground(p.x, p.z);
      if (ground === undefined || !Number.isFinite(ground)) return [];
      p.y = ground + rise;
    }
  }
  return anchors;
}

/** Sample the actual deck. Inclined legs interpolate through the same tangent
 * arcs as the rails. Soil-to-soil legs retain legacy terrain following. */
export function conveyorPath(
  line: LineDraft,
  a: ProductionSite,
  b: ProductionSite,
  ctx: ConveyorContext = {}
): WorldPoint[] {
  const anchors = conveyorAnchors(line, a, b, ctx);
  if (!anchors.length || anchors.some((p) => ![p.x, p.y, p.z].every(Number.isFinite))) return [];
  const explicit = explicitConveyor(line);
  const follows = new Set<WorldPoint>();
  if (explicit && ctx.ground)
    for (const [i, p] of anchors.entries()) {
      const bend = line.bends[i - 1];
      const floor = ctx.ground(p.x, p.z);
      if (floor === undefined || !Number.isFinite(floor)) return [];
      if (bend ? bend.y === undefined : Math.abs(p.y - floor - rise) < 1e-5) follows.add(p);
    }
  const points = roundedPath(
    anchors,
    beltCurve.max,
    beltCurve.min,
    (p, a, b, c, before, after, t) => {
      const start = conveyorHeight(b, a, before),
        end = conveyorHeight(b, c, after);
      const q = { ...p, y: start + (end - start) * t };
      if (follows.has(a) && follows.has(b) && follows.has(c)) follows.add(q);
      return q;
    }
  );
  function trim(path: WorldPoint[]) {
    for (const site of [a, b]) {
      if (path.length < 2) return;
      const id = site === a ? line.fromPort : line.toPort;
      if (explicit && (id ?? resolveConveyorPort(site, site === a)?.id) !== bufferPort.id) continue;
      if (site === b) path.reverse();
      if (site.blueprintId === DOME) trimLivingPort(path);
      if (site.factoryLayout === 1)
        trimFactoryPort(path, localSite(site, ctx.origin), ctx.expanded?.(site.id));
      if (site === b) path.reverse();
    }
  }
  if (!explicit) trim(points);
  const path: WorldPoint[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1],
      b = points[i];
    const n = Math.max(1, Math.ceil(horizontal(a, b) * 1.5));
    if (n > 256) return []; // avoid unbounded sampling of invalid or distant drafts
    for (let j = i === 1 ? 0 : 1; j <= n; j++) {
      const p = lerp(a, b, j / n);
      if (ctx.ground) {
        const ground = ctx.ground(p.x, p.z);
        if (ground === undefined || !Number.isFinite(ground)) return [];
        if (!explicit || (follows.has(a) && follows.has(b))) p.y = ground + rise;
      }
      path.push(p);
    }
  }
  if (explicit) trim(path);
  return path;
}

export interface ConveyorProjection {
  point: WorldPoint;
  /** Zero-based index of the leg start and fraction along this leg. */
  leg: number;
  t: number;
  distance: number;
  /** Travel in deck metres, including rise, from path[0]. */
  along: number;
}
/** Omit Y to project a map pick horizontally. Supply it for a 3D deck hit. */
export function projectConveyor(
  path: readonly WorldPoint[],
  point: Point2 & { y?: number }
): ConveyorProjection | undefined {
  let best: ConveyorProjection | undefined;
  let along = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      x = b.x - a.x,
      z = b.z - a.z,
      y = point.y === undefined ? 0 : b.y - a.y;
    const t = Math.max(
      0,
      Math.min(
        1,
        ((point.x - a.x) * x + (point.z - a.z) * z + ((point.y ?? a.y) - a.y) * y) /
          (x * x + z * z + y * y || 1)
      )
    );
    const p = lerp(a, b, t);
    const distance = Math.hypot(p.x - point.x, p.z - point.z, p.y - (point.y ?? p.y));
    const len = conveyorDistance(a, b);
    if (!best || distance < best.distance)
      best = { point: p, leg: i - 1, t, distance, along: along + t * len };
    along += len;
  }
  return best;
}

/** Test a swept belt against the actual rotated building envelope. */
export function conveyorIntersects(path: readonly WorldPoint[], box: Obstacle) {
  const c = Math.cos(box.yaw),
    s = Math.sin(box.yaw);
  const local = (p: WorldPoint) => [
    (p.x - box.x) * c - (p.z - box.z) * s,
    (p.z - box.z) * c + (p.x - box.x) * s,
    p.y,
  ];
  const min = [-box.halfX - runClearance.belt, -box.halfZ - runClearance.belt, box.bottom - 0.55];
  const max = [box.halfX + runClearance.belt, box.halfZ + runClearance.belt, box.top + 0.19];
  if (!path.length) return false;
  let a = local(path[0]);
  for (let i = 1; i < path.length; i++) {
    const b = local(path[i]);
    let lo = 0,
      hi = 1;
    for (let j = 0; j < 3; j++) {
      const d = b[j] - a[j];
      if (!d) {
        if (a[j] < min[j] || a[j] > max[j]) {
          hi = -1;
          break;
        }
      } else {
        const f = (min[j] - a[j]) / d,
          t = (max[j] - a[j]) / d;
        lo = Math.max(lo, Math.min(f, t));
        hi = Math.min(hi, Math.max(f, t));
      }
    }
    if (lo <= hi) return true;
    a = b;
  }
  return false;
}

const rampIssue = 'Too steep · lengthen the ramp or lower the deck.';
const terrainIssue = 'Check the terrain · move the route onto surveyed ground.';
/** Shared by live transaction and preview. Check the survey as well as the
 * rounded deck: a vertical leg would otherwise collapse during rounding. */
export function conveyorGeometryIssue(
  anchors: readonly WorldPoint[],
  path: readonly WorldPoint[],
  ctx: ConveyorContext = {}
) {
  function steep(points: readonly WorldPoint[]) {
    return points.some(
      (p, i) =>
        i > 0 &&
        Math.abs(p.y - points[i - 1].y) >
          conveyorLimits.incline * horizontal(p, points[i - 1]) + 1e-6
    );
  }
  if (steep(anchors)) return rampIssue;
  if (path.length < 2) return terrainIssue;
  if (ctx.ground) {
    for (const [i, p] of path.entries()) {
      // Sample both rails too. A deck can clip a hillside while the centre is clear.
      const q = path[i + 1] ?? path[i - 1];
      const scale = runClearance.belt / (horizontal(p, q) || 1);
      for (const w of [0, scale, -scale]) {
        const ground = ctx.ground(p.x + (q.z - p.z) * w, p.z - (q.x - p.x) * w);
        if (ground === undefined || !Number.isFinite(ground)) return terrainIssue;
        if (p.y - ground < (w ? 0.135 : 0.19) - 1e-6)
          return 'Terrain in the way · raise the deck or add a bend.';
      }
    }
  }
  return steep(path) ? rampIssue : '';
}

// A segment pair can cross between vertices. In (t,u) on the two legs,
// |deckA(t)-deckB(u)| < clearance clips the unit square to a convex polygon.
// Project its boundary into the horizontal difference plane and test the
// closest edge or an enclosed origin. This also handles parallel ramps.
function legsConflict(a: WorldPoint, b: WorldPoint, c: WorldPoint, d: WorldPoint) {
  const { spacing, clearance } = conveyorLimits;
  if (
    Math.max(a.x, b.x) + spacing <= Math.min(c.x, d.x) ||
    Math.max(c.x, d.x) + spacing <= Math.min(a.x, b.x) ||
    Math.max(a.z, b.z) + spacing <= Math.min(c.z, d.z) ||
    Math.max(c.z, d.z) + spacing <= Math.min(a.z, b.z) ||
    Math.min(a.y, b.y) - Math.max(c.y, d.y) >= clearance - 1e-6 ||
    Math.min(c.y, d.y) - Math.max(a.y, b.y) >= clearance - 1e-6
  )
    return false;
  const delta = (p: WorldPoint, q: WorldPoint) => ({ x: p.x - q.x, y: p.y - q.y, z: p.z - q.z });
  let polygon = [delta(a, c), delta(a, d), delta(b, d), delta(b, c)];
  for (const sign of [-1, 1]) {
    const clipped: WorldPoint[] = [];
    let last = polygon[polygon.length - 1];
    for (const p of polygon) {
      const inside = sign * p.y < clearance;
      const wasInside = sign * last.y < clearance;
      if (inside !== wasInside)
        clipped.push(lerp(last, p, (sign * clearance - last.y) / (p.y - last.y)));
      if (inside) clipped.push(p);
      last = p;
    }
    polygon = clipped;
    if (!polygon.length) return false;
  }
  let last = polygon[polygon.length - 1],
    positive = false,
    negative = false;
  for (const p of polygon) {
    const x = p.x - last.x,
      z = p.z - last.z;
    const t = Math.min(1, Math.max(0, -(last.x * x + last.z * z) / (x * x + z * z || 1)));
    if (Math.hypot(last.x + x * t, last.z + z * t) < spacing - 1e-6) return true;
    const turn = last.x * p.z - last.z * p.x;
    if (turn > 1e-9) positive = true;
    if (turn < -1e-9) negative = true;
    last = p;
  }
  return positive !== negative;
}

/** Only the immediate fan-out at an intentionally shared socket may overlap.
 * Supplying the same path instance checks for self-crossings. */
export function conveyorConflict(
  path: readonly WorldPoint[],
  other: readonly WorldPoint[],
  shared: readonly WorldPoint[] = []
) {
  if (path.length < 2 || other.length < 2) return false;
  const fan = 2 * conveyorLimits.spacing;
  // A shared socket allows the rails to fan apart only if their outgoing
  // directions can clear each other within the socket zone. A reversed span
  // points the same way from both sockets and cannot use this exemption.
  function direction(p: WorldPoint, deck: readonly WorldPoint[]) {
    const start = horizontal(p, deck[0]) <= horizontal(p, deck[deck.length - 1]);
    const q = deck[start ? 1 : deck.length - 2];
    const scale = fan / (horizontal(p, q) || 1);
    return { x: (q.x - p.x) * scale, z: (q.z - p.z) * scale };
  }
  const forks = shared.filter(
    (p) => horizontal(direction(p, path), direction(p, other)) >= conveyorLimits.spacing
  );
  for (let i = 1; i < path.length; i++) {
    let gap = 0;
    for (let j = path === other ? i + 1 : 1; j < other.length; j++) {
      const a = path[i - 1],
        b = path[i],
        c = other[j - 1],
        d = other[j];
      if (path === other && gap < fan) {
        gap += horizontal(c, d);
        // Adjacent chords on a continuous turn share rail space. If the
        // outside chord shrinks, the path folds back into its own deck.
        if (horizontal(a, d) + 1e-6 >= Math.max(horizontal(a, c), horizontal(b, d))) continue;
      }
      if (!legsConflict(a, b, c, d)) continue;
      if (
        forks.some(
          (p) =>
            Math.min(horizontal(p, a), horizontal(p, b)) < fan &&
            Math.min(horizontal(p, c), horizontal(p, d)) < fan
        )
      )
        continue;
      return true;
    }
  }
  return false;
}

export interface ConveyorFoot extends WorldPoint {
  ground: number;
}

function lowerDeck(foot: WorldPoint, path: readonly WorldPoint[], self = false) {
  const radius = runClearance.belt + 0.116;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i];
    if (
      Math.min(a.y, b.y) >= foot.y ||
      Math.max(a.x, b.x) + radius <= foot.x ||
      Math.min(a.x, b.x) - radius >= foot.x ||
      Math.max(a.z, b.z) + radius <= foot.z ||
      Math.min(a.z, b.z) - radius >= foot.z
    )
      continue;
    const x = b.x - a.x,
      z = b.z - a.z;
    const t = Math.max(
      0,
      Math.min(1, ((foot.x - a.x) * x + (foot.z - a.z) * z) / (x * x + z * z || 1))
    );
    // Ignore the saddle's own deck, but include grade-separated self-crossings.
    const gap = foot.y - conveyorHeight(a, b, t);
    if (
      gap > (self ? conveyorLimits.clearance - 1e-6 : 1e-6) &&
      horizontal(lerp(a, b, t), foot) < radius
    )
      return true;
  }
  return false;
}

/** Grounded saddle pairs. Omit a pair over a lower deck or roof instead of
 * driving posts through it. Both renderer and obstacle adapter use this list. */
export function conveyorSupports(
  path: readonly WorldPoint[],
  ctx: ConveyorContext = {},
  other: readonly (readonly WorldPoint[])[] = [],
  boxes: readonly Obstacle[] = []
): ConveyorFoot[] {
  const feet: ConveyorFoot[] = [];
  let at = 0.72;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      length = conveyorDistance(a, b),
      run = horizontal(a, b);
    if (!run) continue;
    while (at < length) {
      const mid = lerp(a, b, at / length);
      at += 1.65;
      const pair = [-0.31, 0.31].map((w) => {
        const x = mid.x + ((b.z - a.z) * w) / run,
          z = mid.z - ((b.x - a.x) * w) / run;
        return { x, z, y: mid.y, ground: ctx.ground ? (ctx.ground(x, z) ?? NaN) : mid.y - rise };
      });
      if (
        pair.some(
          (foot) =>
            !Number.isFinite(foot.ground) ||
            foot.ground > foot.y - 0.135 ||
            lowerDeck(foot, path, true)
        )
      )
        continue;
      if (
        pair.some((foot) =>
          boxes.some((box) => conveyorIntersects([foot, { ...foot, y: foot.ground }], box))
        )
      )
        continue;
      if (pair.some((foot) => other.some((deck) => lowerDeck(foot, deck)))) continue;
      feet.push(...pair);
    }
    at -= length;
  }
  return feet;
}

/** Resolve supports after all physical paths, so creation order never decides
 * which deck can pass under another one. */
export function conveyorLayouts(
  sites: readonly ProductionSite[],
  lines: readonly SiteLine[],
  ctx: ConveyorContext = {}
) {
  const nodes = new Map(sites.map((s) => [s.id, s]));
  const decks = new Map<string, { path: WorldPoint[]; feet?: ConveyorFoot[] }>();
  const boxes: Obstacle[] = [];
  for (const l of lines) {
    if (l.kind !== 'belt') continue;
    const a = nodes.get(l.from),
      b = nodes.get(l.to);
    if (a && b) decks.set(l.id, { path: conveyorPath(l, a, b, ctx) });
  }
  if (lines.some(explicitConveyor)) {
    for (const s of sites) addStructure(boxes, localSite(s, ctx.origin), ctx.expanded?.(s.id));
    // Filter distant decks and buildings once per span, before testing feet.
    const bounds = Array.from(decks.values(), ({ path }) => {
      let left = Infinity,
        right = -Infinity,
        near = Infinity,
        far = -Infinity;
      for (const p of path) {
        left = Math.min(left, p.x);
        right = Math.max(right, p.x);
        near = Math.min(near, p.z);
        far = Math.max(far, p.z);
      }
      return { path, left, right, near, far };
    });
    for (const l of lines) {
      const d = decks.get(l.id);
      if (!d || !explicitConveyor(l)) continue;
      const box = bounds.find((b) => b.path === d.path);
      if (!box) continue;
      const margin = conveyorLimits.spacing;
      const left = box.left - margin,
        right = box.right + margin,
        near = box.near - margin,
        far = box.far + margin;
      const others = bounds
        .filter(
          (p) =>
            p.path !== d.path && p.left < right && p.right > left && p.near < far && p.far > near
        )
        .map((p) => p.path);
      const buildings = boxes.filter((b) => {
        const r = b.halfX + b.halfZ;
        return b.x + r > left && b.x - r < right && b.z + r > near && b.z - r < far;
      });
      d.feet = conveyorSupports(d.path, ctx, others, buildings);
    }
  }
  return decks;
}
