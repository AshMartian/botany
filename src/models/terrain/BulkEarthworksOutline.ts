import { signedArea } from '@/models/building/PadPolygon';
import type { EarthworkPoint } from './BulkEarthworksTypes';
const eps = 1e-7;
const turn = (a: EarthworkPoint, b: EarthworkPoint, c: EarthworkPoint) =>
  (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
const on = (a: EarthworkPoint, b: EarthworkPoint, c: EarthworkPoint) =>
  Math.abs(turn(a, b, c)) <= eps &&
  c.x >= Math.min(a.x, b.x) - eps &&
  c.x <= Math.max(a.x, b.x) + eps &&
  c.z >= Math.min(a.z, b.z) - eps &&
  c.z <= Math.max(a.z, b.z) + eps;
function cross(a: EarthworkPoint, b: EarthworkPoint, c: EarthworkPoint, d: EarthworkPoint) {
  return (
    (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) ||
    on(a, b, c) ||
    on(a, b, d) ||
    on(c, d, a) ||
    on(c, d, b)
  );
}
/** Natural terrain geometry only. Authority reach/loading/work budgets are checked separately. */
export function bulkOutlineIssue(points: readonly EarthworkPoint[]): string {
  if (!Array.isArray(points) || points.length < 3) return 'Mark at least three corners.';
  if (points.length > 16) return 'Use up to 16 corners.';
  if (points.some((p) => !Number.isFinite(p?.x) || !Number.isFinite(p?.z)))
    return 'Choose finite terrain points.';
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = points[(i + 1) % points.length];
    if (Math.hypot(a.x - b.x, a.z - b.z) < 0.5 - eps) return 'Space corners at least 0.5 m apart.';
    if (Math.abs(turn(a, b, points[(i + 2) % points.length])) < eps)
      return 'Move or remove a corner on a straight edge.';
    for (let j = i + 2; j < points.length; j++) {
      if (i === 0 && j === points.length - 1) continue;
      if (cross(a, b, points[j], points[(j + 1) % points.length]))
        return 'Edges cross. Untangle the outline.';
    }
  }
  return Math.abs(signedArea([...points])) < 4 ? 'Enclose at least 4 m².' : '';
}
