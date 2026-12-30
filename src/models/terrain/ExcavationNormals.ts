export interface ExcavationNormalSurface {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  normals: Float32Array | number[];
  depths: ArrayLike<number>;
  origin: { x: number; y: number; z: number };
  width: number;
  depth: number;
}
export interface NativeNormalGrid {
  normals: ArrayLike<number>;
  resolution: number;
  size: number;
  origin: { x: number; z: number };
}

/** The original grid's triangle interpolant remains authoritative above a cut. */
export function copyExcavationTopNormals(
  surface: ExcavationNormalSurface,
  native: NativeNormalGrid
): boolean {
  const { resolution: r, size, normals: source } = native;
  if (r < 2 || size <= 0 || source.length < r * r * 3) return false;
  const { positions: p, depths, normals } = surface;
  for (let i = 0; i < p.length; i += 3) {
    if (depths[i / 3] >= 0.002) continue;
    const x = Math.max(
      0,
      Math.min(r - 1, ((p[i] + surface.origin.x - native.origin.x) / size) * (r - 1))
    );
    const z = Math.max(
      0,
      Math.min(r - 1, ((p[i + 2] + surface.origin.z - native.origin.z) / size) * (r - 1))
    );
    const ix = Math.min(r - 2, Math.floor(x)),
      iz = Math.min(r - 2, Math.floor(z)),
      u = x - ix,
      v = z - iz;
    const a = (iz * r + ix) * 3,
      b = a + 3,
      c = a + r * 3,
      d = c + 3;
    for (let k = 0; k < 3; k++)
      normals[i + k] =
        v >= u
          ? source[a + k] +
            (source[d + k] - source[c + k]) * u +
            (source[c + k] - source[a + k]) * v
          : source[a + k] +
            (source[b + k] - source[a + k]) * u +
            (source[d + k] - source[b + k]) * v;
    const length = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    for (let k = 0; k < 3; k++) normals[i + k] /= length;
  }
  return true;
}

const EPSILON = 0.0001;
type Member = { surface: number; vertex: number };
type Group = { x: number; y: number; z: number; members: Member[]; sum: number[] };

/** Join the visible cut surface, not the hidden walls that close each CSG sector.
 * Native top normals remain authoritative. Geometry and saved cuts are untouched.
 * Called after committed geometry/streaming changes, never during unchanged frames.
 */
export function stitchExcavationNormals(surfaces: readonly ExcavationNormalSurface[]): Set<number> {
  const changed = new Set<number>();
  const original = surfaces.map((s) => Float32Array.from(s.normals));
  // The CSG kernel closes each sector for Boolean operations. Normals computed
  // on that solid retain invisible cap contributions, including at T-junctions
  // where the neighboring sector has no matching vertex. Rebuild the exposed
  // wall field first; exact shared vertices are then joined below.
  surfaces.forEach((s, surface) => {
    const sums = new Float64Array(s.normals.length),
      p = s.positions;
    for (let i = 0; i < s.indices.length; i += 3) {
      const tri = [s.indices[i], s.indices[i + 1], s.indices[i + 2]];
      const closure =
        tri.every((v) => Math.abs(p[v * 3]) <= EPSILON) ||
        tri.every((v) => Math.abs(p[v * 3] - s.width) <= EPSILON) ||
        tri.every((v) => Math.abs(p[v * 3 + 2]) <= EPSILON) ||
        tri.every((v) => Math.abs(p[v * 3 + 2] - s.depth) <= EPSILON) ||
        tri.every((v) => Math.abs(p[v * 3 + 1]) <= EPSILON);
      if (closure) continue;
      const [a, b, c] = tri.map((v) => v * 3);
      const ux = p[b] - p[a],
        uy = p[b + 1] - p[a + 1],
        uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a],
        vy = p[c + 1] - p[a + 1],
        vz = p[c + 2] - p[a + 2];
      const n = [uz * vy - uy * vz, ux * vz - uz * vx, uy * vx - ux * vy];
      for (const v of tri) for (let k = 0; k < 3; k++) sums[v * 3 + k] += n[k];
    }
    for (let v = 0; v < s.depths.length; v++) {
      if (s.depths[v] < 0.002) continue; // Native top interpolation is authoritative.
      const i = v * 3,
        length = Math.hypot(sums[i], sums[i + 1], sums[i + 2]);
      if (length < 1e-12) continue;
      for (let k = 0; k < 3; k++) {
        const n = sums[i + k] / length;
        if (Math.abs(s.normals[i + k] - n) > 1e-7) changed.add(surface);
        s.normals[i + k] = n;
      }
    }
  });
  const buckets = new Map<string, Group[]>();
  const vertices = surfaces.map(() => new Map<number, Group>());
  const groups: Group[] = [];
  const bucketKey = (x: number, y: number, z: number) => `${x}:${y}:${z}`;
  surfaces.forEach((s, surface) => {
    const p = s.positions;
    for (let v = 0; v < s.depths.length; v++) {
      const i = v * 3,
        x = p[i],
        y = p[i + 1],
        z = p[i + 2];
      if (
        s.depths[v] < 0.002 ||
        y < EPSILON ||
        (Math.abs(x) > EPSILON &&
          Math.abs(x - s.width) > EPSILON &&
          Math.abs(z) > EPSILON &&
          Math.abs(z - s.depth) > EPSILON)
      )
        continue;
      const wx = x + s.origin.x,
        wy = y + s.origin.y,
        wz = z + s.origin.z;
      const bx = Math.floor(wx / EPSILON),
        by = Math.floor(wy / EPSILON),
        bz = Math.floor(wz / EPSILON);
      let found: Group | undefined;
      // Float32 sector-local positions need a tolerance, including bucket boundaries.
      search: for (let dz = -1; dz <= 1; dz++)
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            for (const group of buckets.get(bucketKey(bx + dx, by + dy, bz + dz)) ?? []) {
              if (
                Math.abs(group.x - wx) <= EPSILON &&
                Math.abs(group.y - wy) <= EPSILON &&
                Math.abs(group.z - wz) <= EPSILON
              ) {
                found = group;
                break search;
              }
            }
          }
      if (!found) {
        found = { x: wx, y: wy, z: wz, members: [], sum: [0, 0, 0] };
        const key = bucketKey(bx, by, bz),
          list = buckets.get(key) ?? [];
        list.push(found);
        buckets.set(key, list);
        groups.push(found);
      }
      found.members.push({ surface, vertex: v });
      vertices[surface].set(v, found);
    }
  });
  const shared = new Set(
    groups.filter((g) => g.members.some((m) => m.surface !== g.members[0].surface))
  );
  surfaces.forEach((s, surface) => {
    const p = s.positions,
      ids = s.indices;
    for (let i = 0; i < ids.length; i += 3) {
      const tri = [ids[i], ids[i + 1], ids[i + 2]];
      if (!tri.some((v) => shared.has(vertices[surface].get(v)!))) continue;
      // These planes close the Boolean solid but lie inside adjoining terrain.
      const closure =
        tri.every((v) => Math.abs(p[v * 3]) <= EPSILON) ||
        tri.every((v) => Math.abs(p[v * 3] - s.width) <= EPSILON) ||
        tri.every((v) => Math.abs(p[v * 3 + 2]) <= EPSILON) ||
        tri.every((v) => Math.abs(p[v * 3 + 2] - s.depth) <= EPSILON) ||
        tri.every((v) => Math.abs(p[v * 3 + 1]) <= EPSILON);
      if (closure) continue;
      const [a, b, c] = tri.map((v) => v * 3);
      const ux = p[b] - p[a],
        uy = p[b + 1] - p[a + 1],
        uz = p[b + 2] - p[a + 2];
      const vx = p[c] - p[a],
        vy = p[c + 1] - p[a + 1],
        vz = p[c + 2] - p[a + 2];
      // Babylon's default winding: retain face area until the final normalization.
      const n = [uz * vy - uy * vz, ux * vz - uz * vx, uy * vx - ux * vy];
      for (const v of tri) {
        const g = vertices[surface].get(v);
        if (g && shared.has(g)) for (let k = 0; k < 3; k++) g.sum[k] += n[k];
      }
    }
  });
  for (const g of shared) {
    const length = Math.hypot(...g.sum);
    if (length < 1e-12) continue; // No visible face: keep the existing closed-solid normal.
    for (const m of g.members) {
      const normals = surfaces[m.surface].normals;
      for (let k = 0; k < 3; k++) {
        const n = g.sum[k] / length;
        if (Math.abs(normals[m.vertex * 3 + k] - n) > 1e-7) changed.add(m.surface);
        normals[m.vertex * 3 + k] = n;
      }
    }
  }
  changed.clear();
  surfaces.forEach((s, i) => {
    if (s.normals.some((value, k) => Math.abs(value - original[i][k]) > 1e-7)) changed.add(i);
  });
  return changed;
}

/** CSG column sides are internal partitions, not visible cave walls. Keeping
 * them in the draw/shadow list causes rectangular self-shadow seams. The solid
 * kernel retains its closed mesh; render/picking use only exposed surfaces. */
export function exposedExcavationIndices(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  width: number,
  depth: number,
  cutDepth: ArrayLike<number>,
  sealed: boolean
): number[] {
  const result: number[] = [];
  for (let i = 0; i < indices.length; i += 3) {
    const tri = [indices[i], indices[i + 1], indices[i + 2]];
    if (sealed && tri.every((v) => cutDepth[v] < 0.002)) continue;
    if (
      tri.every((v) => Math.abs(positions[v * 3]) < EPSILON) ||
      tri.every((v) => Math.abs(positions[v * 3] - width) < EPSILON) ||
      tri.every((v) => Math.abs(positions[v * 3 + 2]) < EPSILON) ||
      tri.every((v) => Math.abs(positions[v * 3 + 2] - depth) < EPSILON) ||
      tri.every((v) => Math.abs(positions[v * 3 + 1]) < EPSILON)
    )
      continue;
    result.push(...tri);
  }
  return result;
}
