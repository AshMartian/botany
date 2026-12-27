import {
  outlinePlan,
  polygonDistance,
  signedArea,
  padTriangles,
  type PolygonPad,
} from './PadPolygon';
/** Shared geometry contract for paid foundations, earthworks and excavation supports. */
export type FoundationFootprint =
  | PolygonPad
  | {
      shape: 'round' | 'rectangle';
      width: number;
      depth: number;
    };
export const LEGACY_FOUNDATION: FoundationFootprint = { shape: 'round', width: 9, depth: 9 };
export const FOUNDATION_DECK_HEIGHT = 0.32;
export const FOUNDATION_RIM = 0.75;
export function normalizeFoundation(value?: FoundationFootprint): FoundationFootprint {
  if (value?.shape === 'polygon') return outlinePlan(value.points).shape;
  const dimension = (n: number) =>
    Number.isFinite(n) ? Math.max(4, Math.min(18, Math.round(n))) : 9;
  return {
    shape: value?.shape === 'rectangle' ? 'rectangle' : 'round',
    width: dimension(value?.width ?? 9),
    depth: dimension(value?.depth ?? 9),
  };
}
export function foundationArea(value?: FoundationFootprint): number {
  if (value?.shape === 'polygon') return Math.abs(signedArea(value.points));
  const f = normalizeFoundation(value);
  return f.width * f.depth * (f.shape === 'round' ? Math.PI / 4 : 1);
}
export function foundationRadius(value?: FoundationFootprint): number {
  if (value?.shape === 'polygon') return Math.max(...value.points.map((p) => Math.hypot(p.x, p.z)));
  const f = normalizeFoundation(value);
  return f.shape === 'rectangle'
    ? Math.hypot(f.width, f.depth) / 2
    : Math.max(f.width, f.depth) / 2;
}
export function foundationCost(
  base: Record<string, number>,
  value?: FoundationFootprint
): Record<string, number> {
  const area = foundationArea(value);
  const ratio = area / foundationArea();
  return Object.fromEntries(
    Object.entries(base).map(([key, n]) => [
      key,
      Math.max(1, Math.ceil((key === 'Concrete' ? area / 16 : n * ratio) - 1e-10)),
    ])
  );
}
export function rotationYaw(rotation?: { x: number; y: number; z: number; w: number }): number {
  return rotation
    ? Math.atan2(
        2 * (rotation.w * rotation.y + rotation.x * rotation.z),
        1 - 2 * (rotation.y ** 2 + rotation.x ** 2)
      )
    : 0;
}
/** Babylon yaw maps local +X toward world -Z. Negative distance is inside.
 * Ellipse distances conservatively underestimate clearance, protecting supports. */
export function foundationDistance(
  value: FoundationFootprint | undefined,
  dx: number,
  dz: number,
  yaw = 0
): number {
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  if (value?.shape === 'polygon')
    return polygonDistance(value.points, dx * c - dz * s, dx * s + dz * c);
  const f = normalizeFoundation(value);
  const x = Math.abs(dx * c - dz * s),
    z = Math.abs(dx * s + dz * c);
  const a = f.width / 2,
    b = f.depth / 2;
  if (f.shape === 'round') {
    if (a === b) return Math.hypot(x, z) - a;
    // Distance to a fine inscribed curve keeps the blend skirt in metres even
    // on long narrow ellipses. First-quadrant symmetry bounds this to16edges.
    let minimum = Infinity;
    for (let i = 0; i < 16; i++) {
      const t = (i * Math.PI) / 32,
        next = ((i + 1) * Math.PI) / 32;
      const px = a * Math.cos(t),
        pz = b * Math.sin(t),
        vx = a * Math.cos(next) - px,
        vz = b * Math.sin(next) - pz;
      const along = Math.max(0, Math.min(1, ((x - px) * vx + (z - pz) * vz) / (vx * vx + vz * vz)));
      minimum = Math.min(minimum, Math.hypot(x - px - along * vx, z - pz - along * vz));
    }
    return minimum * (Math.hypot(x / a, z / b) <= 1 ? -1 : 1);
  }
  const qx = x - a,
    qz = z - b;
  return Math.hypot(Math.max(0, qx), Math.max(0, qz)) + Math.min(Math.max(qx, qz), 0);
}
export function foundationContains(
  value: FoundationFootprint | undefined,
  dx: number,
  dz: number,
  yaw = 0,
  margin = 0
): boolean {
  return foundationDistance(value, dx, dz, yaw) <= margin;
}
/** Clamp a circular module inside the usable deck, never allowing an overhang. */
export function foundationSnap(
  value: FoundationFootprint | undefined,
  dx: number,
  dz: number,
  yaw: number,
  radius: number
): { x: number; z: number } | undefined {
  const required = radius + FOUNDATION_RIM;
  if (foundationDistance(value, dx, dz, yaw) <= -required) return { x: dx, z: dz };
  // The bounding centre may sit in a notch. Never teleport a module across it.
  if (value?.shape === 'polygon' || foundationDistance(value, 0, 0, yaw) > -required) return;
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2;
    if (foundationDistance(value, dx * mid, dz * mid, yaw) <= -required) lo = mid;
    else hi = mid;
  }
  return { x: dx * lo, z: dz * lo };
}
/** Conservative convex polygons: ellipse vertices are expanded to circumscribe its curve. */
export function footprintPolygon(
  value: FoundationFootprint,
  x: number,
  z: number,
  yaw = 0,
  margin = 0
): { x: number; z: number }[] {
  if (value.shape === 'polygon')
    return value.points.map((p) => ({
      x: x + p.x * Math.cos(yaw) + p.z * Math.sin(yaw),
      z: z - p.x * Math.sin(yaw) + p.z * Math.cos(yaw),
    }));
  const f = value,
    count = f.shape === 'rectangle' ? 4 : 64;
  const scale = f.shape === 'round' ? 1 / Math.cos(Math.PI / count) : Math.SQRT2;
  const a = (f.width / 2 + margin) * scale,
    b = (f.depth / 2 + margin) * scale;
  return Array.from({ length: count }, (_, i) => {
    const angle = (2 * Math.PI * (i + (f.shape === 'rectangle' ? 0.5 : 0))) / count;
    const u = a * Math.cos(angle),
      v = b * Math.sin(angle);
    return {
      x: x + u * Math.cos(yaw) + v * Math.sin(yaw),
      z: z - u * Math.sin(yaw) + v * Math.cos(yaw),
    };
  });
}
export function footprintsOverlap(
  a: { x: number; z: number }[],
  b: { x: number; z: number }[]
): boolean {
  for (const p of [a, b])
    for (let i = 0; i < p.length; i++) {
      const next = p[(i + 1) % p.length],
        axis = { x: next.z - p[i].z, z: p[i].x - next.x };
      const ap = a.map((v) => v.x * axis.x + v.z * axis.z),
        bp = b.map((v) => v.x * axis.x + v.z * axis.z);
      if (Math.max(...ap) <= Math.min(...bp) || Math.max(...bp) <= Math.min(...ap)) return false;
    }
  return true;
}
/** Durable supporting piers for volumetric excavation: four corners or eight rim points.
 * Coordinates are relative to the pad centre, already rotated into world axes. */
export function foundationFootings(
  value?: FoundationFootprint,
  yaw = 0
): { x: number; z: number }[] {
  const f = normalizeFoundation(value),
    inset = 0.35;
  if (f.shape === 'polygon') {
    const triangles = padTriangles(f.points);
    return f.points.map((v, i) => {
      // Step toward an incident triangle so even a reflex corner has a pier inside the slab.
      const face = triangles.find((t) => t.includes(i));
      if (!face) throw new Error('Missing corner support');
      const dx = face.reduce((n, j) => n + f.points[j].x - v.x, 0) / 3;
      const dz = face.reduce((n, j) => n + f.points[j].z - v.z, 0) / 3;
      const t = Math.min(1, inset / Math.hypot(dx, dz)),
        x = v.x + dx * t,
        z = v.z + dz * t;
      return {
        x: x * Math.cos(yaw) + z * Math.sin(yaw),
        z: -x * Math.sin(yaw) + z * Math.cos(yaw),
      };
    });
  }
  const points =
    f.shape === 'rectangle'
      ? [
          [-f.width / 2 + inset, -f.depth / 2 + inset],
          [f.width / 2 - inset, -f.depth / 2 + inset],
          [f.width / 2 - inset, f.depth / 2 - inset],
          [-f.width / 2 + inset, f.depth / 2 - inset],
        ]
      : Array.from({ length: 8 }, (_, i) => [
          (f.width / 2 - inset) * Math.cos((i * Math.PI) / 4),
          (f.depth / 2 - inset) * Math.sin((i * Math.PI) / 4),
        ]);
  return points.map(([x, z]) => ({
    x: x * Math.cos(yaw) + z * Math.sin(yaw),
    z: -x * Math.sin(yaw) + z * Math.cos(yaw),
  }));
}
