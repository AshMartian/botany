import { portDistance, planRadius, sideFor, TRANSIT_Y } from '@/models/building/FloorPlan';
import { rotationYaw } from '@/models/building/FoundationFootprint';
import { type Ray, Scene, Vector3 } from '@babylonjs/core';
import { toRaw } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { Resident } from './Residents';

export const TOWER = 'residential_tower_01';
export const FACTORY = 'industrial_factory_01';
const DOME = 'mycelium_dome_01';
const LIVING = 'living_dome_01';
export const district = (b: PlacedBuildingData) =>
  [TOWER, FACTORY, DOME, LIVING].includes(b.blueprintId);
type Site = PlacedBuildingData;
export type Link = {
  a: Site;
  b: Site;
  length: number;
  start: Vector3;
  yaw: number;
  slope: number;
  road: number[];
  powered: boolean;
  kind?: 'bridge' | 'tube';
  sideA?: number;
  sideB?: number;
  shuttle?: Vector3;
};
export const lanes = new WeakMap<Scene, Link[]>();

// Intersect the actual rotated wall rather than the placement clearance circle.
function wall(b: Site, heading: number) {
  if (b.blueprintId === LIVING) return 8.05;
  if (b.blueprintId === DOME) return 9.1;
  const q = b.rotation;
  const angle = heading - Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.x * q.x));
  const tower = b.blueprintId === TOWER;
  return (
    Math.min(
      (tower ? 4.05 : 6.4) / Math.abs(Math.sin(angle)),
      (tower ? 4.05 : 5.4) / Math.abs(Math.cos(angle))
    ) - 0.12
  );
}
export function point(line: Link, d: number, side = 0) {
  return new Vector3(
    line.start.x + Math.sin(line.yaw) * d + Math.cos(line.yaw) * side,
    line.start.y + d * line.slope,
    line.start.z + Math.cos(line.yaw) * d - Math.sin(line.yaw) * side
  );
}

// Snap modular endpoints to the centre of a real panel. Legacy shells keep
// their radial intersections and receive a short transfer lock at the end.
function connection(site: Site, heading: number) {
  const yaw = rotationYaw(site.rotation);
  const side = site.floorPlan ? sideFor(heading - yaw) : undefined;
  const angle = side === undefined ? heading : yaw + (side * Math.PI) / 2;
  const r =
    site.floorPlan && side !== undefined
      ? portDistance(site.floorPlan.floors[1], side)
      : wall(site, heading);
  return {
    side,
    angle,
    x: site.position.x + Math.sin(angle) * r,
    z: site.position.z + Math.cos(angle) * r,
  };
}

// Kruskal forest, with a stable tie-break for saves restored in a different order.
export function districtRoutes(
  sites: Site[],
  ground: (x: number, z: number) => number | undefined
) {
  const nodes = sites.filter(district).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const candidates: Link[] = [];
  for (let i = 0; i < nodes.length; i++)
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i],
        b = nodes[j],
        p = a.position,
        q = b.position;
      const dx = q.x - p.x,
        dz = q.z - p.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 48) continue;
      const heading = Math.atan2(dx, dz);
      const from = connection(a, heading),
        to = connection(b, heading + Math.PI);
      const length = Math.hypot(to.x - from.x, to.z - from.z);
      const yaw = Math.atan2(to.x - from.x, to.z - from.z);
      if (
        length < 5 ||
        Math.abs(p.y - q.y) > length * 0.24 ||
        Math.cos(yaw - from.angle) < (a.floorPlan ? 0.7 : 0.45) ||
        Math.cos(yaw - to.angle) > (b.floorPlan ? -0.7 : -0.45)
      )
        continue;
      const start = new Vector3(from.x, p.y + TRANSIT_Y, from.z);
      const link: Link = {
        a,
        b,
        start,
        length,
        yaw,
        kind: a.floorPlan?.link === 'tube' || b.floorPlan?.link === 'tube' ? 'tube' : 'bridge',
        sideA: from.side,
        sideB: to.side,
        slope: (q.y - p.y) / length,
        road: [] as number[],
        powered: false,
      };
      // Leave the space around an intervening building clear.
      if (
        sites.some((other) => {
          if (other.id === a.id || other.id === b.id) return false;
          const x = other.position.x - start.x,
            z = other.position.z - start.z;
          const along = x * Math.sin(yaw) + z * Math.cos(yaw),
            across = x * Math.cos(yaw) - z * Math.sin(yaw);
          const radius = other.floorPlan
            ? planRadius(other.floorPlan)
            : district(other)
              ? wall(other, yaw)
              : 2.4;
          return along > 0 && along < length && across > -1.4 - radius && across < 5.2 + radius;
        })
      )
        continue;
      candidates.push(link);
    }
  const component = new Map(nodes.map((n) => [n.id, n.id]));
  const result: Link[] = [];
  const inUse = new Set<string>();
  for (const link of candidates.sort((a, b) => a.length - b.length)) {
    const left = component.get(link.a.id),
      right = component.get(link.b.id);
    if (left === undefined || left === right) continue;
    const ports = [
      link.sideA === undefined ? '' : link.a.id + ':' + link.sideA,
      link.sideB === undefined ? '' : link.b.id + ':' + link.sideB,
    ].filter(Boolean);
    if (ports.some((port) => inUse.has(port))) continue;
    const count = Math.ceil(link.length / 1.5);
    for (let i = 0; i <= count; i++) {
      const p = point(link, (i * link.length) / count, 3.55);
      const y = ground(p.x, p.z);
      if (y === undefined || !Number.isFinite(y) || y > p.y - 2.6) break;
      link.road.push(y + 0.145);
    }
    if (link.road.length !== count + 1) continue;
    for (const [id, c] of component) if (c === right) component.set(id, left);
    ports.forEach((port) => inUse.add(port));
    result.push(link);
  }
  return result;
}

// A bidirectional car accelerates from rest, coasts and brakes, then dwells.
// Short runs use a triangular velocity profile and never reach cruise speed.
export function shuttleOffset(time: number, length: number, a?: Site, b?: Site) {
  // Half the car is 1.67 m. Leave room for the bumper and the bowed ribs
  // at the foot of a dome. Even the shortest link retains a positive run.
  const clearance = (station?: Site) =>
    Math.min(
      station?.blueprintId === DOME || station?.blueprintId === LIVING ? 2.85 : 2.28,
      length * 0.47
    );
  const start = clearance(a),
    distance = length - start - clearance(b);
  const acceleration = 3.2;
  const ramp = Math.min(4.1 / acceleration, Math.sqrt(distance / acceleration));
  const speed = acceleration * ramp;
  const travel = distance / speed + ramp;
  const half = travel + 1.2;
  const phase = time % (2 * half);
  const t = Math.min(phase % half, travel);
  const d =
    t < ramp
      ? 0.5 * acceleration * t * t
      : t > travel - ramp
        ? distance - 0.5 * acceleration * (travel - t) ** 2
        : speed * (t - 0.5 * ramp);
  return start + (phase < half ? d : distance - d);
}

// The carriages are thin instances without individual picking meshes. Test
// the shoulder boom against each nearby cabin in the track's coordinate frame.
export function shuttleObstruction(scene: Scene, ray: Ray) {
  const lines = lanes.get(toRaw(scene));
  let reach = Infinity;
  if (!lines) return reach;
  for (const line of lines) {
    const car = line.shuttle;
    if (!line.powered || !car || Vector3.DistanceSquared(ray.origin, car) > (ray.length + 3) ** 2)
      continue;
    const x = ray.origin.x - car.x,
      z = ray.origin.z - car.z;
    const c = Math.cos(line.yaw),
      s = Math.sin(line.yaw),
      d = ray.direction;
    let entry = 0,
      exit = ray.length;
    const slab = (distance: number, velocity: number, extent: number) => {
      if (Math.abs(velocity) < 1e-6) return Math.abs(distance) <= extent;
      const a = (-extent - distance) / velocity,
        b = (extent - distance) / velocity;
      entry = Math.max(entry, Math.min(a, b));
      exit = Math.min(exit, Math.max(a, b));
      return exit >= entry;
    };
    if (
      slab(c * x - s * z, c * d.x - s * d.z, 1.12) &&
      slab(s * x + c * z, s * d.x + c * d.z, 1.96) &&
      slab(ray.origin.y - car.y - 1.1, d.y, 1.26)
    )
      reach = Math.min(entry, reach);
  }
  return reach;
}

// Triangular wave with dwell at each end. The walker never passes through an end wall.
export function trip(time: number, length: number, speed: number, dwell = 0.75) {
  const duration = length / speed;
  const half = duration + dwell;
  const t = time % (2 * half);
  const forward = t < half;
  const progress = Math.min(1, (t % half) / duration);
  return {
    d: length * (forward ? progress : 1 - progress),
    forward,
    speed: progress === 1 ? 0 : speed,
  };
}
export function commute(scene: Scene, person: Resident, time: number) {
  const routes = lanes
    .get(toRaw(scene))
    ?.filter((l) => l.powered && (l.a.id === person.home || l.b.id === person.home));
  if (!routes?.length) return;
  const line = routes[person.bed % routes.length];
  // Stagger eight possible berths on a shared pair of towers.
  // Walk through the fungal portal to the observation lip.
  const start = line.a.floorPlan || line.a.blueprintId === LIVING ? -1.35 : 0.8;
  const end = line.length + (line.b.floorPlan || line.b.blueprintId === LIVING ? 1.35 : -0.8);
  const span = end - start;
  const phase = (person.bed * 2 + Number(person.home === line.b.id)) / 8;
  const period = 2 * (span / 1.22 + 0.75);
  const { d, forward, speed } = trip(time + phase * period, span, 1.22);
  const side = (forward ? 1 : -1) * 0.42 * Math.min(1, d, span - d);
  const p = point(line, start + d, side);
  if (start + d < 0) p.y = line.a.position.y + TRANSIT_Y;
  else if (start + d > line.length) p.y = line.b.position.y + TRANSIT_Y;
  return { x: p.x, y: p.y, z: p.z, facing: line.yaw + (forward ? 0 : Math.PI), speed };
}
