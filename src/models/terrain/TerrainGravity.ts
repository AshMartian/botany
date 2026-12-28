import type { VolumeMeshData } from './VolumeTypes';

type Point = { x: number; z: number };
type Face = { p: Point[]; y: number[]; minX: number; maxX: number; minZ: number; maxZ: number };
function faces(mesh: VolumeMeshData, upward: boolean): Face[] {
  const result: Face[] = [],
    p = mesh.positions;
  for (let i = 0; i < mesh.indices.length; i += 3) {
    const ids = [mesh.indices[i], mesh.indices[i + 1], mesh.indices[i + 2]].map((v) => v * 3);
    // VolumeMeshData has Babylon's clockwise winding.
    const [a, b, c] = ids;
    const area = (p[b] - p[a]) * (p[c + 2] - p[a + 2]) - (p[b + 2] - p[a + 2]) * (p[c] - p[a]);
    if (upward ? area <= 1e-10 : area >= -1e-10) continue;
    const points = ids.map((v) => ({ x: p[v], z: p[v + 2] }));
    result.push({
      p: points,
      y: ids.map((v) => p[v + 1]),
      minX: Math.min(...points.map((v) => v.x)),
      maxX: Math.max(...points.map((v) => v.x)),
      minZ: Math.min(...points.map((v) => v.z)),
      maxZ: Math.max(...points.map((v) => v.z)),
    });
  }
  return result;
}
function cross(a: Point, b: Point, c: Point) {
  return (b.x - a.x) * (c.z - a.z) - (b.z - a.z) * (c.x - a.x);
}
function overlap(a: Point[], b: Point[]): Point[] {
  let poly = a;
  const sign = Math.sign(cross(b[0], b[1], b[2]));
  for (let i = 0; i < 3 && poly.length; i++) {
    const p = b[i],
      q = b[(i + 1) % 3],
      next: Point[] = [];
    for (let j = 0; j < poly.length; j++) {
      const u = poly[j],
        v = poly[(j + 1) % poly.length],
        du = sign * cross(p, q, u),
        dv = sign * cross(p, q, v);
      if (du >= -1e-9) next.push(u);
      if (du < 0 !== dv < 0) {
        const t = du / (du - dv);
        next.push({ x: u.x + (v.x - u.x) * t, z: u.z + (v.z - u.z) * t });
      }
    }
    poly = next;
  }
  return poly;
}
function height(f: Face, p: Point): number {
  const [a, b, c] = f.p,
    area = cross(a, b, c);
  const u = cross(p, b, c) / area,
    v = cross(a, p, c) / area;
  return u * f.y[0] + v * f.y[1] + (1 - u - v) * f.y[2];
}
/** Exact first vertical contact of closed triangle bodies. No voxel/heightfield
 * approximation: projected triangle overlap also catches edge/face impacts.
 * Spatial bins bound the candidate pairs; called only on committed topology changes.
 */
export function terrainDropDistance(moving: VolumeMeshData, ground: VolumeMeshData): number {
  const bins = new Map<string, Face[]>(),
    step = 2;
  for (const f of faces(ground, true)) {
    for (let x = Math.floor(f.minX / step); x <= Math.floor(f.maxX / step); x++)
      for (let z = Math.floor(f.minZ / step); z <= Math.floor(f.maxZ / step); z++) {
        const key = `${x}:${z}`,
          list = bins.get(key) ?? [];
        list.push(f);
        bins.set(key, list);
      }
  }
  let distance = Infinity;
  for (const m of faces(moving, false)) {
    const candidates = new Set<Face>();
    for (let x = Math.floor(m.minX / step); x <= Math.floor(m.maxX / step); x++)
      for (let z = Math.floor(m.minZ / step); z <= Math.floor(m.maxZ / step); z++)
        for (const f of bins.get(`${x}:${z}`) ?? []) candidates.add(f);
    for (const g of candidates) {
      if (m.maxX < g.minX || m.minX > g.maxX || m.maxZ < g.minZ || m.minZ > g.maxZ) continue;
      const polygon = overlap(m.p, g.p);
      if (!polygon.length) continue;
      const gaps = polygon.map((p) => height(m, p) - height(g, p));
      // A face entirely above the falling body's underside isn't a landing surface.
      if (Math.max(...gaps) < -1e-6) continue;
      distance = Math.min(distance, Math.max(0, Math.min(...gaps)));
    }
  }
  return distance;
}
