import { finitePoint, type Point2, type WorldPoint } from '../machines/Spatial';

export const ISLAND_RADIUS = 3.3;
export const ROAD_HALF = 4.5;
export const LANE_OFFSET = 2.1;
export const ROUND_RADIUS = 9;
export const CIRCLE_LANE = 6.5;
export const BEND_RADIUS = 5;
export const MAX_ROAD_GRADE = 0.22;
export const MAX_ROAD_LENGTH = 120;

export interface RoadNode extends WorldPoint {
  id: string;
}

export interface RoadPier {
  d: number;
  side: number;
  ground: number;
  compact?: boolean;
}

export interface RoadWaypoint extends Point2 {
  rise: number;
  curved: boolean;
}
export interface RoadEdge {
  /** Ordered player controls, and the centreline at each height sample. */
  waypoints?: RoadWaypoint[];
  path?: Point2[];
  id: string;
  from: string;
  to: string;
  /** Requested rise above the chord. Approach grades can limit the available rise. */
  lift: number;
  /** Absolute surface elevation from node centre to node centre at equal intervals. */
  heights: number[];
  piers: RoadPier[];
}

/** Stored in global coordinates. Use mapRoads at the scene and navigation boundaries. */
export interface RoadNetwork {
  nodes: RoadNode[];
  edges: RoadEdge[];
}

export function mapRoads(network: RoadNetwork, fn: (point: Point2) => Point2): RoadNetwork {
  return {
    nodes: network.nodes.map((node) => {
      const { x, z } = fn(node);
      return { ...node, x, z };
    }),
    edges: network.edges.map((e) =>
      e.path
        ? {
            ...e,
            path: e.path.map((p) => {
              const { x, z } = fn(p);
              return { x, z };
            }),
            waypoints: e.waypoints?.map((p) => {
              const { x, z } = fn(p);
              return { ...p, x, z };
            }),
          }
        : e
    ),
  };
}

export function roadHeight(edge: RoadEdge, t: number) {
  const last = edge.heights.length - 1;
  const pos = Math.max(0, Math.min(1, t)) * last;
  const i = Math.floor(pos);
  const y = edge.heights[i];
  return y + (edge.heights[Math.min(i + 1, last)] - y) * (pos - i);
}

export function roadPoint(network: RoadNetwork, edge: RoadEdge, t: number, side = 0): WorldPoint {
  const a = network.nodes.find((n) => n.id === edge.from);
  const b = network.nodes.find((n) => n.id === edge.to);
  if (!a || !b) throw Error('Missing road endpoint.');
  const { x, y, z } = roadPose(a, b, edge, t, side);
  return { x, y, z };
}

const lengths = new WeakMap<Point2[], number>();
const gap = (p: Point2, q: Point2) => Math.hypot(q.x - p.x, q.z - p.z);
export function roadLength(a: Point2, b: Point2, edge: RoadEdge) {
  const path = edge.path;
  if (!path) return gap(a, b);
  const old = lengths.get(path);
  if (old !== undefined) return old;
  let total = 0;
  for (let i = 1; i < path.length; i++) total += gap(path[i - 1], path[i]);
  lengths.set(path, total);
  return total;
}

/** The pavement and wheel tracks share a normal at each slice. Blending
 * neighbouring tangents avoids a steering jump at the end of every chord. */
export function roadPose(a: Point2, b: Point2, edge: RoadEdge, t: number, side = 0) {
  let x = a.x + (b.x - a.x) * t,
    z = a.z + (b.z - a.z) * t,
    dx = b.x - a.x,
    dz = b.z - a.z;
  const path = edge.path;
  if (path) {
    const last = path.length - 1,
      u = Math.min(1, Math.max(0, t)) * last;
    const i = Math.min(Math.floor(u), last - 1),
      r = u - i;
    const prev = path[Math.max(0, i - 1)],
      p = path[i],
      q = path[i + 1],
      next = path[Math.min(last, i + 2)];
    x = p.x + (q.x - p.x) * r;
    z = p.z + (q.z - p.z) * r;
    dx = (q.x - prev.x) * (1 - r) + (next.x - p.x) * r;
    dz = (q.z - prev.z) * (1 - r) + (next.z - p.z) * r;
  }
  const scale = 1 / Math.hypot(dx, dz);
  dx *= scale;
  dz *= scale;
  return { x: x + side * dz, y: roadHeight(edge, t), z: z - side * dx, dx, dz };
}

export function roadProjection(a: Point2, b: Point2, edge: RoadEdge, p: Point2) {
  const length = roadLength(a, b, edge),
    path = edge.path;
  if (!path) {
    const dx = (b.x - a.x) / length,
      dz = (b.z - a.z) / length;
    return { d: (p.x - a.x) * dx + (p.z - a.z) * dz, side: (p.x - a.x) * dz - (p.z - a.z) * dx };
  }
  let best = Infinity,
    at = 0;
  for (let i = 1; i < path.length; i++) {
    const v = path[i - 1],
      w = path[i],
      dx = w.x - v.x,
      dz = w.z - v.z;
    const t = Math.max(0, Math.min(1, ((p.x - v.x) * dx + (p.z - v.z) * dz) / (dx * dx + dz * dz)));
    const error = (p.x - v.x - dx * t) ** 2 + (p.z - v.z - dz * t) ** 2;
    if (error < best) {
      best = error;
      at = (i - 1 + t) / (path.length - 1);
    }
  }
  const pos = roadPose(a, b, edge, at);
  const deltaX = p.x - pos.x,
    deltaZ = p.z - pos.z;
  return {
    d: length * at + pos.dx * deltaX + pos.dz * deltaZ,
    side: deltaX * pos.dz - deltaZ * pos.dx,
  };
}

export function roadDegree(network: RoadNetwork, id: string) {
  return network.edges.reduce((n, e) => n + Number(e.from === id || e.to === id), 0);
}

export function junctionRadius(degree: number) {
  return degree >= 3 ? ROUND_RADIUS : degree === 2 ? BEND_RADIUS : 0;
}

export const MIN_APPROACH_DEGREES = 40;
export type RoadJunction = {
  site: RoadNode;
  angles: number[];
  gap: number;
  radius: number;
  lane: number;
  island: number;
};
const junctions = new WeakMap<RoadNetwork, Map<string, RoadJunction>>();
const degree = Math.PI / 180;
const tau = 2 * Math.PI;

/** Derive kerbs, the single circulating lane and its island from the same
 * immutable network snapshot. The first waypoint sets the approach heading
 * even before a curved section has been refitted to its new level apron. */
export function roadJunctions(net: RoadNetwork) {
  const known = junctions.get(net);
  if (known) return known;
  const result = new Map<string, RoadJunction>();
  for (const site of net.nodes)
    result.set(site.id, { site, angles: [], gap: tau, radius: 0, lane: 0, island: 0 });
  function arm({ site, angles }: RoadJunction, target: Point2) {
    angles.push((Math.atan2(target.x - site.x, target.z - site.z) + tau) % tau);
  }
  for (const e of net.edges) {
    const a = result.get(e.from),
      b = result.get(e.to);
    if (!a || !b) continue;
    arm(a, e.waypoints?.[0] ?? e.path?.[1] ?? b.site);
    arm(b, e.waypoints?.at(-1) ?? e.path?.at(-2) ?? a.site);
  }
  for (const j of result.values()) {
    const { angles } = j;
    if (angles.length < 2) continue;
    angles.sort((a, b) => a - b);
    angles.forEach((a, i) => {
      j.gap = Math.min(j.gap, (angles[i + 1] ?? angles[0] + tau) - a);
    });
    const half = Math.max(j.gap, MIN_APPROACH_DEGREES * degree) / 2;
    // Maintain the bend's turning radius when the first two arms are
    // acute. On circles, leave at least four degrees of kerb between the
    // full-width road mouths, rounding outwards to half-metre increments.
    const required =
      angles.length === 2 ? BEND_RADIUS / Math.tan(half) : ROAD_HALF / Math.sin(half - 2 * degree);
    j.radius = Math.max(junctionRadius(angles.length), Math.ceil(required * 2 - 1e-6) / 2);
    if (angles.length >= 3) {
      const growth = j.radius - ROUND_RADIUS;
      j.lane = CIRCLE_LANE + growth;
      j.island = ISLAND_RADIUS + growth;
    }
  }
  junctions.set(net, result);
  return result;
}

export function nearestOnRoad(p: Point2, a: Point2, b: Point2) {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const t = Math.max(
    0,
    Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (dx * dx + dz * dz || 1))
  );
  const x = a.x + dx * t,
    z = a.z + dz * t;
  return { x, z, t, distance: Math.hypot(x - p.x, z - p.z) };
}

export function validRoads(net: RoadNetwork) {
  if (!net || !Array.isArray(net.nodes) || !Array.isArray(net.edges)) return false;
  const nodes = new Map<string, RoadNode>();
  const keys = new Set<string>();
  const used = new Set<string>();
  const id = (s: string) => typeof s === 'string' && !!s && s.length <= 128;
  for (const n of net.nodes) {
    if (!finitePoint(n) || !Number.isFinite(n.y) || !id(n.id) || nodes.has(n.id)) return false;
    nodes.set(n.id, n);
  }
  for (const e of net.edges) {
    if (
      !e ||
      !id(e.id) ||
      !Number.isFinite(e.lift) ||
      e.lift < 0 ||
      e.lift > 10 ||
      !Array.isArray(e.heights) ||
      e.heights.length < 2 ||
      e.heights.length > 512 ||
      !Array.isArray(e.piers) ||
      e.piers.length > 64
    )
      return false;
    const a = nodes.get(e.from),
      b = nodes.get(e.to);
    if (!a || !b || a === b) return false;
    if (e.path !== undefined) {
      if (
        !Array.isArray(e.path) ||
        e.path.length !== e.heights.length ||
        !e.path.every(finitePoint) ||
        gap(e.path[0], a) > 1e-4 ||
        gap(e.path[e.path.length - 1], b) > 1e-4
      )
        return false;
      const path = e.path;
      if (path.some((p, i) => i > 0 && (gap(path[i - 1], p) < 0.05 || gap(path[i - 1], p) > 1.01)))
        return false;
    }
    if (
      e.waypoints !== undefined &&
      (!Array.isArray(e.waypoints) ||
        e.waypoints.length > 10 ||
        !e.path ||
        e.waypoints.some(
          (w) =>
            !finitePoint(w) ||
            typeof w.curved !== 'boolean' ||
            !Number.isFinite(w.rise) ||
            w.rise < 0 ||
            w.rise > 10
        ))
    )
      return false;
    const length = roadLength(a, b, e);
    if (
      length < 9.999 ||
      length > MAX_ROAD_LENGTH + 0.001 ||
      e.heights[0] !== a.y ||
      e.heights[e.heights.length - 1] !== b.y
    )
      return false;
    const key = JSON.stringify([e.from, e.to].sort());
    if (keys.has(key) || keys.has('id:' + e.id)) return false;
    keys.add(key);
    keys.add('id:' + e.id);
    used.add(e.from);
    used.add(e.to);
    const step = length / (e.heights.length - 1);
    for (let i = 0; i < e.heights.length; i++) {
      const y = e.heights[i];
      if (
        !Number.isFinite(y) ||
        (i && Math.abs(y - e.heights[i - 1]) > MAX_ROAD_GRADE * step + 1e-5)
      )
        return false;
    }
    for (const p of e.piers) {
      if (
        !p ||
        ![p.d, p.ground, p.side].every(Number.isFinite) ||
        p.d < 0 ||
        p.d > length ||
        Math.abs(p.side) > 3 ||
        (p.compact !== undefined && typeof p.compact !== 'boolean')
      )
        return false;
    }
  }
  return nodes.size === used.size;
}
