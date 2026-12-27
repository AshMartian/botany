import type { Point2 } from '../machines/Spatial';

// Outside dimensions in metres, including the saddle, return cable and clamp.
// Couplings sit at the building itself and share its exclusion zone.
export const runs = {
  wire: { rise: 0.145, radius: 0.076, foot: 0.148, clamp: 0.131, width: 0.162 },
  pipe: { rise: 0.245, radius: 0.12, foot: 0.19, clamp: 0.163, width: 0.19 },
} as const;
export const runClearance = { wire: runs.wire.width, pipe: runs.pipe.width, belt: 0.45 };

// Tangent arcs keep the deck and both guardrails concentric. Limit each
// setback to half a leg so adjacent bends never reverse their shared span.
// Short hairpins use a transfer disc instead of an inverted inner rail.
export function roundedPath(anchors: Point2[], maxRadius: number, minRadius: number): Point2[] {
  const points = anchors.filter(
    (p, i) => !i || Math.hypot(p.x - anchors[i - 1].x, p.z - anchors[i - 1].z) >= 1e-5
  );
  if (points.length < 3) return points;
  const path = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = points[i - 1],
      b = points[i],
      c = points[i + 1];
    const before = Math.hypot(b.x - a.x, b.z - a.z),
      after = Math.hypot(c.x - b.x, c.z - b.z);
    if (before < 1e-5 || after < 1e-5) continue;
    const x = (b.x - a.x) / before,
      z = (b.z - a.z) / before;
    const dx = (c.x - b.x) / after,
      dz = (c.z - b.z) / after;
    const angle = Math.atan2(x * dz - z * dx, x * dx + z * dz);
    const tangent = Math.tan(Math.abs(angle) / 2);
    const radius = Math.min(maxRadius, (Math.min(before, after) * 0.47) / tangent);
    if (Math.abs(angle) < 0.02 || radius < minRadius) {
      path.push(b);
      continue;
    }
    const startX = b.x - x * radius * tangent,
      startZ = b.z - z * radius * tangent;
    const sign = Math.sign(angle);
    const count = Math.max(2, Math.ceil(Math.abs(angle) / 0.15));
    for (let j = 0; j <= count; j++) {
      const turn = (angle * j) / count;
      const f = sign * radius * Math.sin(turn),
        r = sign * radius * (1 - Math.cos(turn));
      path.push({ x: startX + x * f - z * r, z: startZ + z * f + x * r });
    }
  }
  path.push(points[points.length - 1]);
  return path;
}

export function runPath(kind: 'belt' | 'wire' | 'pipe', points: Point2[]) {
  if (kind === 'belt') return roundedPath(points, 1.35, 0.55);
  return kind === 'pipe' ? roundedPath(points, 0.78, 0.18) : roundedPath(points, 0.58, 0.11);
}
