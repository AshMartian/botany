import type { Point2 } from '../machines/Spatial';

export const MAX_CORNERS = 16;
export interface PolygonPad {
  shape: 'polygon';
  width: number;
  depth: number;
  /** Metres from the bounding-box centre, before rotation. */
  points: Point2[];
}

const turn = (a: Point2, b: Point2, c: Point2) =>
  (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
const next = (p: Point2[], i: number) => p[(i + 1) % p.length];
const eps = 1e-7;
export function signedArea(p: Point2[]) {
  // Relative coordinates keep the result stable after world-origin shifts.
  return p.reduce((area, q, i) => area + turn(p[0], q, next(p, i)), 0) / 2;
}

function segmentDistance(a: Point2, b: Point2, x: number, z: number) {
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a.x - dx * t, z - a.z - dz * t);
}

export function polygonDistance(points: Point2[], x: number, z: number) {
  let inside = false,
    best = Infinity;
  for (let i = 0; i < points.length; i++) {
    const a = points[i],
      b = next(points, i);
    if (a.z > z !== b.z > z && x < a.x + ((z - a.z) * (b.x - a.x)) / (b.z - a.z)) inside = !inside;
    best = Math.min(best, segmentDistance(a, b, x, z));
  }
  return inside ? -best : best;
}

function edgesMeet(a: Point2, b: Point2, c: Point2, d: Point2, clearance = 0) {
  if (turn(a, b, c) * turn(a, b, d) < 0 && turn(c, d, a) * turn(c, d, b) < 0) return true;
  return (
    Math.min(
      segmentDistance(a, b, c.x, c.z),
      segmentDistance(a, b, d.x, d.z),
      segmentDistance(c, d, a.x, a.z),
      segmentDistance(c, d, b.x, b.z)
    ) <=
    clearance + eps
  );
}

/** Test the actual outline, including reentrant corners. A utility run is an open path. */
export function touchesOutline(outline: Point2[], path: Point2[], clearance = 0, closed = true) {
  if (!path.length) return false;
  if (polygonDistance(outline, path[0].x, path[0].z) <= clearance) return true;
  if (closed && polygonDistance(path, outline[0].x, outline[0].z) <= clearance) return true;
  for (let i = 0; i < outline.length; i++)
    for (let j = 0; j < path.length - (closed ? 0 : 1); j++)
      if (edgesMeet(outline[i], next(outline, i), path[j], next(path, j), clearance)) return true;
  return false;
}

export function outlineIssue(p: Point2[], maxSpan = 18) {
  if (p.length < 3) return 'Tap the ground to mark at least three corners.';
  if (p.length > MAX_CORNERS) return 'Use up to 16 corners.';
  if (p.some((v) => !Number.isFinite(v?.x) || !Number.isFinite(v?.z)))
    return 'Choose valid terrain points.';
  for (const axis of ['x', 'z'] as const) {
    const coords = p.map((v) => v[axis]);
    if (Math.max(...coords) - Math.min(...coords) > maxSpan + eps)
      return `Keep the outline within ${maxSpan} × ${maxSpan} m.`;
  }
  for (let i = 0; i < p.length; i++) {
    const a = p[i],
      b = next(p, i);
    if (Math.hypot(a.x - b.x, a.z - b.z) < 0.5 - eps) return 'Space corners at least 0.5 m apart.';
    if (Math.abs(turn(a, b, next(p, i + 1))) < eps)
      return 'Move or remove the corner on a straight edge.';
    for (let j = i + 2; j < p.length; j++) {
      if (!i && j === p.length - 1) continue;
      if (edgesMeet(a, b, p[j], next(p, j)))
        return 'Edges cross. Drag a corner to untangle the outline.';
    }
  }
  return Math.abs(signedArea(p)) < 4 ? 'Enclose at least 4 m².' : '';
}

export function outlinePlan(points: Point2[]): { center: Point2; shape: PolygonPad } {
  const error = outlineIssue(points);
  if (error) throw new Error(error);
  const xs = points.map((p) => p.x),
    zs = points.map((p) => p.z);
  const width = Math.max(...xs) - Math.min(...xs),
    depth = Math.max(...zs) - Math.min(...zs);
  const center = { x: Math.min(...xs) + width / 2, z: Math.min(...zs) + depth / 2 };
  return {
    center,
    shape: {
      shape: 'polygon',
      width,
      depth,
      points: points.map((p) => ({ x: p.x - center.x, z: p.z - center.z })),
    },
  };
}

/** Ear clipping for a validated simple loop. Keep the player's original corner indices. */
export function padTriangles(points: Point2[]) {
  const remaining = points.map((_, i) => i);
  if (signedArea(points) < 0) remaining.reverse();
  const triangles: number[][] = [];
  while (remaining.length > 2) {
    const n = remaining.length;
    const ear = remaining.findIndex((b, i) => {
      const a = remaining[(i + n - 1) % n],
        c = remaining[(i + 1) % n];
      const A = points[a],
        B = points[b],
        C = points[c];
      return (
        turn(A, B, C) > eps &&
        !remaining.some(
          (j) =>
            j !== a &&
            j !== b &&
            j !== c &&
            turn(A, B, points[j]) >= -eps &&
            turn(B, C, points[j]) >= -eps &&
            turn(C, A, points[j]) >= -eps
        )
      );
    });
    if (ear < 0) throw new Error('Cannot triangulate foundation.');
    triangles.push([remaining[(ear + n - 1) % n], remaining[ear], remaining[(ear + 1) % n]]);
    remaining.splice(ear, 1);
  }
  return triangles;
}
