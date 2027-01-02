import { roadCurve } from './RoadCurve';
import type { Point2 } from '../machines/Spatial';
import {
  junctionRadius,
  roadJunctions,
  MIN_APPROACH_DEGREES,
  roadLength,
  roadHeight,
  roadProjection,
  roadDegree,
  type RoadWaypoint,
  MAX_ROAD_LENGTH,
  nearestOnRoad,
  type RoadEdge,
  type RoadNetwork,
  type RoadNode,
} from './RoadNetwork';

export type RoadDraft = {
  waypoints?: RoadWaypoint[];
  editId?: string;
  a: Point2;
  b: Point2;
  lift: number;
  id: string;
};
const distance = (p: Point2, q: Point2) => Math.hypot(p.x - q.x, p.z - q.z);
const subtract = (a: Point2, b: Point2) => ({ x: a.x - b.x, z: a.z - b.z });
const cross = (a: Point2, b: Point2) => a.x * b.z - a.z * b.x;
const planar = (p: Point2) => ({ x: p.x, z: p.z });
const interpolate = (a: Point2, b: Point2, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  z: a.z + (b.z - a.z) * t,
});
export function edgeEnds(net: RoadNetwork, e: RoadEdge): [RoadNode, RoadNode] {
  const a = net.nodes.find((n) => n.id === e.from),
    b = net.nodes.find((n) => n.id === e.to);
  if (!a || !b) throw Error('Missing road junction.');
  return [a, b];
}
export function closestRoad(net: RoadNetwork, p: Point2 & { y?: number }, limit = 5) {
  let best: { edge: RoadEdge; point: Point2; distance: number } | undefined;
  for (const edge of net.edges) {
    const path = edge.path ?? edgeEnds(net, edge);
    for (let i = 1; i < path.length; i++) {
      const q = nearestOnRoad(p, path[i - 1], path[i]);
      if (
        p.y !== undefined &&
        Math.abs(roadHeight(edge, (i - 1 + q.t) / (path.length - 1)) - p.y) > 1.8
      )
        continue;
      if (q.distance <= limit && (!best || q.distance < best.distance))
        best = { edge, point: planar(q), distance: q.distance };
    }
  }
  return best;
}
/** Always snap to a junction before testing the street below the cursor. */
export function snapRoad(
  net: RoadNetwork,
  p: Point2,
  anchor?: Point2,
  grid?: (p: Point2) => Point2
): Point2 {
  // The apron belongs to the junction. Clicking its kerb should add
  // another arm, not try to split a road underneath the circle.
  const junctions = roadJunctions(net);
  const within = (n: RoadNode, q: Point2) =>
    distance(n, q) < Math.max(5.5, (junctions.get(n.id)?.radius ?? 0) + 0.5);
  const close = net.nodes
    .filter((n) => within(n, p))
    .sort((u, v) => distance(u, p) - distance(v, p))[0];
  if (close) return planar(close);
  const q = { x: Math.round(p.x * 2) / 2, z: Math.round(p.z * 2) / 2 };
  if (anchor) {
    if (Math.abs(anchor.x - q.x) < 1.3) q.x = anchor.x;
    if (Math.abs(anchor.z - q.z) < 1.3) q.z = anchor.z;
  }
  const match = closestRoad(net, q, 4.5);
  if (!match || match.edge.lift || match.edge.waypoints?.some((w) => w.rise > 0)) {
    const free = grid?.(p) ?? q;
    if (anchor) {
      if (Math.abs(anchor.x - free.x) < 1.3) free.x = anchor.x;
      if (Math.abs(anchor.z - free.z) < 1.3) free.z = anchor.z;
    }
    return free;
  }
  const [a, b] = edgeEnds(net, match.edge);
  return planar([a, b].find((n) => within(n, match.point)) ?? match.point);
}
function finishJunctions(net: RoadNetwork, old: RoadNetwork) {
  // A junction upgrade needs a straight approach even on an existing
  // curved stretch. Keep its old samples immutable until the quote is paid.
  const next = roadJunctions(net),
    previous = roadJunctions(old);
  const radius = (n: RoadNode) => next.get(n.id)?.radius ?? 0;
  for (const e of net.edges) {
    if (!e.waypoints?.length) continue;
    const [a, b] = edgeEnds(net, e);
    if (
      !e.path ||
      !e.heights.length ||
      [a, b].some((n) => radius(n) !== (previous.get(n.id)?.radius ?? 0))
    ) {
      e.path = roadCurve(a, b, e.waypoints, radius(a), radius(b));
    }
  }
  validateJunctions(net);
}
export function validateJunctions(net: RoadNetwork) {
  const radii = roadJunctions(net);
  for (const { angles, gap } of radii.values()) {
    if (angles.length > 6) throw Error('Use up to six roads at one roundabout.');
    if ((gap * 180) / Math.PI < MIN_APPROACH_DEGREES - 1e-5)
      throw Error('Leave at least ' + MIN_APPROACH_DEGREES + '° between roads. Try a wider turn.');
  }
  for (const e of net.edges) {
    const length = roadLength(...edgeEnds(net, e), e);
    const min = Math.max(10, (radii.get(e.from)?.radius ?? 0) + (radii.get(e.to)?.radius ?? 0) + 1);
    if (length < min - 1e-6) throw Error('Leave ' + min + ' m between junctions for the turns.');
    if (length > MAX_ROAD_LENGTH + 1e-6)
      throw Error('Keep each stretch within ' + MAX_ROAD_LENGTH + ' m.');
  }
}
/** Sweep sampled centre lines in both directions. At-grade contacts become
 * shared nodes. Independent bridge decks are checked for vertical clearance
 * against the full width of the lower approach by the survey. */
export function addRoad(old: RoadNetwork, draft: RoadDraft) {
  const { a, b, id, lift, editId } = draft;
  const length = distance(a, b);
  if (!Number.isFinite(length) || length < 10 - 1e-6)
    throw Error('Move the end at least 10 m from the start.');
  if (length > MAX_ROAD_LENGTH + 1e-6)
    throw Error('Keep each stretch within ' + MAX_ROAD_LENGTH + ' m.');
  if (!Number.isFinite(lift) || lift < 0 || lift > 10) throw Error('Choose a rise from 0 to 10 m.');
  const nodes = old.nodes.map((n) => ({ ...n })),
    edges: RoadEdge[] = [];
  const net = { nodes, edges };
  let serial = 0;
  const node = (p: Point2) => {
    let n = nodes.find((v) => distance(p, v) < 0.01);
    if (!n) {
      n = { id: id + 'n' + serial++, x: p.x, z: p.z, y: 0 };
      nodes.push(n);
    }
    return n;
  };
  const start = node(a),
    end = node(b);
  const replaced = editId ? old.edges.find((e) => e.id === editId) : undefined;
  if (editId && (!replaced || replaced.from !== start.id || replaced.to !== end.id))
    throw Error('The original road has changed. Select the section again.');
  const waypoints =
    draft.waypoints?.map(({ x, z, rise, curved }) => ({ x, z, rise, curved })) ?? [];
  if (
    waypoints.length > 10 ||
    waypoints.some((w) => ![w.x, w.z, w.rise].every(Number.isFinite) || w.rise < 0 || w.rise > 10)
  )
    throw Error('Use up to 10 waypoints, each raised by 0 to 10 m.');
  const apron = (n: RoadNode) => junctionRadius(roadDegree(old, n.id) + (replaced ? 0 : 1));
  const incoming: RoadEdge = {
    from: start.id,
    to: end.id,
    id: id + 'e',
    lift,
    piers: [],
    heights: [],
  };
  if (waypoints.length) {
    incoming.waypoints = waypoints;
    incoming.path = roadCurve(a, b, waypoints, apron(start), apron(end));
  }
  const pathOf = (e: RoadEdge) => e.path ?? edgeEnds(net, e);
  const raised = (e: RoadEdge) => e.lift > 0 || e.waypoints?.some((w) => w.rise > 0);
  const cuts = (e: RoadEdge) =>
    new Map<RoadNode, number>([
      [node(pathOf(e)[0]), 0],
      [node(pathOf(e)[pathOf(e).length - 1]), 1],
    ]);
  const way = cuts(incoming);
  function split(e: RoadEdge, hits: Map<RoadNode, number>) {
    if (hits.size === 2) return [{ ...e }];
    if (raised(e)) throw Error('Connect at either end of a raised road.');
    const points = pathOf(e),
      last = points.length - 1;
    const stops = [...hits].sort((l, r) => l[1] - r[1]);
    const pieces: RoadEdge[] = [];
    for (let i = 1; i < stops.length; i++) {
      const [left, t] = stops[i - 1],
        [right, u] = stops[i];
      const sub: RoadEdge = {
        id: id + 'e' + serial++,
        from: left.id,
        to: right.id,
        lift: 0,
        heights: [],
        piers: [],
      };
      if (e.path) {
        const controls =
          e.waypoints?.filter((w) => {
            const d =
              roadProjection(points[0], points[last], e, w).d /
              roadLength(points[0], points[last], e);
            return d > t + 0.001 && d < u - 0.001;
          }) ?? [];
        // The circle replaces controls inside its apron. Refit both sides
        // once all branches have been counted.
        const outside = controls.filter(
          (w) => (t === 0 || distance(w, left) > 10) && (u === 1 || distance(w, right) > 10)
        );
        if (outside.length) sub.waypoints = outside;
      }
      pieces.push(sub);
    }
    return pieces;
  }
  const route = pathOf(incoming);
  for (const e of old.edges) {
    if (e.id === editId) continue;
    const existing = pathOf(e),
      hit = cuts(e);
    // Include T junctions, including a raised approach ending at street level.
    for (const tip of [start, end]) {
      for (let j = 1; j < existing.length; j++) {
        const q = nearestOnRoad(tip, existing[j - 1], existing[j]);
        if (q.distance < 0.01) hit.set(tip, (j - 1 + q.t) / (existing.length - 1));
      }
    }
    for (const tip of edgeEnds(net, e)) {
      for (let i = 1; i < route.length; i++) {
        const q = nearestOnRoad(tip, route[i - 1], route[i]);
        if (q.distance < 0.01) way.set(tip, (i - 1 + q.t) / (route.length - 1));
      }
    }
    if (!raised(incoming) && !raised(e)) {
      for (let i = 1; i < route.length; i++) {
        const p = route[i - 1],
          dir = subtract(route[i], p);
        for (let j = 1; j < existing.length; j++) {
          const q = existing[j - 1],
            span = subtract(existing[j], q),
            denom = cross(dir, span);
          if (Math.abs(denom) < 1e-8) continue;
          const diff = subtract(q, p),
            t = cross(diff, span) / denom,
            u = cross(diff, dir) / denom;
          if (t < -1e-7 || t > 1 + 1e-7 || u < -1e-7 || u > 1 + 1e-7) continue;
          const join = node(interpolate(p, route[i], t));
          hit.set(join, (j - 1 + u) / (existing.length - 1));
          way.set(join, (i - 1 + t) / (route.length - 1));
        }
      }
    }
    edges.push(...split(e, hit));
  }
  const added = split(incoming, way);
  for (const edge of added) {
    if (edges.some((s) => [s.from, s.to].includes(edge.from) && [s.from, s.to].includes(edge.to)))
      throw Error('A road already covers this stretch.');
    edges.push(edge);
  }
  finishJunctions(net, old);
  return { net, added };
}

export function removeRoad(old: RoadNetwork, id: string) {
  const edges = old.edges.filter((e) => e.id !== id).map((e) => ({ ...e }));
  if (edges.length === old.edges.length) throw Error('Select a road to remove.');
  const nodes = old.nodes
    .filter((n) => edges.some((e) => e.from === n.id || e.to === n.id))
    .map((n) => ({ ...n }));
  const net = { nodes, edges };
  finishJunctions(net, old);
  return net;
}
