import type { Point2, WorldPoint } from './Spatial';
import { mapRoads, type RoadNetwork } from '../building/RoadNetwork';
import { roadObstacles, roadSurface, roadTrip, type DrivePoint } from './RoadDriving';

/** An engine-independent terrain/clearance contract, usable by other ground vehicles. */
export interface GroundObstacle extends Point2 {
  id: string;
  /** Projected building faces, in the same local plane as the walk. */
  box?: { halfX: number; halfZ: number; yaw: number };
  mobile?: boolean;
  onLane?: boolean;
  y?: number;
  radius: number;
}
export interface GroundAgentProfile {
  radius: number;
  clearance: number;
  speed: number;
  maxGrade: number;
}
export interface GroundEnvironment {
  frame?: GroundFrame;
  roads?: RoadNetwork;
  vehicleId?: string;
  loaded?: (point: Point2) => boolean;
  profile?: GroundAgentProfile;
  sample: (point: Point2) => number | null;
  obstacles: readonly GroundObstacle[];
  bounds?: { center: Point2; radius: number };
}
export interface GroundFrame {
  id: string;
  project: (point: Point2) => Point2;
  unproject: (point: Point2) => Point2;
}
export interface DockEnvelope extends Point2 {
  radius: number;
}
export interface GroundRoute {
  status: 'ready' | 'blocked' | 'unloaded';
  points: DrivePoint[];
  reason: string;
  length: number;
}
export const ROVER_DRIVE = {
  radius: 1.8,
  clearance: 0.15,
  speed: 2,
  maxGrade: 0.35,
  sampleStep: 0.5,
  grid: 2,
  maxNodes: 6000,
  range: 80,
  dockSeconds: 2,
  loadSize: 4,
  acceleration: 0.8,
  braking: 1.5,
  maxAngularSpeed: Math.PI / 3,
  angularAcceleration: Math.PI,
  trackHalfWidth: 0.95,
  integrationStep: 0.05,
} as const;
export function localGround(environment: GroundEnvironment): GroundEnvironment {
  const frame = environment.frame;
  if (!frame) return environment;
  return {
    profile: environment.profile,
    roads: environment.roads && mapRoads(environment.roads, frame.project),
    vehicleId: environment.vehicleId,
    loaded: environment.loaded && ((p) => environment.loaded?.(frame.unproject(p)) ?? false),
    obstacles: environment.obstacles.map((obstacle) => ({
      ...obstacle,
      ...frame.project(obstacle),
    })),
    bounds: environment.bounds
      ? { ...environment.bounds, center: frame.project(environment.bounds.center) }
      : undefined,
    sample: (point) => environment.sample(frame.unproject(point)),
  };
}
export function groundDistance(a: Point2, b: Point2, environment: GroundEnvironment): number {
  const p = environment.frame ? environment.frame.project(a) : a,
    q = environment.frame ? environment.frame.project(b) : b;
  return Math.hypot(p.x - q.x, p.z - q.z);
}
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);
function height(point: Point2, environment: GroundEnvironment) {
  if (environment.bounds && distance(point, environment.bounds.center) > environment.bounds.radius)
    return null;
  const y = environment.sample(point);
  return y !== null && Number.isFinite(y) ? y : null;
}
function circleDistance(a: Point2, b: Point2, obstacle: GroundObstacle) {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const t = Math.max(
    0,
    Math.min(1, ((obstacle.x - a.x) * dx + (obstacle.z - a.z) * dz) / (dx * dx + dz * dz || 1))
  );
  return Math.hypot(a.x + dx * t - obstacle.x, a.z + dz * t - obstacle.z);
}
/** Separating axes of a swept segment and a padded building rectangle.
 * A suit already touching the envelope can step out along its nearest face. */
function hitsBuilding(a: Point2, b: Point2, obstacle: GroundObstacle, margin: number) {
  const { halfX, halfZ, yaw } = obstacle.box!;
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  const x = (a.x - obstacle.x) * cos - (a.z - obstacle.z) * sin;
  const z = (a.x - obstacle.x) * sin + (a.z - obstacle.z) * cos;
  const dx = (b.x - a.x) * cos - (b.z - a.z) * sin;
  const dz = (b.x - a.x) * sin + (b.z - a.z) * cos;
  const w = halfX + margin,
    h = halfZ + margin;
  if (
    Math.abs(2 * x + dx) >= 2 * w + Math.abs(dx) ||
    Math.abs(2 * z + dz) >= 2 * h + Math.abs(dz) ||
    Math.abs(x * dz - z * dx) > w * Math.abs(dz) + h * Math.abs(dx)
  )
    return false;
  const insetX = w - Math.abs(x),
    insetZ = h - Math.abs(z);
  if (
    insetX > 0 &&
    insetZ > 0 &&
    ((insetX <= insetZ && x * dx > 0) || (insetZ <= insetX && z * dz > 0))
  )
    return false;
  return true;
}

// Native float terrain around the colony has ~15–30µm height quantization. Keep
// that numerical floor while scaling the old 5mm tolerance with sample distance.
const heightTolerance = (length: number) =>
  Math.max(0.00005, (0.005 * length) / ROVER_DRIVE.sampleStep);

function terrainIntervalClear(
  a: Point2,
  b: Point2,
  ay: number,
  by: number,
  length: number,
  environment: GroundEnvironment,
  depth = 2
): boolean {
  const profile = environment.profile ?? ROVER_DRIVE;
  if (Math.abs(by - ay) > profile.maxGrade * length + heightTolerance(length)) return false;
  const midpoint = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 },
    my = height(midpoint, environment);
  if (my === null) return false;
  const half = length / 2;
  const rise = Math.max(Math.abs(my - ay), Math.abs(by - my));
  if (rise > profile.maxGrade * half + heightTolerance(half)) return false;
  // A minimum 12.5cm sampling interval also catches lips entirely between the
  // coarse endpoints and midpoint. Steep or curved pieces refine once more.
  const minimumDetail = length > ROVER_DRIVE.sampleStep / 2 + 1e-9;
  const nearLimit = rise > profile.maxGrade * half * 0.65;
  const curved = Math.abs(my - (ay + by) / 2) > heightTolerance(half);
  return (
    depth <= 0 ||
    (!minimumDetail && !nearLimit && !curved) ||
    (terrainIntervalClear(a, midpoint, ay, my, half, environment, depth - 1) &&
      terrainIntervalClear(midpoint, b, my, by, half, environment, depth - 1))
  );
}
function finish<T>(steps: Generator<void, T>): T {
  let step = steps.next();
  while (!step.done) step = steps.next();
  return step.value;
}

/** Sweep the vehicle hull and inspect terrain between nodes. */
export function segmentClear(a: Point2, b: Point2, environment: GroundEnvironment): boolean {
  return finish(groundSegmentSteps(a, b, environment, false));
}

/** Interactive searches can pause between short runs of terrain samples.
 * Synchronous callers use exactly the same sweep and slope tests. */
export function* groundSegmentSteps(
  a: Point2,
  b: Point2,
  environment: GroundEnvironment,
  cooperative = true
): Generator<void, boolean> {
  if (environment.frame)
    return yield* groundSegmentSteps(
      environment.frame.project(a),
      environment.frame.project(b),
      localGround(environment),
      cooperative
    );
  const profile = environment.profile ?? ROVER_DRIVE;
  const margin = profile.radius + profile.clearance;
  const blocked = (obstacle: GroundObstacle) =>
    obstacle.box
      ? hitsBuilding(a, b, obstacle, margin)
      : circleDistance(a, b, obstacle) < obstacle.radius + margin;
  if (
    environment.obstacles.some(blocked) ||
    (environment.roads && roadObstacles(environment.roads).some(blocked))
  )
    return false;
  const length = distance(a, b),
    steps = Math.max(1, Math.ceil(length / ROVER_DRIVE.sampleStep));
  let previous = height(a, environment);
  if (previous === null) return false;
  if (length === 0) return true;
  let previousPoint = a;
  for (let i = 1; i <= steps; i++) {
    if (cooperative && i > 1 && i % 4 === 1) yield;
    const point = { x: a.x + ((b.x - a.x) * i) / steps, z: a.z + ((b.z - a.z) * i) / steps };
    const y = height(point, environment);
    if (
      y === null ||
      !terrainIntervalClear(previousPoint, point, previous, y, length / steps, environment)
    )
      return false;
    previous = y;
    previousPoint = point;
  }
  return true;
}
interface SearchNode {
  x: number;
  z: number;
  y: number;
  cost: number;
  score: number;
  parent?: string;
}
class Frontier {
  private nodes: SearchNode[] = [];
  get length() {
    return this.nodes.length;
  }
  push(node: SearchNode) {
    this.nodes.push(node);
    let index = this.nodes.length - 1;
    while (index) {
      const parent = (index - 1) >> 1;
      if (this.nodes[parent].score <= node.score) break;
      this.nodes[index] = this.nodes[parent];
      index = parent;
    }
    this.nodes[index] = node;
  }
  pop(): SearchNode {
    const first = this.nodes[0],
      last = this.nodes.pop();
    if (this.nodes.length && last) {
      let index = 0;
      while (index * 2 + 1 < this.nodes.length) {
        let child = index * 2 + 1;
        if (child + 1 < this.nodes.length && this.nodes[child + 1].score < this.nodes[child].score)
          child++;
        if (this.nodes[child].score >= last.score) break;
        this.nodes[index] = this.nodes[child];
        index = child;
      }
      this.nodes[index] = last;
    }
    return first;
  }
}
function ready(points: WorldPoint[]): GroundRoute {
  return {
    status: 'ready',
    points,
    reason: '',
    length: points.slice(1).reduce((sum, p, i) => sum + distance(points[i], p), 0),
  };
}
export function planGroundRoute(
  from: WorldPoint,
  to: WorldPoint,
  environment: GroundEnvironment,
  budget = { remaining: ROVER_DRIVE.maxNodes as number }
): GroundRoute {
  return finish(groundRouteSteps(from, to, environment, budget, false));
}

/** Resume the same frontier on a later frame instead of restarting A*. */
export function* groundRouteSteps(
  from: WorldPoint,
  to: WorldPoint,
  environment: GroundEnvironment,
  budget = { remaining: ROVER_DRIVE.maxNodes as number },
  cooperative = true
): Generator<void, GroundRoute> {
  if (environment.frame) {
    const frame = environment.frame;
    const route = yield* groundRouteSteps(
      { ...frame.project(from), y: from.y },
      { ...frame.project(to), y: to.y },
      localGround(environment),
      budget,
      cooperative
    );
    return {
      ...route,
      points: route.points.map((point) => ({ ...point, ...frame.unproject(point), y: point.y })),
    };
  }
  const startY = height(from, environment),
    endY = height(to, environment);
  if (startY === null || endY === null)
    return {
      status: 'unloaded',
      points: [],
      length: 0,
      reason: 'Terrain not loaded · vehicle stopped',
    };
  const start = { ...from, y: startY },
    end = { ...to, y: endY };
  if (yield* groundSegmentSteps(start, end, environment, cooperative)) return ready([start, end]);
  const frontier = new Frontier(),
    visited = new Map<string, SearchNode>(),
    closed = new Set<string>();
  const key = (x: number, z: number) => `${x},${z}`;
  const first: SearchNode = { x: 0, z: 0, y: startY, cost: 0, score: distance(start, end) };
  frontier.push(first);
  visited.set('0,0', first);
  const point = (node: SearchNode): WorldPoint => ({
    x: start.x + node.x * ROVER_DRIVE.grid,
    y: node.y,
    z: start.z + node.z * ROVER_DRIVE.grid,
  });
  const margin = 14,
    minX = Math.min(start.x, end.x) - margin,
    maxX = Math.max(start.x, end.x) + margin,
    minZ = Math.min(start.z, end.z) - margin,
    maxZ = Math.max(start.z, end.z) + margin;
  while (frontier.length && budget.remaining-- > 0) {
    const current = frontier.pop(),
      currentKey = key(current.x, current.z);
    if (closed.has(currentKey)) continue;
    closed.add(currentKey);
    const p = point(current);
    if (distance(p, end) <= ROVER_DRIVE.grid * 1.5 && segmentClear(p, end, environment)) {
      const points: WorldPoint[] = [end, p];
      let parent = current.parent;
      while (parent) {
        const node = visited.get(parent);
        if (!node) break;
        points.push(point(node));
        parent = node.parent;
      }
      points.reverse();
      const simplified = [points[0]];
      for (let index = 0; index < points.length - 1; ) {
        let next = index + 1;
        while (
          next + 1 < points.length &&
          (yield* groundSegmentSteps(points[index], points[next + 1], environment, cooperative))
        )
          next++;
        simplified.push(points[next]);
        index = next;
      }
      return ready(simplified);
    }
    for (const dx of [-1, 0, 1])
      for (const dz of [-1, 0, 1]) {
        if (!dx && !dz) continue;
        const x = current.x + dx,
          z = current.z + dz,
          id = key(x, z);
        if (closed.has(id)) continue;
        const candidate = { x: start.x + x * ROVER_DRIVE.grid, z: start.z + z * ROVER_DRIVE.grid };
        if (candidate.x < minX || candidate.x > maxX || candidate.z < minZ || candidate.z > maxZ)
          continue;
        const cost = current.cost + Math.hypot(dx, dz) * ROVER_DRIVE.grid;
        if ((visited.get(id)?.cost ?? Infinity) <= cost) continue;
        if (cooperative) yield;
        const y = height(candidate, environment);
        if (y === null || !segmentClear(p, candidate, environment)) continue;
        const node = { x, z, y, cost, score: cost + distance(candidate, end), parent: currentKey };
        visited.set(id, node);
        frontier.push(node);
      }
  }
  return {
    status: 'blocked',
    points: [],
    length: 0,
    reason: 'Route blocked · clear an approach or relocate the dock',
  };
}
export function planDockRoute(
  from: WorldPoint,
  dock: DockEnvelope,
  environment: GroundEnvironment,
  /** A tunnel entrance has a single drive-through point instead of a ring of parking slots. */
  exact = false
): GroundRoute {
  if (environment.frame) {
    const frame = environment.frame;
    const route = planDockRoute(
      { ...frame.project(from), y: from.y },
      { ...dock, ...frame.project(dock) },
      localGround(environment),
      exact
    );
    return {
      ...route,
      points: route.points.map((point) => ({ ...point, ...frame.unproject(point), y: point.y })),
    };
  }
  if (environment.roads?.edges.length) {
    const access = {
      ...environment,
      roads: undefined,
      obstacles: [...environment.obstacles, ...roadObstacles(environment.roads)],
    };
    // A truck passing the far exit now will have moved by arrival.
    // The actuator sweeps each step again using live traffic positions.
    const departure = { ...access, obstacles: access.obstacles.filter((o) => !o.onLane) };
    const route = roadTrip(
      from,
      dock,
      environment,
      (p) => planGroundRoute(from, p, access),
      (p) => planDockRoute(p, dock, departure, exact)
    );
    if (route) return route;
    const terrain = height(from, environment);
    if (
      roadSurface(environment.roads, from, from.y) !== undefined &&
      (terrain === null || Math.abs(from.y - terrain) > 0.4)
    )
      return {
        status: 'blocked',
        points: [],
        length: 0,
        reason: 'No road exit · reconnect a ground approach',
      };
  }
  if (exact) return planGroundRoute(from, { x: dock.x, y: 0, z: dock.z }, environment);
  const angle = Math.atan2(from.z - dock.z, from.x - dock.x),
    radius = dock.radius + (environment.profile ?? ROVER_DRIVE).radius + 0.4;
  const candidates = Array.from({ length: 12 }, (_, i) => {
    const a = angle + (i * Math.PI) / 6;
    return { x: dock.x + Math.cos(a) * radius, y: 0, z: dock.z + Math.sin(a) * radius };
  }).sort((a, b) => distance(a, from) - distance(b, from));
  let unloaded = false;
  const budget = { remaining: ROVER_DRIVE.maxNodes as number };
  for (const point of candidates) {
    if (height(point, environment) !== null && !segmentClear(point, point, environment)) continue;
    const route = planGroundRoute(from, point, environment, budget);
    if (route.status === 'ready') return route;
    unloaded ||= route.status === 'unloaded';
  }
  return {
    status: unloaded ? 'unloaded' : 'blocked',
    points: [],
    length: 0,
    reason: unloaded
      ? 'Dock terrain not loaded · vehicle stopped'
      : 'Dock blocked · clear a loading approach',
  };
}

/** Fit a reusable rigid-body view to four wheel contact samples. */
export function groundPose(
  position: WorldPoint,
  heading: number,
  sample: GroundEnvironment['sample']
) {
  const cos = Math.cos(heading),
    sin = Math.sin(heading);
  const contact = (x: number, z: number) =>
    sample({ x: position.x + cos * x + sin * z, z: position.z - sin * x + cos * z });
  const fl = contact(-0.95, -0.9),
    fr = contact(0.95, -0.9),
    rl = contact(-0.95, 0.9),
    rr = contact(0.95, 0.9);
  if (fl === null || fr === null || rl === null || rr === null) return null;
  return {
    y: (fl + fr + rl + rr) / 4,
    pitch: Math.atan2((fl + fr - rl - rr) / 2, 1.8),
    roll: Math.atan2((fr + rr - fl - rl) / 2, 1.9),
  };
}
