import type { Point2 } from '../machines/Spatial';

// Trim at the first crossing of the fruiting body's skirt, including runs
// with intermediate bends inside the footprint. Use the same point for the pore.
export function trimLivingPort(points: (Point2 & { y?: number })[], radius = 7.32) {
  const center = points[0];
  for (let i = 1; i < points.length; i++) {
    const b = points[i];
    if (Math.hypot(b.x - center.x, b.z - center.z) < radius) continue;
    const a = points[i - 1],
      dx = b.x - a.x,
      dz = b.z - a.z;
    const x = a.x - center.x,
      z = a.z - center.z;
    const len = dx * dx + dz * dz,
      dot = dx * x + dz * z;
    if (!len) continue;
    const t = (Math.sqrt(dot * dot + len * (radius * radius - x * x - z * z)) - dot) / len;
    const p = {
      x: a.x + t * dx,
      z: a.z + t * dz,
      ...(a.y !== undefined && b.y !== undefined ? { y: a.y + t * (b.y - a.y) } : {}),
    };
    points.splice(0, i + (t > 0.999 ? 1 : 0), p);
    return Math.atan2(p.x - center.x, p.z - center.z);
  }
}
