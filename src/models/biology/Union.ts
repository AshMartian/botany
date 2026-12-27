import type { Scene } from '@babylonjs/core';
import type { PlacedBuildingData as Site } from '@/stores/buildingStore';
import type { BudNeighbor } from './FungalGeometry';
import { rotationYaw } from '../building/FoundationFootprint';
import { DOME, type Biosphere } from './Biosphere';
import {
  wallRadius,
  budStart,
  budCenter,
  domeProfile,
  domeShape,
  ramp,
  shellSegments,
} from './DomeProfile';
import { domeOverlapIssue, maxDomeSpacing } from './DomeSpacing';

const tau = 2 * Math.PI;
const crown = domeProfile.equator + domeProfile.polarRadius;
export const archRows = 28;
const stride = shellSegments + 1;
export interface Joint {
  angle: number;
  column: number;
  depth: number;
  width: number;
  height: number;
  floor: number;
  deck: number;
  xScale: number;
  yScale: number;
}

// One shared clock, sampled before any shell updates. Neither observer
// ordering nor different camera distances can separate two welded rims.
const timelines = new WeakMap<Scene, Map<string, number>>();
export function growthTimeline(scene: Scene, read: () => Biosphere | undefined) {
  const cached = timelines.get(scene);
  if (cached) return cached;
  const ages = new Map<string, number>();
  timelines.set(scene, ages);
  scene.onBeforeRenderObservable.add(
    () => {
      const beds = read()?.beds;
      if (!beds) {
        ages.clear();
        return;
      }
      const dt = Math.min(0.48, scene.getEngine().getDeltaTime() * 0.004 || 0.064);
      for (const [id, old] of ages) {
        const h = beds[id];
        if (!h) {
          ages.delete(id);
          continue;
        }
        const age = old + dt * (h.growth - old);
        ages.set(id, Math.abs(h.growth - age) < 0.0001 ? h.growth : age);
      }
    },
    -1,
    true
  );
  return ages;
}
export function domeNeighbors(
  site: Site,
  sites: readonly Site[],
  bio?: Biosphere,
  ages?: ReadonlyMap<string, number>
) {
  const neighbors: BudNeighbor[] = [],
    joints: Joint[] = [];
  const bed = bio?.beds[site.id];

  const child = !!site.parentDomeId;
  const a = domeShape(
    Math.max(child ? budStart : 0, ages?.get(site.id) ?? bed?.growth ?? 0),
    child
  );
  for (const other of sites) {
    if (other.id === site.id || other.blueprintId !== DOME) continue;
    const dx = other.position.x - site.position.x,
      dz = other.position.z - site.position.z;
    const distance = Math.hypot(dx, dz);
    if (distance > maxDomeSpacing || domeOverlapIssue(site, other)) continue;
    const second = bio?.beds[other.id];
    const growth = ages?.get(other.id) ?? second?.growth ?? (other.parentDomeId ? budStart : 0);
    const angle = Math.atan2(dx, dz) - rotationYaw(site.rotation);
    const parent = site.parentDomeId === other.id,
      daughter = other.parentDomeId === site.id;
    neighbors.push({ angle, distance, growth, parent, child: daughter });
    if (bed?.health === 0 || second?.health === 0) continue;
    const b = domeShape(Math.max(other.parentDomeId ? budStart : 0, growth), !!other.parentDomeId);
    const d =
      distance - (distance - budCenter) * (parent ? 1 - a.travel : daughter ? 1 - b.travel : 0);
    const ra = domeProfile.radius * a.width,
      rb = domeProfile.radius * b.width;
    if (a.neck || b.neck || ra + rb < d - 0.38) continue;
    // Radical plane of the two equators. A shared, slightly inflated
    // ellipse rounds tangential contact into a passable saddle.
    const depth = (d * d + ra * ra - rb * rb) / (2 * d);
    const r = Math.min(ra, rb);
    const touch = ramp(-0.38, 0, ra + rb - d);
    const radius = Math.sqrt(Math.max(0, ra * ra - depth * depth));
    const width = Math.min(r * 0.63, Math.max(1.76, radius)) * touch;
    const height =
      Math.min(a.height, b.height) * (3.95 + 7.85 * Math.min(0.78, radius / r)) * touch;
    const column = Math.floor(((((angle % tau) + tau) % tau) * shellSegments) / tau);
    joints.push({
      angle,
      depth,
      width,
      height,
      column,
      floor: (other.position.y - site.position.y) / 2,
      deck: (0.11 * (a.height + b.height)) / 2,
      xScale: a.width,
      yScale: a.height,
    });
  }
  return { neighbors, joints };
}

// Split the existing latitude rings at a meridian opposite the neighbour.
// The two sides of the cut trace a common arch in world space. Along the
// arch the surface tangent follows the line between the growing centres.
export function saddle(points: Float32Array, joint: Joint) {
  const { angle, column, depth, width, height, floor, xScale, yScale } = joint;
  const sn = Math.sin(angle),
    cs = Math.cos(angle);
  const rows = points.length / 3 / stride - 1;
  for (let row = 0; row <= rows; row++) {
    const k = (Math.min(1, row / archRows) * Math.PI) / 2;
    const top = (Math.max(0, (row - archRows) / (rows - archRows)) * Math.PI) / 2;
    const targetY =
      (floor + height * Math.sin(k)) * Math.cos(top) ** 2 + yScale * crown * Math.sin(top) ** 2;
    const span = width * Math.cos(k) * (0.79 + 0.3 * Math.sin(2 * k));
    const natural = wallRadius(targetY / yScale) * xScale;
    const upper = ramp(0, 0.64, top);
    const center = (depth - 0.4 * Math.sin(4 * top)) * (1 - upper) + natural * upper;
    const restore = ramp(0.06, 0.71, top);
    const gap = Math.atan2(points[3 * row * stride], points[3 * row * stride + 2]);
    const step = (tau - 2 * gap) / shellSegments;
    for (const side of [-1, 1]) {
      const first = column + (side > 0 ? 1 : 0);
      const da = gap + first * step - angle;
      const extent = 0.84 - side * Math.atan2(Math.sin(da), Math.cos(da));
      for (let n = 0; n * step < extent; n++) {
        const i = first + side * n;
        if (i <= 0 || i >= shellSegments) break;
        const j = (row * stride + i) * 3;
        const x = points[j] * xScale,
          y = points[j + 1] * yScale,
          z = points[j + 2] * xScale;
        const f = (n * step) / extent,
          blend = f * f * (3 - 2 * f);
        const radial = Math.hypot(x, z);
        const boundary = radial * Math.sin(0.84);
        const edge = radial * Math.cos(0.84);
        const across =
          side *
          (span +
            (boundary - span) * blend -
            f * f * (1 - f) * Math.min(1.8 * (boundary - span), edge * extent));
        const along =
          center +
          (edge - center) * blend -
          f * (1 - f) ** 2 * Math.max(0.18, center - edge) +
          f * f * (1 - f) * boundary * extent;
        const u = Math.min(depth, along * (1 - restore) + (x * sn + z * cs) * restore);
        const v = across * (1 - restore) + (x * cs - z * sn) * restore;
        points[j] = (u * sn + v * cs) / xScale;
        points[j + 1] = (y + (targetY - y) * (1 - blend) * (1 - restore)) / yScale;
        points[j + 2] = (u * cs - v * sn) / xScale;
      }
    }
  }
}

// Continue both soil disks to the same upright plane at the mean
// walking height, even where only the wider equators touch.
export function weldFloor(points: Float32Array, joint: Joint) {
  const { angle, depth, width, floor, deck, xScale, yScale } = joint;
  const sn = Math.sin(angle),
    cs = Math.cos(angle);
  for (let i = 0; i < points.length; i += 3) {
    const x = points[i] * xScale,
      z = points[i + 2] * xScale;
    const along = x * sn + z * cs,
      across = x * cs - z * sn;
    if (along <= 0) continue;
    const weight = 1 - ramp(width * 0.79, width * 0.79 + 0.95, Math.abs(across));
    points[i] += ((depth + 0.01 - along) * weight * sn) / xScale;
    points[i + 2] += ((depth + 0.01 - along) * weight * cs) / xScale;
    points[i + 1] += ((floor + (points[i + 1] > 0 ? deck : 0)) / yScale - points[i + 1]) * weight;
  }
}

// The single column between the two lips has no triangles across the
// pressure boundary. Clear the supporting skirt and the forest aisle too.
export function inJoint(
  joint: Joint,
  triangle: number,
  skin: boolean,
  forest: boolean,
  x: number,
  y: number,
  z: number
) {
  if (skin)
    return (
      triangle < archRows * shellSegments * 6 &&
      Math.floor(triangle / 6) % shellSegments === joint.column
    );
  const sn = Math.sin(joint.angle),
    cs = Math.cos(joint.angle);
  const along = x * sn + z * cs,
    across = x * cs - z * sn;
  // Keep the outside canopy away from the shoulder of a young daughter
  // and a narrower walking aisle through the lower trunks.
  return forest
    ? (along > 1 && Math.abs(across) < 1.7 && y < 3.6) || (along > 4.15 && Math.abs(across) < 2.85)
    : along > 3 && Math.abs(across) < 6.4;
}
