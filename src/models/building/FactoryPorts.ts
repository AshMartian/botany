import type { ProductionSite } from '../machines/Production';
import type { Point2 } from '../machines/Spatial';
import { floorExtension, type FactoryExpansion } from './FactoryLayout';

// A route's paid distance is measured between anchors. Trim only its visible
// geometry and marker path. Discard bends inside the building before clipping
// the last inside leg against the rotated shell.
export function trimFactoryPort(
  points: (Point2 & { y?: number })[],
  factory: ProductionSite,
  expanded: FactoryExpansion = false
) {
  const q = factory.rotation;
  const yaw = q ? Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z)) : 0;
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  const width = 6.3 + floorExtension(expanded),
    depth = 5.32;
  const local = (p: Point2) => {
    const x = p.x - factory.position.x,
      z = p.z - factory.position.z;
    return { x: cos * x - sin * z, z: sin * x + cos * z };
  };
  function exit(lo: number, hi: number, limit: number) {
    if (Math.abs(hi) <= limit) return 1;
    return (Math.sign(hi) * limit - lo) / (hi - lo);
  }
  for (let i = 1; i < points.length; i++) {
    const b = local(points[i]);
    if (Math.abs(b.x) <= width && Math.abs(b.z) <= depth) continue;
    const a = local(points[i - 1]);
    const t = Math.min(exit(a.x, b.x, width), exit(a.z, b.z, depth));
    const start = points[i - 1],
      end = points[i];
    points.splice(0, i, {
      x: start.x + t * (end.x - start.x),
      z: start.z + t * (end.z - start.z),
      ...(start.y !== undefined && end.y !== undefined
        ? { y: start.y + t * (end.y - start.y) }
        : {}),
    });
    return;
  }
  points.length = 0;
}
