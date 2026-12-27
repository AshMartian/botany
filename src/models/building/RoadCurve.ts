import type { Point2 } from '../machines/Spatial';
import type { RoadWaypoint } from './RoadNetwork';

const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);
const move = (p: Point2, d: Point2, t: number) => ({ x: p.x + d.x * t, z: p.z + d.z * t });
const delta = (p: Point2, q: Point2) => ({ x: q.x - p.x, z: q.z - p.z });
function unit(v: Point2) {
  const m = Math.hypot(v.x, v.z);
  if (m < 1e-5) throw Error('Move the waypoint away from the previous point.');
  return { x: v.x / m, z: v.z / m };
}

/** Uniform arc-length samples let the deck, shoulders and steering use a
 * single station coordinate. Drop zero-length chords at tangent joins. */
export function resampleRoad(points: Point2[]) {
  const stations = [0];
  for (let i = 1; i < points.length; i++)
    stations.push(stations[i - 1] + distance(points[i - 1], points[i]));
  const total = stations[stations.length - 1];
  const n = 2 * Math.ceil(total / 1.3);
  if (!Number.isFinite(total) || n > 512 || n < 2)
    throw Error('Shorten the road or move the waypoints apart.');
  let j = 1;
  const path = [{ x: points[0].x, z: points[0].z }];
  for (let i = 1; i < n; i++) {
    const d = (total * i) / n;
    while (stations[j] < d) j++;
    const t = (d - stations[j - 1]) / (stations[j] - stations[j - 1]);
    path.push(move(points[j - 1], delta(points[j - 1], points[j]), t));
  }
  const last = points[points.length - 1];
  path.push({ x: last.x, z: last.z });
  return path;
}

const MIN_RADIUS = 8;
/** Curved controls share an interpolating tangent across both adjacent
 * legs. A straight control preserves the straight runs with just enough
 * corner radius for the wheelbase. Collinear controls only affect height. */
export function roadCurve(a: Point2, b: Point2, waypoints: RoadWaypoint[], entry = 0, exit = 0) {
  const points = [a, ...waypoints, b];
  const arms = points.slice(1).map((p, i) => {
    if (distance(p, points[i]) < 5) throw Error('Keep waypoints at least 5 m apart.');
    return unit(delta(points[i], p));
  });
  const path: Point2[] = [a];
  let start = move(a, arms[0], entry);
  let direction = arms[0];
  path.push(start);
  for (let i = 1; i < points.length; i++) {
    const p = points[i],
      incoming = arms[i - 1],
      outgoing = arms[i] ?? incoming;
    const cos = Math.max(-1, Math.min(1, incoming.x * outgoing.x + incoming.z * outgoing.z));
    const angle = Math.acos(cos);
    if (angle > Math.PI * 0.64)
      throw Error('Turn too sharp. Spread the waypoints around the bend.');
    const straight = i <= waypoints.length && !waypoints[i - 1].curved && angle > 1e-5;
    const tangent = unit({ x: incoming.x + outgoing.x, z: incoming.z + outgoing.z });
    const trim = straight
      ? (MIN_RADIUS + 0.3) * Math.tan(angle / 2)
      : i === points.length - 1
        ? exit
        : 0;
    const end = move(p, incoming, -trim);
    const endDirection = straight ? incoming : tangent;
    const length = distance(start, end),
      forward = delta(start, end);
    if (forward.x * incoming.x + forward.z * incoming.z < 0.5)
      throw Error('Move the waypoint farther from the junction or lengthen the turn.');
    // Cubic Hermite interpolation. Both spans meet with the same heading.
    const count = Math.ceil(length / 0.25);
    for (let k = 1; k <= count; k++) {
      const t = k / count;
      const q = move(start, forward, t * t * (3 - 2 * t));
      path.push(
        move(move(q, direction, length * t * (1 - t) ** 2), endDirection, -length * t * t * (1 - t))
      );
    }
    if (straight) {
      const sign = Math.sign(incoming.x * outgoing.z - incoming.z * outgoing.x);
      const normal = { x: -incoming.z * sign, z: incoming.x * sign };
      const centre = move(end, normal, MIN_RADIUS + 0.3);
      const steps = Math.ceil(angle * 40);
      for (let k = 1; k <= steps; k++) {
        const u = (k / steps) * angle;
        path.push(
          move(
            move(centre, normal, -(MIN_RADIUS + 0.3) * Math.cos(u)),
            incoming,
            (MIN_RADIUS + 0.3) * Math.sin(u)
          )
        );
      }
      start = move(p, outgoing, trim);
      direction = outgoing;
    } else {
      start = end;
      direction = endDirection;
    }
  }
  path.push(b);
  const result = resampleRoad(path);
  for (let i = 1; i < result.length - 1; i++) {
    const p = result[i - 1],
      q = result[i],
      r = result[i + 1],
      u = delta(p, q),
      v = delta(q, r);
    const twiceArea = Math.abs(u.x * v.z - u.z * v.x);
    if (distance(p, q) * distance(q, r) * distance(p, r) < 2 * MIN_RADIUS * twiceArea)
      throw Error('Curve too tight. Widen the bend or choose Straight for this waypoint.');
    // Non-adjacent portions must have enough room for two shoulders.
    for (let j = i + Math.ceil(15 / distance(p, q)); j < result.length; j++) {
      if (distance(q, result[j]) < 9.1)
        throw Error('The road folds back over itself. Separate the waypoints.');
    }
  }
  return result;
}
