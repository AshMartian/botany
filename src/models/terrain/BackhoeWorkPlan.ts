import type { VolumePoint } from './VolumeTypes';

export const BACKHOE_RADIUS = 0.65;
export const BACKHOE_HALF_DRAG = 0.55;
export const BACKHOE_DEPTH = 6;
export const BACKHOE_REACH = 9.75;
export const BACKHOE_STROKES_PER_LAYER = 12;
export const BACKHOE_LAYERS = 18;
export const BACKHOE_STROKES = BACKHOE_STROKES_PER_LAYER * BACKHOE_LAYERS;
export const BACKHOE_CYCLE_SECONDS = 5;

/** Last committed scoop, for presentation only. Never grants resource credit. */
export interface BackhoeScoop {
  key: string;
  ordinal: number;
  center: VolumePoint;
  axis: VolumePoint;
  radius: number;
  volume: number;
  planner?: 'quarry-v1';
  floorY?: number;
  drag?: VolumePoint;
}

export function validBackhoeScoop(value: unknown): value is BackhoeScoop {
  if (!value || typeof value !== 'object') return false;
  const scoop = value as BackhoeScoop;
  return (
    typeof scoop.key === 'string' &&
    scoop.key.length <= 256 &&
    Number.isSafeInteger(scoop.ordinal) &&
    scoop.ordinal >= 0 &&
    scoop.ordinal < (scoop.planner === 'quarry-v1' ? 1e9 : BACKHOE_STROKES) &&
    (scoop.planner === undefined || scoop.planner === 'quarry-v1') &&
    (scoop.floorY === undefined || Number.isFinite(scoop.floorY)) &&
    (scoop.drag === undefined ||
      ([scoop.drag.x, scoop.drag.y, scoop.drag.z].every(Number.isFinite) &&
        Math.hypot(scoop.drag.x, scoop.drag.y, scoop.drag.z) <= 0.55)) &&
    [scoop.center, scoop.axis].every(
      (point) => point && [point.x, point.y, point.z].every(Number.isFinite)
    ) &&
    scoop.radius === BACKHOE_RADIUS &&
    Number.isFinite(scoop.volume) &&
    scoop.volume > 0 &&
    scoop.volume <= 4096 &&
    Math.hypot(scoop.axis.x, scoop.axis.y, scoop.axis.z) <= BACKHOE_HALF_DRAG + 1e-6
  );
}

export interface BackhoeStroke {
  center: VolumePoint;
  axis: VolumePoint;
  radius: number;
  depth: number;
  reachable: boolean;
}

/** A new work cursor never replaces legacy cut IDs, depletion or loose-rock credit. */
export function backhoeWorkKey(id: string, source: VolumePoint, frame = 'raster', yaw = 0): string {
  return `bucket-v2:${frame}:${id}:${source.x.toFixed(3)}:${source.z.toFixed(3)}:${(((yaw % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)).toFixed(3)}`;
}

export function backhoeYaw(rotation?: { x: number; y: number; z: number; w: number }): number {
  if (!rotation) return 0;
  const { x, y, z, w } = rotation;
  return Math.atan2(2 * (w * y + x * z), 1 - 2 * (y * y + z * z));
}

/** Small interlocking bucket drags. Cross/vertical cell corners are
 * hypot(.85/2,.35/2) < .65 m; .9 m spacing overlaps the 1.1 m drag.
 * Versioned independently: old paid cuts/cursors and loose credit remain intact.
 */
export function backhoeStroke(
  source: VolumePoint,
  yaw: number,
  ordinal: number,
  surfaceHeight: number
): BackhoeStroke | undefined {
  if (!Number.isSafeInteger(ordinal) || ordinal < 0 || ordinal >= BACKHOE_STROKES) return;
  if (![source.x, source.y, source.z, yaw, surfaceHeight].every(Number.isFinite)) return;
  const cell = ordinal % BACKHOE_STROKES_PER_LAYER,
    row = Math.floor(cell / 3),
    column = row % 2 ? 2 - (cell % 3) : cell % 3,
    x = (row - 1.5) * 0.85,
    z = 3.6 + column * 0.9,
    depth = Math.min(BACKHOE_DEPTH, 0.15 + Math.floor(ordinal / BACKHOE_STROKES_PER_LAYER) * 0.35),
    sin = Math.sin(yaw),
    cos = Math.cos(yaw);
  const center = {
    x: source.x + cos * x + sin * z,
    y: surfaceHeight + BACKHOE_RADIUS - depth,
    z: source.z - sin * x + cos * z,
  };
  const axis = { x: sin * BACKHOE_HALF_DRAG, y: 0, z: cos * BACKHOE_HALF_DRAG };
  // Include the complete bucket envelope, not only its centre, in the reach test.
  const distance = Math.hypot(center.x - source.x, center.y - source.y - 1.2, center.z - source.z);
  return {
    center,
    axis,
    radius: BACKHOE_RADIUS,
    depth,
    reachable: distance + BACKHOE_HALF_DRAG + BACKHOE_RADIUS <= BACKHOE_REACH,
  };
}

/** The turntable can face a saved work heading independently of the tracks. */
export function backhoeHeading(
  rotation?: { x: number; y: number; z: number; w: number },
  plan?: { mode: string; yaw: number }
): number {
  return plan?.mode === 'quarry' ? (plan.yaw * Math.PI) / 180 : backhoeYaw(rotation);
}

/** Stable through reload/rebase; changed headings and anchors start a full powered cycle. */
export function backhoeOrderStamp(
  site: {
    position: VolumePoint;
    globalPosition?: VolumePoint;
    rotation?: { x: number; y: number; z: number; w: number };
  },
  plan?: { mode: string; yaw: number; pitch: number }
): string {
  const p = site.globalPosition ?? site.position;
  return JSON.stringify([
    p.x.toFixed(3),
    p.y.toFixed(3),
    p.z.toFixed(3),
    backhoeHeading(site.rotation, plan).toFixed(5),
    plan?.mode ?? 'quarry',
    plan?.mode === 'tunnel' ? plan.pitch : 0,
  ]);
}

/** Existing finite-deposit bank address; the bucket profile never changes this key. */
export function rubbleWorkKey(p: { x: number; z: number }, frame = 'raster'): string {
  return `${frame === 'raster' ? '' : `cap-aeqd-v1:${frame}:`}${Math.floor(p.x / 12)}:${Math.floor(p.z / 12)}`;
}
