import alea from 'alea';
import { BuildRegistry } from '../building/BuildRegistry';
import type { Obstacle } from './PlantSpace';
import { rotationYaw } from '../building/FoundationFootprint';
import type { Point2 } from '../machines/Spatial';
import type { ProductionSite } from '../machines/Production';
import type { Habitat, Lineage } from './Biosphere';
import { budAngles, domeShape, wallRadius } from './DomeProfile';
import { flowerBeds } from './FlowerGenes';
import { gardenBeds } from './Garden';

// Keep the plan in the building's local XZ frame. Both the HUD and the
// growing forest read these positions, including after an origin shift.
export const plantingBeds = [...gardenBeds, ...flowerBeds];
export function inGardenPath(x: number, z: number, reach = 0) {
  if (z < -2.92 - reach || z > 3.18 + reach) return false;
  return Math.abs(x) < reach + Math.max(1.16, 0.56 + 0.35 * (z + reach + 2.32));
}
function onPath(p: Point2, a: number, width: number) {
  return (
    p.x * Math.sin(a) + p.z * Math.cos(a) > 0 &&
    Math.abs(p.x * Math.cos(a) - p.z * Math.sin(a)) < width
  );
}
export function inAisle(p: Point2) {
  return (
    plantingBeds.some((b) => Math.hypot(p.x - b.x, p.z - b.z) < 1.32) ||
    (p.z >= 0 && Math.abs(p.x) < 1.89) ||
    inGardenPath(p.x, p.z) ||
    budAngles.some((a) => onPath(p, a, 1.21))
  );
}

const polar = (a: number, d: number) => ({ x: Math.sin(a) * d, z: Math.cos(a) * d });
// Isolate the layout stream from random leaf and branch detail. Vigor
// changes every season and must never move an established trunk.
export function canopySites(genes: Lineage) {
  const rand = alea('trunks', genes.hue, genes.generation, genes.lobes);
  const points: Point2[] = [];
  for (let i = 0; i < 23; i++) {
    const a = i * 2.39996 + 0.18 * rand();
    const p = polar(a, i < 7 ? 2.43 + rand() : 4.67 + rand() * 1.36);
    if (!inAisle(p)) points.push(p);
  }
  return points;
}
// The glasshouse has a central tree and two established rings. Allow
// for the inner ring's 22 cm radial variation.
const glassTrunks = [
  { x: -0.5, z: -1.32 },
  ...Array.from({ length: 6 }, (_, i) => polar(((i + 0.5) * Math.PI) / 3, 4.67)),
  ...Array.from({ length: 11 }, (_, i) => polar(((i + 1) * Math.PI) / 6, 7.55)),
];

export function localPoint(site: ProductionSite, position: Point2) {
  const yaw = rotationYaw(site.rotation);
  const dx = position.x - site.position.x,
    dz = position.z - site.position.z;
  return { x: dx * Math.cos(yaw) - dz * Math.sin(yaw), z: dx * Math.sin(yaw) + dz * Math.cos(yaw) };
}
export function groundPlan(
  site: ProductionSite,
  h: Habitat,
  glass: boolean,
  sites: readonly ProductionSite[]
) {
  const radius = glass ? 9.85 : wallRadius(0.11) * domeShape(h.growth, !!site.parentDomeId).width;
  const trunks = glass ? glassTrunks : canopySites(h.genes);
  const passages: { angle: number; depth: number }[] = [];
  const fixtures: Obstacle[] = glass
    ? [
        { x: 0, z: 0.463, radius: 1.21, top: 0.08 },
        { x: 1.067, z: 0.499, radius: 0.14, top: 0.67 },
        { x: -1.067, z: 0.499, radius: 0.14, top: 0.67 },
      ]
    : [];
  for (const other of sites) {
    if (site.id === other.id || Math.abs(other.position.y - site.position.y) > 5) continue;
    if (
      Math.abs(other.position.x - site.position.x) > 40 ||
      Math.abs(other.position.z - site.position.z) > 40
    )
      continue;
    const p = localPoint(site, other.position);
    const d = Math.hypot(p.x, p.z);
    if (!glass && site.blueprintId === other.blueprintId) {
      if (d >= 12 && d <= 16.6) passages.push({ angle: Math.atan2(p.x, p.z), depth: d / 2 });
      continue;
    }
    // Rooted equipment participates even while its mesh is unloaded.
    // Ignore the supporting terrain, mobile haulers and surface mats.
    if (['hauler_01', 'terrain_pad_01', 'mycelium_bed_01'].includes(other.blueprintId)) continue;
    const footprint = BuildRegistry.getById(other.blueprintId)?.footprintRadius;
    if (footprint && d < radius + footprint)
      fixtures.push({
        ...p,
        radius: footprint,
        bottom: Math.max(0, other.position.y - site.position.y),
      });
  }
  return { radius, trunks, passages, glass, fixtures };
}
export type GroundPlan = ReturnType<typeof groundPlan>;
export function groundIssue(plan: GroundPlan, p: Point2, h: Habitat, spread = false) {
  if (
    !p ||
    !Number.isFinite(p.x) ||
    !Number.isFinite(p.z) ||
    Math.hypot(p.x, p.z) > plan.radius - 0.56
  )
    return 'Choose open soil inside the dome.';
  if (p.z > 0 && Math.abs(p.x) < (p.z > 4 ? 1.8 : 1.14)) return 'Keep the entrance clear.';
  if (!plan.glass) {
    if (plantingBeds.some((b) => Math.hypot(b.x - p.x, b.z - p.z) < 1.05))
      return 'Use open soil beside the beds.';
    if (inGardenPath(p.x, p.z)) return 'Keep the gardener’s path clear.';
    if (
      plan.passages.some(
        (s) =>
          onPath(p, s.angle, 1.23) ||
          p.x * Math.sin(s.angle) + p.z * Math.cos(s.angle) > s.depth - 0.38
      )
    )
      return 'Keep the shared arch clear.';
    if (spread && budAngles.some((a) => onPath(p, a, 1.21))) return 'Leave room for side buds.';
  }
  if (
    plan.fixtures.some(
      (f) => (f.bottom ?? 0) < 0.2 && Math.hypot(f.x - p.x, f.z - p.z) < f.radius + 0.16
    )
  )
    return 'Leave room for the fixture.';
  if (plan.trunks.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < (plan.glass ? 0.77 : 0.66)))
    return 'A canopy tree grows here.';
  if (h.plants?.some((t) => Math.hypot(t.x - p.x, t.z - p.z) < 1.15))
    return 'Leave space between plants.';
  return '';
}
