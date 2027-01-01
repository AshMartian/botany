import { outlineIssue, polygonDistance, signedArea } from '../building/PadPolygon';
import type { Point2 } from '../machines/Spatial';
import {
  geologyPoint,
  registrationInChart,
  validGeologyRegistration,
  type GeologyRegistration,
} from './GeologyRegistration';
import { frameHeadingDelta, PLANET_WIDTH, type TerrainChart } from './PlanetTopology';
import type { VolumePoint, VolumeBrush } from './VolumeTypes';
import { BACKHOE_RADIUS, BACKHOE_REACH, type BackhoeStroke } from './BackhoeWorkPlan';
import {
  minePathPoint,
  mineEntrance,
  minePathDistance,
  minePathProjection,
  mineRouteLength,
  minePillar,
  MINE_WIDTH,
  validMineSettings,
  type MineSettings,
} from './MinePath';

export const QUARRY_WORK_CLEARANCE = 7.2;
export const QUARRY_GRID = 0.85;
export const QUARRY_LAYER = 0.5;
export const QUARRY_RAMP_GRADE = 0.32;
export const QUARRY_SIDE_GRADE = 0.8;
export const QUARRY_MAX_SPAN = 48;
export interface QuarryPlan {
  version: 1;
  id: string;
  frame: TerrainChart;
  registration: GeologyRegistration;
  base: VolumePoint;
  opening: Point2[];
  surfaceY: number;
  yaw: number;
  stageDepth: number;
  mine?: MineSettings;
}
export interface QuarryStroke extends BackhoeStroke {
  floorY: number;
  drag: VolumePoint;
  floorSlope: Point2;
  quarryColumn: true;
}
export function quarryPlanIssue(plan: QuarryPlan): string {
  if (
    !plan ||
    plan.version !== 1 ||
    typeof plan.id !== 'string' ||
    !plan.id ||
    plan.id.length > 80 ||
    !['raster', 'north', 'south'].includes(plan.frame) ||
    !validGeologyRegistration(plan.registration) ||
    !plan.base ||
    ![plan.base.x, plan.base.y, plan.base.z, plan.surfaceY, plan.yaw, plan.stageDepth].every(
      Number.isFinite
    ) ||
    Math.abs(plan.base.x) > 1e9 ||
    Math.abs(plan.base.z) > 1e9 ||
    Math.abs(plan.base.y) > 1e6 ||
    plan.yaw < 0 ||
    plan.yaw >= 360 ||
    plan.stageDepth < 1 ||
    plan.stageDepth > 12 ||
    !Array.isArray(plan.opening)
  )
    return 'Choose a valid quarry plan.';
  const issue = outlineIssue(plan.opening, QUARRY_MAX_SPAN);
  if (issue) return issue;
  if (plan.mine) {
    if (!validMineSettings(plan.mine))
      return 'Choose a mine pattern and depth between 12 and 120 m.';
    const length = mineRouteLength(plan);
    if (mineEntrance(plan) < 3 - 1e-5) return 'Place the mine entrance at least 3 m ahead of home.';
    if (!Number.isFinite(length) || length <= 0)
      return 'Choose a stopping depth below the mine entrance.';
    for (let s = 0; s <= length + 0.1; s += Math.min(2, length)) {
      const p = minePathPoint(plan, s);
      if (Math.hypot(p.x - plan.base.x, p.z - plan.base.z) + MINE_WIDTH / 2 > 64)
        return 'Mine exceeds the 64 m work radius · reduce depth or choose a spiral.';
    }
  }
  if (plan.opening.some((p) => Math.hypot(p.x - plan.base.x, p.z - plan.base.z) > 64))
    return 'Keep the opening within 64 m of the base.';
  const center = quarryCenter(plan.opening),
    direction = quarryDirection(plan);
  if ((center.x - plan.base.x) * direction.x + (center.z - plan.base.z) * direction.z < 3)
    return 'Place the opening ahead of the base.';
  return '';
}
export function quarryCenter(points: readonly Point2[]): Point2 {
  return {
    x: points.reduce((s, p) => s + p.x, 0) / points.length,
    z: points.reduce((s, p) => s + p.z, 0) / points.length,
  };
}
export function quarryDirection(plan: Pick<QuarryPlan, 'yaw'>): Point2 {
  const yaw = (plan.yaw * Math.PI) / 180;
  return { x: Math.sin(yaw), z: Math.cos(yaw) };
}
export function quarryInFrame(
  plan: QuarryPlan,
  frame: TerrainChart,
  targetSurfaceY?: number,
  reference?: Point2
): QuarryPlan {
  const shifted = (q: QuarryPlan) => {
    const dx =
      frame === 'raster' && reference
        ? Math.round((reference.x - q.base.x) / PLANET_WIDTH) * PLANET_WIDTH
        : 0;
    return dx
      ? {
          ...q,
          base: { ...q.base, x: q.base.x + dx },
          opening: q.opening.map((p) => ({ ...p, x: p.x + dx })),
          registration: {
            ...q.registration,
            origin: { ...q.registration.origin, x: q.registration.origin.x + dx },
          },
        }
      : q;
  };
  if (plan.frame === frame) return shifted(plan);
  const point = (p: Point2 & { y?: number }) =>
    geologyPoint({ x: p.x, y: p.y ?? plan.surfaceY, z: p.z }, plan, frame, targetSurfaceY);
  const base = point(plan.base);
  return shifted({
    ...plan,
    frame,
    registration: registrationInChart(plan.registration, frame, targetSurfaceY ?? plan.surfaceY),
    base,
    opening: plan.opening.map(point),
    surfaceY: point(plan.base).y + plan.surfaceY - plan.base.y,
    yaw:
      (((plan.yaw +
        (frameHeadingDelta(plan.frame, frame, plan.registration.geographic) * 180) / Math.PI) %
        360) +
        360) %
      360,
  });
}
export function quarryWorkKey(plan: QuarryPlan, source: VolumePoint) {
  return `quarry-v1:${plan.id}:${plan.frame}:${source.x.toFixed(3)}:${source.y.toFixed(3)}:${source.z.toFixed(3)}`;
}
function along(plan: QuarryPlan, p: Point2) {
  const d = quarryDirection(plan);
  return (p.x - plan.base.x) * d.x + (p.z - plan.base.z) * d.z;
}
/** The surface lip is fixed. Once below ground, the forward work envelope widens
 * below a retained cover; the original base and approach are never a back-dig target. */
export function quarryFloor(plan: QuarryPlan, source: VolumePoint, p: Point2): number | undefined {
  if (plan.mine) {
    const near = minePathDistance(plan, source),
      q = minePathProjection(plan, p, near);
    if (minePillar(plan, p, near)) return;
    const width = plan.mine.pattern === 'spiral' ? MINE_WIDTH / 2 : 7.7;
    if (
      q.distance < Math.max(minePathDistance(plan, source) + 2.7, 0) ||
      q.distance > mineRouteLength(plan) ||
      q.lateral > width - BACKHOE_RADIUS
    )
      return;
    const floor = minePathPoint(plan, q.distance).y;
    const edge = polygonDistance(plan.opening, p.x, p.z);
    // A ramp must enter through the opening before it can pass under retained cover.
    if (edge > -BACKHOE_RADIUS && plan.surfaceY - floor < QUARRY_WORK_CLEARANCE + 1.25) return;
    return floor;
  }
  const distance = polygonDistance(plan.opening, p.x, p.z),
    forward = along(plan, p);
  const entrance = Math.min(...plan.opening.map((p) => along(plan, p)));
  if (forward < entrance + BACKHOE_RADIUS) return;
  const underground = source.y < plan.surfaceY - 0.75;
  const target = Math.min(plan.surfaceY - plan.stageDepth, source.y - plan.stageDepth);
  if (!underground) {
    const depth = Math.min(
      plan.surfaceY - target,
      (-distance - BACKHOE_RADIUS) * QUARRY_SIDE_GRADE,
      (forward - entrance - BACKHOE_RADIUS) * QUARRY_RAMP_GRADE
    );
    return depth > 0.05 ? plan.surfaceY - depth : undefined;
  }
  if (forward < along(plan, source) + 2.7) return;
  return Math.max(target, source.y - (forward - along(plan, source)) * QUARRY_RAMP_GRADE);
}
export function quarryCeiling(plan: QuarryPlan, p: Point2, native: number) {
  const distance = polygonDistance(plan.opening, p.x, p.z);
  return distance <= -BACKHOE_RADIUS ? native + 0.65 : Math.min(native, plan.surfaceY) - 1.25;
}
/** Fixed metric lattice, independent of engine origin and the relocated chassis. */
export function quarryCells(plan: QuarryPlan, source: VolumePoint): Point2[] {
  if (plan.mine) {
    const s = minePathDistance(plan, source),
      a = minePathPoint(plan, s),
      b = minePathPoint(plan, s + 0.1);
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const d = { x: (b.x - a.x) / length, z: (b.z - a.z) / length },
      right = { x: d.z, z: -d.x };
    const width = plan.mine.pattern === 'spiral' ? MINE_WIDTH / 2 : 7.7;
    const cells: Point2[] = [];
    for (let j = 3; j <= 9; j++)
      for (let i = -Math.floor(width / QUARRY_GRID); i <= Math.floor(width / QUARRY_GRID); i++)
        cells.push({
          x: source.x + d.x * j * QUARRY_GRID + right.x * i * QUARRY_GRID,
          z: source.z + d.z * j * QUARRY_GRID + right.z * i * QUARRY_GRID,
        });
    return cells;
  }
  const d = quarryDirection(plan),
    right = { x: d.z, z: -d.x };
  const x = (source.x - plan.base.x) * right.x + (source.z - plan.base.z) * right.z,
    z = along(plan, source);
  const points: Point2[] = [];
  for (let j = Math.ceil((z + 2.8) / QUARRY_GRID); j <= Math.floor((z + 8) / QUARRY_GRID); j++)
    for (let i = Math.ceil((x - 7.7) / QUARRY_GRID); i <= Math.floor((x + 7.7) / QUARRY_GRID); i++)
      points.push({
        x: plan.base.x + right.x * i * QUARRY_GRID + d.x * j * QUARRY_GRID,
        z: plan.base.z + right.z * i * QUARRY_GRID + d.z * j * QUARRY_GRID,
      });
  return points.sort(
    (a, b) =>
      along(plan, a) - along(plan, b) ||
      Math.hypot(a.x - source.x, a.z - source.z) - Math.hypot(b.x - source.x, b.z - source.z)
  );
}
export function quarryLayers(plan: QuarryPlan, source: VolumePoint) {
  return Math.ceil((plan.stageDepth + 3) / QUARRY_LAYER);
}
export function quarryStrokeCount(plan: QuarryPlan, source: VolumePoint) {
  return quarryCells(plan, source).length * quarryLayers(plan, source);
}
export function quarryStroke(
  plan: QuarryPlan,
  source: VolumePoint,
  ordinal: number,
  native: number,
  cells = quarryCells(plan, source),
  step?: { floor: number; previous: number }
): QuarryStroke | undefined {
  if (
    !Number.isSafeInteger(ordinal) ||
    ordinal < 0 ||
    ordinal >= cells.length * quarryLayers(plan, source)
  )
    return;
  const p = cells[ordinal % cells.length],
    layer = Math.floor(ordinal / cells.length);
  const target = quarryFloor(plan, source, p);
  if (target === undefined) return;
  const start = Math.min(native, source.y + QUARRY_WORK_CLEARANCE, quarryCeiling(plan, p, native));
  const previous = step?.previous ?? start - layer * QUARRY_LAYER;
  if (previous <= target + 1e-6) return;
  const floorY = Math.max(target, step?.floor ?? start - (layer + 1) * QUARRY_LAYER);
  const ceiling = Math.min(
    quarryCeiling(plan, p, native),
    plan.mine ? target + QUARRY_WORK_CLEARANCE + 0.2 : Infinity
  );
  if (
    polygonDistance(plan.opening, p.x, p.z) > -BACKHOE_RADIUS &&
    ceiling - target < QUARRY_WORK_CLEARANCE
  )
    return;
  const top = Math.min(floorY + 1.1, ceiling);
  if (top <= floorY + 0.01) return;
  const slope = (axis: 'x' | 'z') => {
    const a = { ...p, [axis]: p[axis] - 0.05 },
      b = { ...p, [axis]: p[axis] + 0.05 };
    return Math.max(
      -1.4,
      Math.min(
        1.4,
        ((quarryFloor(plan, source, b) ?? target) - (quarryFloor(plan, source, a) ?? target)) / 0.1
      )
    );
  };
  const floorSlope = { x: slope('x'), z: slope('z') },
    center = { x: p.x, y: (floorY + top) / 2, z: p.z },
    direction = quarryDirection(plan);
  const reach =
    Math.hypot(center.x - source.x, center.y - source.y - 1.2, center.z - source.z) +
    0.55 +
    BACKHOE_RADIUS;
  return {
    center,
    axis: { x: 0, y: (top - floorY) / 2, z: 0 },
    radius: BACKHOE_RADIUS,
    depth: plan.surfaceY - floorY,
    floorY,
    floorSlope,
    quarryColumn: true,
    drag: { x: direction.x * 0.3, y: 0, z: direction.z * 0.3 },
    reachable: reach <= BACKHOE_REACH,
  };
}
/** Stable, top-down work list. Filtering geometric air candidates here avoids
 * charging many idle cycles after a short sloped bench has finished. */
export function quarryWorkStrokes(
  plan: QuarryPlan,
  source: VolumePoint,
  surface: (p: Point2) => number | undefined
): QuarryStroke[] | undefined {
  const cells = quarryCells(plan, source),
    heights: (number | undefined)[] = [];
  for (const p of cells) {
    if (quarryFloor(plan, source, p) === undefined) {
      heights.push(undefined);
      continue;
    }
    let top = surface(p);
    if (top === undefined) return;
    if (polygonDistance(plan.opening, p.x, p.z) > -BACKHOE_RADIUS)
      for (let i = 0; i < 8; i++) {
        const q = surface({
          x: p.x + Math.sin((i * Math.PI) / 4) * BACKHOE_RADIUS,
          z: p.z + Math.cos((i * Math.PI) / 4) * BACKHOE_RADIUS,
        });
        if (q === undefined) return;
        top = Math.min(top, q);
      }
    heights.push(top);
  }
  const result: { stroke: QuarryStroke; layer: number; cell: number }[] = [];
  for (let cell = 0; cell < cells.length; cell++) {
    const native = heights[cell];
    if (native === undefined) continue;
    const p = cells[cell],
      target = quarryFloor(plan, source, p)!;
    let previous = Math.min(
      native,
      source.y + QUARRY_WORK_CLEARANCE,
      quarryCeiling(plan, p, native),
      plan.mine ? target + QUARRY_WORK_CLEARANCE + 0.2 : Infinity
    );
    for (let layer = 0; layer < 40 && previous > target + 1e-6; layer++) {
      let floor = Math.max(target, previous - QUARRY_LAYER);
      const boundary =
        plan.surfaceY - (Math.floor((plan.surfaceY - previous + 1e-6) / 10) + 1) * 10;
      if (previous > boundary + 1e-6 && floor < boundary) floor = boundary;
      const stroke = quarryStroke(plan, source, cell, native, cells, { floor, previous });
      if (stroke?.reachable) result.push({ stroke, layer, cell });
      previous = floor;
    }
  }
  return result.sort((a, b) => a.layer - b.layer || a.cell - b.cell).map((entry) => entry.stroke);
}

/** Vertical ray through a sphere or finite cylinder, for lightweight yield quotes. */
export function cutInterval(cut: VolumeBrush, p: Point2): [number, number] | undefined {
  if (cut.quarryColumn && cut.axis) {
    const dx = p.x - cut.center.x,
      dz = p.z - cut.center.z;
    if (dx * dx + dz * dz > cut.radius ** 2) return;
    const slope = cut.floorSlope ?? { x: 0, z: 0 };
    return [cut.center.y - cut.axis.y + slope.x * dx + slope.z * dz, cut.center.y + cut.axis.y];
  }
  const dx = p.x - cut.center.x,
    dz = p.z - cut.center.z,
    axis = cut.axis;
  if (!axis) {
    const h = cut.radius ** 2 - dx * dx - dz * dz;
    return h > 0 ? [cut.center.y - Math.sqrt(h), cut.center.y + Math.sqrt(h)] : undefined;
  }
  const length = Math.hypot(axis.x, axis.y, axis.z),
    ux = axis.x / length,
    uy = axis.y / length,
    uz = axis.z / length;
  const dot = dx * ux + dz * uz,
    A = 1 - uy * uy,
    B = -2 * uy * dot,
    C = dx * dx + dz * dz - dot * dot - cut.radius ** 2;
  let low = -Infinity,
    high = Infinity;
  if (A < 1e-10) {
    if (C > 0) return;
  } else {
    const disc = B * B - 4 * A * C;
    if (disc < 0) return;
    low = (-B - Math.sqrt(disc)) / (2 * A);
    high = (-B + Math.sqrt(disc)) / (2 * A);
  }
  if (Math.abs(uy) < 1e-10) {
    if (Math.abs(dot) > length) return;
  } else {
    const a = (-length - dot) / uy,
      b = (length - dot) / uy;
    low = Math.max(low, Math.min(a, b));
    high = Math.min(high, Math.max(a, b));
  }
  if (low >= high) return;
  return [low + cut.center.y, high + cut.center.y];
}
export function quarryArea(plan: QuarryPlan) {
  return Math.abs(signedArea(plan.opening));
}
