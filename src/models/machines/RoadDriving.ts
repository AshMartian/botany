import {
  BEND_RADIUS,
  CIRCLE_LANE,
  LANE_OFFSET,
  ISLAND_RADIUS,
  ROAD_HALF,
  ROUND_RADIUS,
  junctionRadius,
  roadHeight,
  roadLength,
  roadPose,
  roadProjection,
  type RoadEdge,
  type RoadNetwork,
  type RoadNode,
} from '../building/RoadNetwork';
import { APRON_LENGTH, terminalRunoff } from '../building/RoadApron';
import type { Point2, WorldPoint } from './Spatial';
import type {
  DockEnvelope,
  GroundEnvironment,
  GroundObstacle,
  GroundRoute,
} from './GroundNavigation';

/** Consecutive lane samples share a continuous steering profile. Access tracks
 * remain ordinary terrain waypoints and are swept by the ground navigator. */
export interface DrivePoint extends WorldPoint {
  lane?: true;
}

interface Arm {
  a: RoadNode;
  b: RoadNode;
  edge: RoadEdge;
  forward: boolean;
  length: number;
  bounds: { xmin: number; xmax: number; zmin: number; zmax: number };
  start: number;
  end: number;
}
interface Junction {
  node: RoadNode;
  arms: Arm[];
}
interface Graph {
  junctions: Map<string, Junction>;
  lanes: Arm[];
  circles: RoadNode[];
  obstacles: GroundObstacle[];
}
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));

// Network records are replaced atomically on build, removal, and production
// commits. The render loop samples each axle many times on the same snapshot.
const graphs = new WeakMap<RoadNetwork, Graph>();
function graph(network: RoadNetwork): Graph {
  const known = graphs.get(network);
  if (known) return known;
  const junctions = new Map<string, Junction>();
  const lanes: Arm[] = [];
  for (const node of network.nodes) junctions.set(node.id, { node, arms: [] });
  for (const edge of network.edges) {
    const from = junctions.get(edge.from),
      to = junctions.get(edge.to);
    if (!from || !to) continue;
    const shape = edge.path ?? [from.node, to.node];
    const length = roadLength(from.node, to.node, edge);
    const xs = shape.map((p) => p.x),
      zs = shape.map((p) => p.z);
    const bounds = {
      xmin: Math.min(...xs) - ROAD_HALF - 0.01,
      xmax: Math.max(...xs) + ROAD_HALF + 0.01,
      zmin: Math.min(...zs) - ROAD_HALF - 0.01,
      zmax: Math.max(...zs) + ROAD_HALF + 0.01,
    };
    for (const [origin, destination] of [
      [from, to],
      [to, from],
    ]) {
      const a = origin.node,
        b = destination.node;
      const arm: Arm = {
        a,
        b,
        edge,
        forward: origin === from,
        length,
        bounds,
        start: 0,
        end: length,
      };
      origin.arms.push(arm);
      lanes.push(arm);
    }
  }
  for (const arm of lanes) {
    const start = junctionRadius(junctions.get(arm.a.id)?.arms.length ?? 0);
    const end = junctionRadius(junctions.get(arm.b.id)?.arms.length ?? 0);
    const extra = Math.min(1.75, (arm.length - start - end - 0.4) / 2);
    arm.start = start + (start === ROUND_RADIUS ? extra : 0);
    arm.end = arm.length - end - (end === ROUND_RADIUS ? extra : 0);
  }
  const circles = [...junctions.values()].filter((j) => j.arms.length >= 3).map((j) => j.node);
  const obstacles: GroundObstacle[] = circles.map((n) => ({
    id: 'island:' + n.id,
    x: n.x,
    z: n.z,
    radius: ISLAND_RADIUS,
  }));
  for (const arm of lanes)
    if (arm.forward)
      for (const pier of arm.edge.piers) {
        const { x, z } = roadPose(arm.a, arm.b, arm.edge, pier.d / arm.length, pier.side);
        obstacles.push({
          x,
          z,
          radius: 0.95,
          id: 'pier:' + arm.edge.id + ':' + pier.d,
        });
      }
  const result = { junctions, lanes, circles, obstacles };
  graphs.set(network, result);
  return result;
}
/** Keep off-road paths clear of roundabout islands and bridge columns. */
export function roadObstacles(network: RoadNetwork): readonly GroundObstacle[] {
  return graph(network).obstacles;
}

// Survey samples run from edge.from to edge.to. A reverse trip flips
// distance, tangent and lateral offset together, including on S curves.
function pose(arm: Arm, d: number, side: number) {
  if (arm.forward) return roadPose(arm.a, arm.b, arm.edge, d / arm.length, side);
  const p = roadPose(arm.b, arm.a, arm.edge, 1 - d / arm.length, -side);
  return { ...p, dx: -p.dx, dz: -p.dz };
}
function lane(arm: Arm, d: number): DrivePoint {
  const { x, y, z } = pose(arm, d, LANE_OFFSET);
  return { x, y, z, lane: true };
}
function nearby(arm: Arm, p: Point2, extra = 0) {
  const { xmin, xmax, zmin, zmax } = arm.bounds;
  return p.x >= xmin - extra && p.x <= xmax + extra && p.z >= zmin - extra && p.z <= zmax + extra;
}

function lip(
  arm: Arm,
  start: boolean,
  side: number,
  sample: GroundEnvironment['sample'],
  checkGrade = true
) {
  const { dx, dz } = pose(arm, start ? 0 : arm.length, 0);
  return terminalRunoff(
    start ? arm.a : arm.b,
    start ? { dx: -dx, dz: -dz } : { dx, dz },
    start ? -side : side,
    (x, z) => sample({ x, z }) ?? undefined,
    checkGrade
  );
}

/** Select the carriageway near the vehicle's actual elevation. A truck below a
 * flyover must never snap to the deck overhead, even at a crossing of two roads. */
export function roadSurface(
  network: RoadNetwork | undefined,
  p: Point2,
  nearY: number,
  sample?: GroundEnvironment['sample']
) {
  if (!network?.edges.length) return;
  const { junctions, lanes } = graph(network);
  let best = 0.68,
    result: number | undefined;
  for (const { node, arms } of junctions.values()) {
    if (arms.length < 2 || Math.abs(node.y - nearY) > best) continue;
    const radius = distance(p, node);
    if (radius > junctionRadius(arms.length) || (arms.length >= 3 && radius < ISLAND_RADIUS))
      continue;
    result = node.y;
    best = Math.abs(node.y - nearY);
  }
  for (const arm of lanes) {
    if (!arm.forward || !nearby(arm, p, sample ? APRON_LENGTH : 0)) continue;
    const { d, side } = roadProjection(arm.a, arm.b, arm.edge, p);
    if (Math.abs(side) > ROAD_HALF) continue;
    if (d < -1e-6 || d > arm.length + 1e-6) {
      const start = d < 0,
        beyond = start ? -d : d - arm.length;
      if (!sample || beyond > APRON_LENGTH + 1e-6 || (start ? arm.start > 0 : arm.end < arm.length))
        continue;
      if (Math.abs(side) > ROAD_HALF - (0.4 * beyond) / APRON_LENGTH) continue;
      if (!lip(arm, start, LANE_OFFSET, sample) && !lip(arm, start, -LANE_OFFSET, sample)) continue;
      const edge = lip(arm, start, side, sample, false);
      if (!edge) continue;
      const base = start ? arm.a.y : arm.b.y;
      const y = base + ((edge.y - base) * beyond) / APRON_LENGTH;
      if (Math.abs(y - nearY) > best) continue;
      result = y;
      best = Math.abs(y - nearY);
      continue;
    }
    if (
      (arm.start >= ROUND_RADIUS && distance(p, arm.a) < ISLAND_RADIUS) ||
      (arm.length - arm.end >= ROUND_RADIUS && distance(p, arm.b) < ISLAND_RADIUS)
    )
      continue;
    const y = roadHeight(arm.edge, d / arm.length);
    if (Math.abs(y - nearY) > best) continue;
    result = y;
    best = Math.abs(y - nearY);
  }
  return result;
}

// Cubic connectors have a common tangent with both the straight lane and
// the circulating lane. Use the control polygon length to bound steering error.
function curve(points: DrivePoint[], end: DrivePoint, first: Point2, last: Point2) {
  const start = points[points.length - 1];
  const count = Math.ceil(
    (distance(start, first) + distance(first, last) + distance(last, end)) / 0.43
  );
  for (let i = 1; i < count; i++) {
    const t = i / count,
      u = 1 - t;
    const value = (a: number, b: number, c: number, d: number) =>
      u ** 3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t ** 3 * d;
    points.push({
      x: value(start.x, first.x, last.x, end.x),
      z: value(start.z, first.z, last.z, end.z),
      y: start.y + (end.y - start.y) * t,
      lane: true,
    });
  }
  points.push(end);
}
function offset(p: Point2, dir: Point2, n: number) {
  return { x: p.x + dir.x * n, z: p.z + dir.z * n };
}
function connect(points: DrivePoint[], enter: Arm, leave: Arm) {
  const a = points[points.length - 1],
    b = lane(leave, leave.start);
  const u = pose(enter, enter.end, 0),
    v = pose(leave, leave.start, 0);
  const incoming = { x: u.dx, z: u.dz },
    outgoing = { x: v.dx, z: v.dz };
  if (leave.start === BEND_RADIUS) {
    const turn = Math.acos(clamp(u.dx * v.dx + u.dz * v.dz, -1, 1));
    const handle = distance(a, b) / (3 * Math.cos(turn / 4) ** 2);
    curve(points, b, offset(a, incoming, handle), offset(b, outgoing, -handle));
    return;
  }
  const centre = leave.a;
  const merge = 0.54;
  // Counter-clockwise in the X/Z plane, with traffic keeping right.
  const start = Math.atan2(-u.dz, -u.dx) + merge;
  const end = Math.atan2(v.dz, v.dx) - merge;
  const span = (end - start + Math.PI * 2) % (Math.PI * 2);
  const circle = (angle: number): DrivePoint => ({
    x: centre.x + CIRCLE_LANE * Math.cos(angle),
    z: centre.z + CIRCLE_LANE * Math.sin(angle),
    y: centre.y,
    lane: true,
  });
  const tangent = (angle: number) => ({
    x: -Math.sin(angle),
    z: Math.cos(angle),
  });
  const join = circle(start),
    exit = circle(end);
  curve(
    points,
    join,
    offset(a, incoming, distance(a, join) * 0.46),
    offset(join, tangent(start), -1.55)
  );
  const count = Math.ceil((CIRCLE_LANE * span) / 0.43);
  for (let i = 1; i <= count; i++) points.push(circle(start + (span * i) / count));
  curve(
    points,
    b,
    offset(exit, tangent(end), 1.55),
    offset(b, outgoing, -distance(b, exit) * 0.46)
  );
}

interface Access {
  arm: Arm;
  d: number;
  point: DrivePoint;
  apron?: DrivePoint;
  gap: number;
}
function accesses(
  arms: Arm[],
  p: Point2,
  env: GroundEnvironment,
  entering: boolean,
  onDeckAt?: number
) {
  const options: Access[] = [];
  const alreadyOn = onDeckAt !== undefined;
  for (const arm of arms) {
    if (!nearby(arm, p, 24)) continue;
    const { d: s, side } = arm.forward
      ? roadProjection(arm.a, arm.b, arm.edge, p)
      : roadProjection(arm.b, arm.a, arm.edge, p);
    const at = arm.forward ? s : arm.length - s;
    const tip = entering ? arm.start === 0 : arm.end === arm.length;
    // Termini are always candidates. Driveways along a longer road are
    // possible only where both the shoulder and lane meet the terrain.
    const low = arm.start + (arm.start ? 1.5 : 0),
      high = arm.end - (arm.end < arm.length ? 1.5 : 0);
    const stations = new Set<number>();
    if (tip) stations.add(entering ? 0 : arm.length);
    if (alreadyOn) stations.add(clamp(at, arm.start, arm.end));
    else if (high > low) stations.add(clamp(at, low, high));
    for (const d of stations) {
      const point = lane(arm, d);
      const terminal = !alreadyOn && tip && d === (entering ? 0 : arm.length);
      const end = terminal ? lip(arm, entering, LANE_OFFSET, env.sample) : undefined;
      if (terminal && !end) continue;
      const gap = distance(end ?? point, p);
      if (gap > (alreadyOn ? 2.4 : 24)) continue;
      if (onDeckAt !== undefined && Math.abs(point.y - onDeckAt) > 0.5) continue;
      if (!alreadyOn && !end) {
        const y = env.sample(point);
        if (y === null || Math.abs(y - point.y) > 0.28) continue;
        if (d > 0 && d < arm.length) {
          const shoulder = pose(arm, d, Math.sign(arm.forward ? side : -side) * ROAD_HALF);
          const sideY = env.sample(shoulder);
          if (sideY === null || Math.abs(sideY - point.y) > 0.34) continue;
        }
      }
      options.push({ arm, d, point, gap, apron: end && { ...end, lane: true } });
    }
  }
  return options.sort((a, b) => a.gap - b.gap);
}
interface Itinerary {
  entry: Access;
  exit: Access;
  via: Arm[];
  length: number;
  cost: number;
}
function itineraries(
  entry: Access[],
  exit: Access[],
  junctions: Graph['junctions'],
  limit: number
) {
  const result: Itinerary[] = [];
  for (const start of entry.slice(0, 8)) {
    const pending = [{ via: [start.arm], at: start.d, distance: 0 }];
    const visited = new Set<Arm>();
    while (pending.length) {
      pending.sort((a, b) => b.distance - a.distance);
      const next = pending.pop();
      if (!next) break;
      const { via, at, distance: travelled } = next,
        arm = via[via.length - 1];
      if (visited.has(arm)) continue;
      visited.add(arm);
      for (const end of exit) {
        if (end.arm !== arm || end.d < at) continue;
        const length = travelled + end.d - at;
        if (length < 6 || length > limit) continue;
        result.push({
          entry: start,
          exit: end,
          via,
          length,
          cost: start.gap + end.gap + length * 0.62,
        });
      }
      const node = junctions.get(arm.b.id);
      if (!node || travelled + arm.end - at > limit) continue;
      for (const branch of node.arms) {
        if (branch.edge === arm.edge || visited.has(branch)) continue;
        const turn = [lane(arm, arm.end)];
        connect(turn, arm, branch);
        const curveLength = turn.slice(1).reduce((sum, p, i) => sum + distance(turn[i], p), 0);
        pending.push({
          via: [...via, branch],
          at: branch.start,
          distance: travelled + arm.end - at + curveLength,
        });
      }
    }
  }
  return result.sort((a, b) => a.cost - b.cost);
}

function drivePoints(trip: Itinerary) {
  const points = [trip.entry.point];
  if (trip.entry.apron) points.unshift(trip.entry.apron);
  for (const [i, arm] of trip.via.entries()) {
    if (i) connect(points, trip.via[i - 1], arm);
    const start = i ? arm.start : trip.entry.d;
    const end = i === trip.via.length - 1 ? trip.exit.d : arm.end;
    const n = Math.ceil((end - start) / (arm.edge.path?.length ? 0.65 : 1.8));
    for (let j = 1; j <= n; j++) points.push(lane(arm, start + ((end - start) * j) / n));
  }
  if (trip.exit.apron) points.push(trip.exit.apron);
  return points;
}

/** Prefer useful stretches of pavement. Keep existing obstacle-aware dock
 * selection and the terrain A* for the short access drives at both ends. */
export function roadTrip(
  from: WorldPoint,
  dock: DockEnvelope,
  env: GroundEnvironment,
  approach: (to: WorldPoint) => GroundRoute,
  depart: (from: WorldPoint) => GroundRoute
): GroundRoute | undefined {
  if (!env.roads?.edges.length) return;
  const { lanes, junctions } = graph(env.roads);
  const onDeckAt = roadSurface(env.roads, from, from.y);
  const alreadyOn = onDeckAt !== undefined;
  const direct = distance(from, dock);
  if (!alreadyOn && direct < dock.radius + 7) return;
  const entry = accesses(lanes, from, env, true, onDeckAt);
  if (!entry.length) return;
  const exit = accesses(lanes, dock, env, false);
  const options = itineraries(entry, exit, junctions, Math.max(35, direct * 2.4));
  const attempts = new Map<Access, GroundRoute>();
  for (const trip of options.slice(0, 10)) {
    if (!alreadyOn && trip.cost > direct * 1.2 + 4) break;
    const drive = drivePoints(trip);
    if (
      env.bounds &&
      drive.some((p) => env.bounds && distance(p, env.bounds.center) > env.bounds.radius)
    )
      continue;
    const start =
      attempts.get(trip.entry) ??
      (alreadyOn
        ? { status: 'ready' as const, length: 0, points: [], reason: '' }
        : approach(trip.entry.apron ?? trip.entry.point));
    attempts.set(trip.entry, start);
    if (!alreadyOn && start.status !== 'ready') continue;
    const end = attempts.get(trip.exit) ?? depart(trip.exit.apron ?? trip.exit.point);
    attempts.set(trip.exit, end);
    if (end.status !== 'ready') continue;
    if (!alreadyOn && start.length + end.length + trip.length * 0.62 > direct * 1.5) continue;
    const points: DrivePoint[] = alreadyOn
      ? [{ ...from, lane: true }, ...drive, ...end.points.slice(1)]
      : [...start.points.slice(0, -1), ...drive, ...end.points.slice(1)];
    if (points.length > 512) continue;
    return {
      status: 'ready',
      points,
      reason: '',
      length: points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0),
    };
  }
}

// A vehicle approaching the give-way line must see contenders before they
// actually enter. Break ties by stable id across save/load and update order.
const stopRadius = CIRCLE_LANE + 4.05;
function yielding(env: GroundEnvironment, p: WorldPoint) {
  if (!env.roads) return [];
  return graph(env.roads).circles.filter((c) => {
    const here = distance(c, p);
    if (here < stopRadius - 1e-5 || here > stopRadius + 4 || Math.abs(c.y - p.y) > 1.2)
      return false;
    return env.obstacles.some((o) => {
      if (!o.mobile || Math.abs((o.y ?? c.y) - c.y) > 2.5) return false;
      const there = distance(c, o);
      if (there < stopRadius - 1e-5) return true;
      return (
        o.onLane &&
        (there < here - 1e-5 || (Math.abs(there - here) < 1e-5 && o.id < (env.vehicleId ?? '')))
      );
    });
  });
}

// Exact first contact along the lane. Quantising the stop line to a sample
// interval made vehicles brake erratically during simultaneous arrivals.
function contact(a: Point2, b: Point2, length: number, c: Point2, radius: number) {
  const dx = c.x - a.x,
    dz = c.z - a.z;
  const dot = (dx * (b.x - a.x) + dz * (b.z - a.z)) / length;
  const delta = radius * radius - (dx * dx + dz * dz - dot * dot);
  if (dot <= 0 || delta <= 0) return Infinity;
  return Math.max(0, dot - Math.sqrt(delta) - 0.01);
}

export function roadLoaded(env: GroundEnvironment, p: Point2) {
  return env.loaded ? env.loaded(p) : env.sample(p) !== null;
}

/** Follow a short horizon along the lane. Reserve full stopping distance
 * before an occupied lane, a closed junction, or a stale road segment. */
export function roadAhead(
  env: GroundEnvironment,
  p: WorldPoint,
  path: DrivePoint[],
  waypoint: number,
  radius: number
) {
  const circles = yielding(env, p);
  let clear = 0;
  let prev = p,
    aim = p;
  let issue: 'road' | 'traffic' | 'unloaded' | undefined;
  for (let i = waypoint; path[i]?.lane && clear < 3.75; i++) {
    const target = path[i];
    const length = distance(prev, target);
    if (length < 1e-8) continue;
    if (!roadLoaded(env, target)) {
      issue = 'unloaded';
      break;
    }
    if (
      length > 3.6 ||
      roadSurface(env.roads, target, target.y, env.sample) === undefined ||
      (env.bounds && distance(target, env.bounds.center) > env.bounds.radius)
    ) {
      issue = 'road';
      break;
    }
    let limit = Infinity;
    for (const o of env.obstacles) {
      if (o.y !== undefined && Math.abs(o.y - prev.y) > 2.6) continue;
      limit = Math.min(limit, contact(prev, target, length, o, radius + o.radius));
    }
    for (const c of circles) limit = Math.min(limit, contact(prev, target, length, c, stopRadius));
    const advance = Math.min(length, limit);
    if (clear < 0.41) {
      const t = Math.min(advance, 0.41 - clear) / length;
      aim = {
        x: prev.x + (target.x - prev.x) * t,
        z: prev.z + (target.z - prev.z) * t,
        y: prev.y,
      };
    }
    clear += advance;
    if (limit < length) {
      issue = 'traffic';
      break;
    }
    prev = target;
  }
  return { clear, issue, aim };
}
