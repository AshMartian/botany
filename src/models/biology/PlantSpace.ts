import type { Point2 } from '../machines/Spatial';
import { ramp } from './DomeProfile';
import type { Habitat } from './Biosphere';
import { flowerBeds, kindOf, type FlowerGenes } from './FlowerGenes';
import type { GroundPlan } from './GroundPlan';
import { gardenBeds } from './Garden';

/** Mature height in metres, including the crown. Used for framing and clearance. */
export function specimenHeight(genes: FlowerGenes) {
  if (genes.pioneer === 'moss') return 0.22 * genes.size;
  switch (kindOf(genes)) {
    case 'tree':
      return 3.5 + 1.25 * (genes.size - 0.65);
    case 'mushroom':
      return (
        (1.205 + 0.18 * genes.curl + (genes.kinds?.includes('flower') ? 0.248 : 0)) * genes.size
      );
    case 'vine':
      return 1.58 * genes.size;
    case 'flower':
      return (genes.form === 'fan' ? 1.43 : 1.55) * genes.size;
  }
}

export interface Obstacle extends Point2 {
  radius: number;
  top?: number;
  bottom?: number;
}
export interface Crown extends Point2 {
  radius: number;
  height: number;
  weight: number;
}
interface Plane extends Point2 {
  gap: number;
  bottom: number;
  top: number;
}

// Keep the same mature reach at every LOD. A new sprout reserves its
// eventual share of the light before either neighbour builds into it.
export function crown(at: Point2, genes: FlowerGenes): Crown {
  const tree = kindOf(genes) === 'tree';
  const radius = genes.pioneer === 'moss' ? 0.36 * genes.size : tree ? 1.242 : 0.842;
  return {
    x: at.x,
    z: at.z,
    radius,
    height: specimenHeight(genes),
    weight: radius * (0.6 + 0.4 * genes.size),
  };
}

export function groveCrowns(bed: Habitat) {
  const entries = new Map<number, Crown>();
  bed.flowers?.forEach((plot, i) => entries.set(-1 - i, crown(flowerBeds[i], plot.genes)));
  for (const p of bed.plants ?? []) entries.set(p.id, crown(p, p.genes));
  return entries;
}

// The intersection of the planes gives the plant a convex growing area.
// Each direction can be constrained over a different range of heights.
export function growingRoom(
  self: Crown,
  neighbours: readonly Crown[],
  obstacles: readonly Obstacle[],
  floorRadius = Infinity,
  paths: readonly number[] = []
) {
  const planes: Plane[] = [];
  let pressure = 0,
    dx = 0,
    dz = 0;
  const reach = self.radius;
  const add = (x: number, z: number, gap: number, top = Infinity, bottom = 0) => {
    if (gap >= reach || top < 0 || bottom > self.height * 1.3) return;
    gap = Math.max(0.035 * reach, gap);
    planes.push({ x, z, gap, top, bottom });
    const shade = (1 - gap / reach) ** 2 * Math.min(1, (top - bottom) / self.height);
    dx -= x * shade;
    dz -= z * shade;
    pressure += shade;
  };
  for (const other of neighbours) {
    if (other === self) continue;
    const x = other.x - self.x,
      z = other.z - self.z;
    const d = Math.hypot(x, z);
    if (d < 1e-6 || d > reach + other.radius + 0.06) continue;
    // Both plants agree on one weighted dividing plane with a small gap.
    const gap = ((d - 0.06) * self.weight) / (self.weight + other.weight);
    add(x / d, z / d, gap, other.height * 1.3);
  }
  for (const o of obstacles) {
    const x = o.x - self.x,
      z = o.z - self.z;
    const d = Math.hypot(x, z);
    if (d < 1e-6) continue;
    add(x / d, z / d, d - o.radius - 0.025, o.top, o.bottom);
  }
  for (const angle of paths) {
    const x = Math.cos(angle),
      z = -Math.sin(angle);
    const side = self.x * x + self.z * z;
    if (-self.x * z + self.z * x <= 0 || Math.abs(side) < 0.01) continue;
    const toward = -Math.sign(side);
    add(toward * x, toward * z, Math.abs(side) - 0.88, 2.25);
  }
  // Favour light from the centre when growing against the shell.
  const r = Math.hypot(self.x, self.z);
  if (r > 0 && r + reach > floorRadius) add(self.x / r, self.z / r, floorRadius - r);
  const lean = (reach * 0.43) / Math.max(0.45, pressure);
  return {
    planes,
    pressure,
    dx: dx * lean,
    dz: dz * lean,
    radius: reach,
    height: self.height,
    floorRadius,
    x: self.x,
    z: self.z,
  };
}
export type GrowingRoom = ReturnType<typeof growingRoom>;

export function groveObstacles(plan: GroundPlan): Obstacle[] {
  const fixed: Obstacle[] = [...plan.fixtures];
  for (const trunk of plan.trunks) fixed.push({ ...trunk, radius: plan.glass ? 0.47 : 0.4 });
  if (!plan.glass)
    for (const bed of gardenBeds) fixed.push({ x: bed.x, z: bed.z, radius: 0.66, top: 1.12 });
  return fixed;
}

// Work on the fresh local mesh before normal generation. The base never
// moves. Tip deflection increases with height, with a smooth bend at each
// crowded edge. The same radial contraction satisfies every active plane.
export function trainCrown(positions: number[], room: GrowingRoom) {
  const { planes, radius, height } = room;
  if (!planes.length) return;
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1];
    const growth = ramp(0, height * 0.86, y);
    const x = positions[i] + room.dx * growth,
      z = positions[i + 2] + room.dz * growth;
    let scale = 1;
    for (const wall of planes) {
      const dot = x * wall.x + z * wall.z;
      if (dot <= wall.gap * 0.6) continue;
      // Low neighbours can be overtopped, high branches can be passed under.
      const outside = Math.max(0, y - wall.top, wall.bottom - y);
      const bound = wall.gap + radius * ramp(0, 0.35 * height, outside);
      const knee = 0.6 * bound;
      if (dot <= knee) continue;
      const excess = dot - knee;
      const bend = knee + (excess * (bound - knee)) / (excess + bound - knee);
      scale = Math.min(scale, bend / dot);
    }
    const d2 = x * x + z * z;
    if (d2 > radius * radius) scale = Math.min(scale, radius / Math.sqrt(d2));
    // Enforce the circular edge even for tangential branches.
    if ((room.x + x * scale) ** 2 + (room.z + z * scale) ** 2 > room.floorRadius ** 2 && d2 > 0) {
      const proj = room.x * x + room.z * z;
      const free = Math.max(0, room.floorRadius ** 2 - room.x ** 2 - room.z ** 2);
      scale = Math.min(scale, (Math.sqrt(proj * proj + d2 * free) - proj) / d2);
    }
    positions[i] = x * scale;
    positions[i + 2] = z * scale;
  }
}
