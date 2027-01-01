import type { QuarryPlan } from './QuarryPlan';
import type { VolumePoint } from './VolumeTypes';

export const MINE_HOPPER = 8;
export const MINE_WIDTH = 6;
export const MINE_RADIUS = 20;
export const MINE_GRADE = 0.1;
export const MINE_SECTION = 4;
export interface MineSettings {
  version: 1;
  pattern: 'ramp' | 'spiral';
  depth: number;
  portalRise?: number;
}
export interface MineParcel {
  item: string;
  amount: number;
  remaining: number;
}
export interface MineLift {
  /** Prepaid sections; installed sections cannot be refunded as unused parts. */
  sections: number;
  built: number;
  assembly: number;
  parcels: MineParcel[];
  status?: string;
  blocked?: boolean;
  headRise?: number;
  /** Feeder samples in lateral/forward/height offsets relative to the saved plan. */
  feeder?: VolumePoint[];
}
export interface MineState {
  enabled: boolean;
  /** Furthest verified work position, in horizontal route metres. */
  frontier: number;
  advance?: number;
  workRate?: number;
  lift?: MineLift;
}
export function validMineSettings(s: MineSettings) {
  return (
    !!s &&
    s.version === 1 &&
    ['ramp', 'spiral'].includes(s.pattern) &&
    Number.isFinite(s.depth) &&
    s.depth >= 12 &&
    s.depth <= 120 &&
    (s.portalRise === undefined || (Number.isFinite(s.portalRise) && Math.abs(s.portalRise) <= 16))
  );
}
export function validMineState(s: MineState) {
  const l = s?.lift;
  if (
    l &&
    ((l.headRise !== undefined && (!Number.isFinite(l.headRise) || Math.abs(l.headRise) > 16)) ||
      (l.feeder !== undefined &&
        (!Array.isArray(l.feeder) ||
          l.feeder.length < 2 ||
          l.feeder.length > 128 ||
          !l.feeder.every(
            (p) =>
              p &&
              [p.x, p.y, p.z].every(Number.isFinite) &&
              Math.abs(p.x) <= 64 &&
              Math.abs(p.z) <= 64 &&
              Math.abs(p.y) <= 20
          ))))
  )
    return false;
  if (
    l &&
    ((l.status !== undefined && (typeof l.status !== 'string' || l.status.length > 240)) ||
      (l.blocked !== undefined && typeof l.blocked !== 'boolean'))
  )
    return false;
  return (
    !!s &&
    typeof s.enabled === 'boolean' &&
    Number.isFinite(s.frontier) &&
    s.frontier >= 0 &&
    s.frontier <= 1300 &&
    (s.workRate === undefined ||
      (Number.isFinite(s.workRate) && s.workRate >= 0 && s.workRate <= 1)) &&
    (s.advance === undefined ||
      (Number.isFinite(s.advance) && s.advance >= s.frontier && s.advance <= 1300)) &&
    (!l ||
      (Number.isSafeInteger(l.sections) &&
        l.sections >= 0 &&
        l.sections <= 34 &&
        Number.isSafeInteger(l.built) &&
        l.built >= 0 &&
        l.built + l.sections <= 34 &&
        Number.isFinite(l.assembly) &&
        l.assembly >= 0 &&
        l.assembly <= 8 &&
        Array.isArray(l.parcels) &&
        l.parcels.length <= 16 &&
        l.parcels.reduce((n, p) => n + p.amount, 0) <= 16 &&
        l.parcels.every(
          (p) =>
            typeof p.item === 'string' &&
            Number.isSafeInteger(p.amount) &&
            p.amount > 0 &&
            p.amount <= MINE_HOPPER &&
            Number.isFinite(p.remaining) &&
            p.remaining >= 0 &&
            p.remaining <= 300
        )))
  );
}
function axes(plan: QuarryPlan) {
  const a = (plan.yaw * Math.PI) / 180;
  return { d: { x: Math.sin(a), z: Math.cos(a) }, r: { x: Math.cos(a), z: -Math.sin(a) } };
}
export function mineEntrance(plan: QuarryPlan) {
  const { d } = axes(plan);
  return Math.min(
    ...plan.opening.map((p) => (p.x - plan.base.x) * d.x + (p.z - plan.base.z) * d.z)
  );
}
export function mineCoilStart(plan: QuarryPlan) {
  return Math.max(30, mineEntrance(plan) + 29);
}
export function mineRouteLength(plan: QuarryPlan) {
  const depth = plan.mine?.depth ?? 12;
  if (plan.mine?.pattern !== 'spiral')
    return mineEntrance(plan) + (depth + (plan.mine?.portalRise ?? 0)) / 0.32;
  const start = mineCoilStart(plan),
    initialDepth = (start - mineEntrance(plan)) * 0.32 - (plan.mine?.portalRise ?? 0);
  return start + Math.max(0, depth - initialDepth) / MINE_GRADE;
}
export function mineAtDepth(plan: QuarryPlan | undefined, mine: MineState | undefined) {
  return !!plan?.mine && !!mine && mine.frontier >= mineRouteLength(plan) - 0.1;
}
/** A helical roadway; no saved per-metre waypoint array and no shortcut chords. */
export function minePathPoint(plan: QuarryPlan, distance: number): VolumePoint {
  const s = Math.max(0, Math.min(mineRouteLength(plan), distance)),
    { d, r } = axes(plan);
  let x = 0,
    z = s,
    depth =
      Math.max(0, s - mineEntrance(plan)) * 0.32 -
      (plan.mine?.portalRise ?? 0) * Math.min(1, s / Math.max(0.1, mineEntrance(plan)));
  const start = mineCoilStart(plan);
  if (plan.mine?.pattern === 'spiral' && s > start) {
    const a = (s - start) / MINE_RADIUS;
    x = MINE_RADIUS * (1 - Math.cos(a));
    z = start + MINE_RADIUS * Math.sin(a);
    depth =
      (start - mineEntrance(plan)) * 0.32 - (plan.mine?.portalRise ?? 0) + (s - start) * MINE_GRADE;
  }
  return {
    x: plan.base.x + d.x * z + r.x * x,
    y: plan.surfaceY - depth,
    z: plan.base.z + d.z * z + r.z * x,
  };
}
/** Select the turn near the current work elevation, rather than an upper floor. */
export function minePathDistance(plan: QuarryPlan, p: VolumePoint) {
  const { d, r } = axes(plan),
    dx = p.x - plan.base.x,
    dz = p.z - plan.base.z;
  const forward = dx * d.x + dz * d.z;
  const start = mineCoilStart(plan),
    initialDepth = (start - mineEntrance(plan)) * 0.32 - (plan.mine?.portalRise ?? 0);
  if (plan.mine?.pattern !== 'spiral' || plan.surfaceY - p.y < initialDepth - 0.1) return forward;
  const expected = Math.max(0, (plan.surfaceY - p.y - initialDepth) / MINE_GRADE / MINE_RADIUS);
  let a = Math.atan2(forward - start, MINE_RADIUS - (dx * r.x + dz * r.z));
  a += Math.round((expected - a) / (2 * Math.PI)) * 2 * Math.PI;
  return start + Math.max(0, a) * MINE_RADIUS;
}
export function minePathProjection(plan: QuarryPlan, p: { x: number; z: number }, near: number) {
  const { d, r } = axes(plan),
    dx = p.x - plan.base.x,
    dz = p.z - plan.base.z;
  const z = dx * d.x + dz * d.z,
    x = dx * r.x + dz * r.z,
    start = mineCoilStart(plan);
  if (plan.mine?.pattern !== 'spiral' || near + 8 < start)
    return { distance: z, lateral: Math.abs(x) };
  let a = Math.atan2(z - start, MINE_RADIUS - x);
  a += Math.round(((near - start) / MINE_RADIUS - a) / (2 * Math.PI)) * 2 * Math.PI;
  if (a < 0 && near < start + 1) return { distance: z, lateral: Math.abs(x) };
  return {
    distance: start + a * MINE_RADIUS,
    lateral: Math.abs(Math.hypot(x - MINE_RADIUS, z - start) - MINE_RADIUS),
  };
}
export function mineLanding(plan: QuarryPlan, frontier: number) {
  const start = mineCoilStart(plan);
  return frontier < start
    ? 0
    : start +
        Math.floor((frontier - start) / (2 * Math.PI * MINE_RADIUS)) * 2 * Math.PI * MINE_RADIUS;
}
/** Lift beside the inner edge of the roadway, on the service core's wall. */
export function mineLiftPoint(plan: QuarryPlan, depth: number): VolumePoint {
  const { r } = axes(plan),
    p = minePathPoint(plan, mineCoilStart(plan));
  return { x: p.x + r.x * 3.4, y: plan.surfaceY - depth, z: p.z + r.z * 3.4 };
}
export function mineSurfacePath(plan: QuarryPlan): VolumePoint[] {
  const { d, r } = axes(plan),
    start = mineCoilStart(plan),
    y = plan.surfaceY + 0.8;
  const points = [
    [3.4, start],
    [8, start],
    [8, 0],
    [0, 0],
  ].map(([x, z]) => ({
    x: plan.base.x + r.x * x + d.x * z,
    y,
    z: plan.base.z + r.z * x + d.z * z,
  }));
  points[points.length - 1].y = plan.surfaceY + 0.29;
  return points;
}
export function mineSurfaceLength(plan: QuarryPlan) {
  const p = mineSurfacePath(plan);
  return p
    .slice(1)
    .reduce((sum, q, i) => sum + Math.hypot(q.x - p[i].x, q.y - p[i].y, q.z - p[i].z), 0);
}
export function mineFeederPath(plan: QuarryPlan, lift?: MineLift): VolumePoint[] {
  if (!lift?.feeder) return mineSurfacePath(plan);
  const { d, r } = axes(plan);
  return lift.feeder.map((p) => ({
    x: plan.base.x + r.x * p.x + d.x * p.z,
    y: plan.surfaceY + p.y,
    z: plan.base.z + r.z * p.x + d.z * p.z,
  }));
}
export function mineFeederLength(plan: QuarryPlan, lift?: MineLift) {
  const p = mineFeederPath(plan, lift);
  return p
    .slice(1)
    .reduce((n, q, i) => n + Math.hypot(q.x - p[i].x, q.y - p[i].y, q.z - p[i].z), 0);
}
/** Leave native columns along the edges of a broad underground cavern. */
export function minePillar(plan: QuarryPlan, p: { x: number; z: number }, near: number) {
  if (plan.mine?.pattern !== 'ramp') return false;
  const q = minePathProjection(plan, p, near),
    depth = plan.surfaceY - minePathPoint(plan, q.distance).y;
  if (depth < 8.5) return false;
  const forward = (((q.distance % 12) + 12) % 12) - 6;
  return Math.hypot(q.lateral - 5.5, forward) < 1.8;
}
export function mineLiftCost(depth: number, headRise = 0) {
  const sections = Math.max(1, Math.ceil((depth + headRise) / MINE_SECTION));
  return { sections, cost: { Iron: sections * 2 + 8, Wire: sections + 4 } };
}
