import {
  MINE_RADIUS,
  mineCoilStart,
  minePathPoint,
  mineRouteLength,
} from '@/models/terrain/MinePath';
import type { QuarryPlan } from '@/models/terrain/QuarryPlan';
import type { Pixel } from './DroneLabels';

/** Surface footprint of an authored plan. Deeper spiral turns retrace the first one. */
export function quarryGeometry(plan: QuarryPlan) {
  const surface = ({ x, z }: { x: number; z: number }) => ({ x, z, y: plan.surfaceY });
  const opening = plan.opening.map(surface);
  const route = [];
  if (plan.mine) {
    const length = mineRouteLength(plan);
    const end =
      plan.mine.pattern === 'spiral'
        ? Math.min(length, mineCoilStart(plan) + 2 * Math.PI * MINE_RADIUS)
        : length;
    route.push(surface(plan.base));
    if (plan.mine.pattern === 'spiral') {
      for (let s = mineCoilStart(plan); s < end; s += 4)
        route.push(surface(minePathPoint(plan, s)));
    }
    route.push(surface(minePathPoint(plan, end)));
  }
  return { opening, route };
}

// Let the SVG clip offscreen coordinates. Never close a polygon across missing vertices.
export function projectedPoints<T>(vertices: T[], project: (point: T) => Pixel | undefined) {
  const points = [];
  for (const vertex of vertices) {
    const p = project(vertex);
    if (!p) return '';
    points.push(`${p.x},${p.y}`);
  }
  return points.join(' ');
}

export function orderMarkers<T>(
  queue: readonly T[],
  width: number,
  height: number,
  project: (item: T) => Pixel | undefined
) {
  const limit = width < 600 ? 4 : 8;
  const markers: (Pixel & { item: T; rank: number })[] = [];
  for (const [i, item] of queue.entries()) {
    const p = project(item);
    if (!p || p.x < 16 || p.x > width - 16 || p.y < 12 || p.y > height - 12) continue;
    if (markers.some((m) => Math.abs(m.x - p.x) < 36 && Math.abs(m.y - p.y) < 28)) continue;
    markers.push({ item, rank: i + 1, x: p.x, y: p.y });
    if (markers.length === limit) break;
  }
  return markers;
}
