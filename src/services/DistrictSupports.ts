import { graftReach } from '@/models/biology/Grafts';
import { DOME } from '@/models/biology/Biosphere';
import {
  FACTORY,
  ROAD_RADIUS,
  ROAD_SIDE,
  point,
  roadPoint,
  type Link,
  type Pier,
} from './DistrictProfile';
import type { Obstacle } from './DistrictObstacles';

type Ground = (x: number, z: number) => number | undefined;
type Layout = { piers: Pier[]; roadPiers: Pier[] };
const BAY = 6.6,
  MAX_OPENING = 16;

// Test against oriented solids, not just the footprint on the map. A column
// under a flyover can stop below it, but must never enter a lower traffic lane.
function touches(p: { x: number; z: number }, radius: number, o: Obstacle) {
  const dx = p.x - o.x,
    dz = p.z - o.z;
  const c = Math.cos(o.yaw),
    s = Math.sin(o.yaw);
  const u = Math.max(0, Math.abs(dx * c - dz * s) - o.halfX);
  const v = Math.max(0, Math.abs(dx * s + dz * c) - o.halfZ);
  return u * u + v * v < radius * radius;
}

// A single bounding box for an uphill approach would reserve its entire
// altitude range, even where the road already clears a lower bridge.
export function envelopes(line: Link, road: boolean): Obstacle[] {
  const start = road ? (line.roadStart ?? 0) : 0;
  const end = road ? (line.roadEnd ?? line.length) : line.length;
  const ys = road ? line.road : (line.deck ?? [line.start.y, point(line, line.length).y]);
  const step = (end - start) / (ys.length - 1);
  const boxes: Obstacle[] = [];
  let first = 0,
    bottom = ys[0],
    top = ys[0];
  for (let i = 1; i < ys.length; i++) {
    bottom = Math.min(bottom, ys[i]);
    top = Math.max(top, ys[i]);
    if (i < ys.length - 1 && top - bottom < 0.45) continue;
    const p = point(line, start + ((first + i) * step) / 2, road ? ROAD_SIDE : 0);
    boxes.push({
      id: '',
      x: p.x,
      z: p.z,
      yaw: line.yaw,
      halfX: road ? ROAD_RADIUS : 1.86,
      halfZ: ((i - first) * step) / 2,
      bottom: bottom - (road ? 0.72 : 0.56),
      top: top + (road ? 2.42 : 3.2),
    });
    first = i;
    bottom = top = ys[i];
  }
  return boxes;
}

function row(line: Link, road: boolean, ground: Ground, barriers: Obstacle[]): Pier[] | undefined {
  const sample = road ? roadPoint : point;
  const start = road ? (line.roadStart ?? 0) : 0;
  const end = road ? (line.roadEnd ?? line.length) : line.length;
  const freight = !road && (line.a.blueprintId === FACTORY || line.b.blueprintId === FACTORY);
  // The belt runs down the centre between factory doors. Reserve its
  // shoulder even before an order has commissioned that conveyor.
  // Keep the entire central passage open for a maturing fungal graft.
  const graft =
    line.a.blueprintId === DOME &&
    line.b.blueprintId === DOME &&
    Math.hypot(line.a.position.x - line.b.position.x, line.a.position.z - line.b.position.z) <=
      graftReach;
  const sides = road
    ? [0, 1.05, -1.05, 2.15]
    : graft
      ? [-2.93]
      : freight
        ? [1.12, -1.12, -2.2, -2.95]
        : [0, -1, 1, -2.2, -2.95];
  return surveyPiers(
    start,
    end,
    (d, side) => sample(line, d, side),
    ground,
    barriers,
    sides,
    road ? 0.72 : 0.35,
    freight ? 0.64 : 0.83
  );
}

/** Shared longitudinal and offset footing search for a walkway or a drivable deck. */
export function surveyPiers(
  start: number,
  end: number,
  sample: (d: number, side?: number) => { x: number; y: number; z: number },
  ground: Ground,
  barriers: Obstacle[],
  sides: number[],
  clearance: number,
  radius: number
) {
  const count = Math.max(1, Math.round((end - start) / BAY));
  const spacing = (end - start) / count;
  const piers: Pier[] = [];
  let last = start;
  function search(d: number, side: number) {
    if (d < start + 1.65 || d > end - 1.65 || d - last < 1.65 || d - last > MAX_OPENING) return;
    const p = sample(d, side);
    const y = ground(p.x, p.z);
    if (y === undefined || !Number.isFinite(y) || p.y - y < clearance) return;
    if (barriers.some((o) => o.top > y - 0.3 && o.bottom < p.y && touches(p, radius, o))) return;
    // Check the full cantilever and its diagonal, not just the footing.
    if (side) {
      if (p.y - y < 2.25) return;
      for (let i = 0; i < Math.abs(side); i += 0.35) {
        const q = sample(d, Math.sign(side) * i);
        if (barriers.some((o) => o.top > p.y - 1.98 && o.bottom < p.y && touches(q, 0.43, o)))
          return;
      }
    }
    // Use a shallow cap over the swept diagonal-brace envelope. Keep the
    // straight post even when the longer braces would foul a passing car.
    const compact = barriers.some(
      (o) => o.top > p.y - 2.1 && o.bottom < p.y && touches(p, 1.85 + Math.abs(side), o)
    );
    return { d, side, ground: y, compact };
  }
  // Prefer shifting along the girder. Use an offset column with a crosshead
  // when an occupied strip follows the route for several bays.
  for (let i = 0; i < count; i++) {
    const target = start + (i + 0.5) * spacing;
    const p = sample(target);
    const y = ground(p.x, p.z);
    if (y !== undefined && p.y - y <= clearance && target - last <= MAX_OPENING) {
      last = target;
      continue;
    }
    let choice: Pier | undefined;
    for (const side of sides) {
      for (let j = 0; j <= Math.ceil(spacing / 0.5); j++) {
        const shift = Math.ceil(j / 2) * 0.5 * (j % 2 ? 1 : -1);
        choice = search(target + shift, side);
        if (choice) break;
      }
      if (choice) break;
    }
    if (choice) {
      piers.push(choice);
      last = choice.d;
    }
  }
  // A wide blocker can hide two nominal bays. Search the entire gap
  // before rejecting the span. Place each bearing at the farthest safe
  // station reachable from the last one, leaving room for both footings.
  if (end - last > MAX_OPENING) {
    piers.length = 0;
    last = start;
    while (end - last > MAX_OPENING) {
      let bearing = false;
      for (let d = last + MAX_OPENING; d >= last + 1.65; d -= 0.25) {
        const p = sample(d);
        const y = ground(p.x, p.z);
        if (y !== undefined && p.y - y <= clearance) {
          last = d;
          bearing = true;
          break;
        }
        for (const side of sides) {
          const pier = search(d, side);
          if (!pier) continue;
          piers.push(pier);
          last = d;
          bearing = true;
          break;
        }
        if (bearing) break;
      }
      if (!bearing) return;
    }
  }
  return piers;
}

// Refit nearby existing spans, too. A road added after a bridge must move
// that bridge's columns. Commit the new layouts only if every span fits.
export function fitSupports(line: Link, assigned: Link[], ground: Ground, barriers: Obstacle[]) {
  const all = [...assigned.filter((l) => l.levelA !== -1), line];
  const lanes = all.flatMap((owner) =>
    [...envelopes(owner, false), ...(owner.road.length ? envelopes(owner, true) : [])].map(
      (box) => ({ owner, box })
    )
  );
  const revised = new Map<Link, Layout>();
  const occupied: Obstacle[] = [];
  const focus = lanes.filter((l) => l.owner === line);
  for (const span of all) {
    const middle = point(span, span.length / 2);
    const range = span.length / 2 + 7;
    if (span !== line && !focus.some(({ box }) => touches(middle, range, box))) continue;
    const nearby = barriers.filter((o) => touches(middle, range, o));
    for (const { owner, box } of lanes) {
      if (owner !== span && touches(middle, range, box)) nearby.push(box);
    }
    nearby.push(...occupied);
    const piers = row(span, false, ground, nearby);
    if (!piers) return false;
    const roadPiers = span.road.length ? row(span, true, ground, nearby) : [];
    if (!roadPiers) return false;
    revised.set(span, { piers, roadPiers });
    for (const pier of [...piers, ...roadPiers]) {
      const p = (piers.includes(pier) ? point : roadPoint)(span, pier.d, pier.side);
      occupied.push({
        id: '',
        x: p.x,
        z: p.z,
        halfX: 0.8,
        halfZ: 0.8,
        yaw: span.yaw,
        bottom: pier.ground,
        top: p.y,
      });
    }
  }
  for (const [span, layout] of revised) Object.assign(span, layout);
  return true;
}
