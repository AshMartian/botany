/** Pure, bounded presentation geometry. Nothing here edits terrain or grants stock. */
export interface DetailSurface {
  positions: ArrayLike<number>;
  indices: ArrayLike<number>;
  normals: ArrayLike<number>;
  depths: ArrayLike<number>;
  origin: { x: number; y: number; z: number };
  seedOrigin?: { x: number; z: number };
  width: number;
  depth: number;
}
export interface RimGeometry {
  positions: number[];
  indices: number[];
  occlusion: number[];
  rocks: number;
  segments: number;
}
const hash = (x: number, z: number, salt = 0) => {
  const n = Math.sin(x * 127.1 + z * 311.7 + salt * 74.7) * 43758.5453;
  return n - Math.floor(n);
};
/** Edges separating the intact top from a cut face, excluding sector walls. */
export function buildRimGeometry(
  surface: DetailSurface,
  sampleHeight: (x: number, z: number) => number | undefined
): RimGeometry {
  const { positions: p, indices: ids, depths, width, depth } = surface;
  const edges = new Map<string, { a: number; b: number; top?: number; cut: boolean }>();
  const vertexKey = (v: number) =>
    `${Math.round(p[v * 3] * 10000)}:${Math.round(p[v * 3 + 1] * 10000)}:${Math.round(p[v * 3 + 2] * 10000)}`;
  for (let i = 0; i < ids.length; i += 3) {
    const tri = [ids[i], ids[i + 1], ids[i + 2]],
      top = tri.every((v) => depths[v] < 0.025),
      cut = tri.some((v) => depths[v] > 0.06);
    for (let e = 0; e < 3; e++) {
      const a = tri[e],
        b = tri[(e + 1) % 3];
      if (depths[a] > 0.025 || depths[b] > 0.025) continue;
      if (
        (Math.abs(p[a * 3] - p[b * 3]) < 1e-5 && (p[a * 3] < 1e-4 || p[a * 3] > width - 1e-4)) ||
        (Math.abs(p[a * 3 + 2] - p[b * 3 + 2]) < 1e-5 &&
          (p[a * 3 + 2] < 1e-4 || p[a * 3 + 2] > depth - 1e-4))
      )
        continue;
      const keys = [vertexKey(a), vertexKey(b)].sort(),
        key = keys.join('|'),
        entry = edges.get(key) ?? { a, b, cut: false };
      if (top) entry.top = tri[(e + 2) % 3];
      if (cut) entry.cut = true;
      edges.set(key, entry);
    }
  }
  const result: RimGeometry = { positions: [], indices: [], occlusion: [], rocks: 0, segments: 0 };
  const add = (x: number, y: number, z: number, ao: number) => {
    const v = result.positions.length / 3;
    result.positions.push(x, y, z);
    result.occlusion.push(ao);
    return v;
  };
  const face = (a: number, b: number, c: number) => result.indices.push(a, b, c);
  for (const edge of edges.values()) {
    if (edge.top === undefined || !edge.cut || result.segments >= 96) continue;
    const a = edge.a * 3,
      b = edge.b * 3,
      t = edge.top * 3,
      mx = (p[a] + p[b]) / 2,
      mz = (p[a + 2] + p[b + 2]) / 2,
      dx = p[b] - p[a],
      dz = p[b + 2] - p[a + 2],
      length = Math.hypot(dx, dz);
    if (length < 0.06) continue;
    let nx = -dz / length,
      nz = dx / length;
    if (nx * (p[t] - mx) + nz * (p[t + 2] - mz) < 0) {
      nx = -nx;
      nz = -nz;
    }
    const seed = hash(
        mx + (surface.seedOrigin?.x ?? surface.origin.x),
        mz + (surface.seedOrigin?.z ?? surface.origin.z)
      ),
      w = 0.45 + seed * 0.65,
      h = 0.12 + hash(mx, mz, 2) * 0.28;
    // Spoil is supported decoration, never a bridge over a second opening.
    // Conservatively probe the entire footprint, not only its visible corners.
    const ux = dx / length,
      uz = dz / length;
    const along = Math.max(0.24, length * 0.7) * 1.12;
    let supported = true;
    const edgeY = (p[a + 1] + p[b + 1]) / 2 + surface.origin.y;
    for (let across = 0; across <= 6 && supported; across++)
      for (let forward = 0; forward <= 8; forward++) {
        const u = ((forward / 8) * 2 - 1) * along,
          v = (across / 6) * w * 1.2;
        const y = sampleHeight(
          mx + ux * u + nx * v + surface.origin.x,
          mz + uz * u + nz * v + surface.origin.z
        );
        if (y === undefined || !Number.isFinite(y) || Math.abs(y - edgeY) > 0.45) {
          supported = false;
          break;
        }
      }
    if (!supported) continue;
    if (seed > 0.25) {
      const ux = dx / length,
        uz = dz / length,
        cx = mx + nx * w * 0.52,
        cz = mz + nz * w * 0.52,
        along = Math.max(0.24, length * 0.7),
        rings: number[][] = [];
      const topFace = (a: number, b: number, c: number) => {
        const q = result.positions,
          area =
            (q[b * 3] - q[a * 3]) * (q[c * 3 + 2] - q[a * 3 + 2]) -
            (q[b * 3 + 2] - q[a * 3 + 2]) * (q[c * 3] - q[a * 3]);
        if (area > 0) face(a, b, c);
        else face(a, c, b);
      };
      for (const [radius, lift, ao] of [
        [1, 0.008, 0.58],
        [0.42, h * 0.68, 0.82],
      ]) {
        const ring: number[] = [];
        for (let k = 0; k < 8; k++) {
          const angle = (k * Math.PI) / 4,
            jitter = 0.82 + 0.28 * hash(mx + k, mz, 7),
            a = Math.cos(angle) * along * radius * jitter,
            b = Math.sin(angle) * w * 0.48 * radius * jitter;
          const x = cx + ux * a + nx * b,
            z = cz + uz * a + nz * b,
            y =
              (sampleHeight(x + surface.origin.x, z + surface.origin.z) ??
                (p[edge.a * 3 + 1] + p[edge.b * 3 + 1]) / 2 + surface.origin.y) - surface.origin.y;
          ring.push(add(x, y + lift * (0.8 + 0.3 * hash(mx + k, mz, 9)), z, ao));
        }
        rings.push(ring);
      }
      const ground =
        (sampleHeight(cx + surface.origin.x, cz + surface.origin.z) ??
          (p[a + 1] + p[b + 1]) / 2 + surface.origin.y) - surface.origin.y;
      const crest = add(cx + ux * along * 0.12, ground + h, cz + uz * along * 0.12, 0.94),
        bottom = add(cx, ground - 0.015, cz, 0.55);
      for (let k = 0; k < 8; k++) {
        const n = (k + 1) % 8;
        topFace(rings[0][k], rings[0][n], rings[1][k]);
        topFace(rings[0][n], rings[1][n], rings[1][k]);
        topFace(rings[1][k], rings[1][n], crest);
        const q = result.positions,
          aa = rings[0][k],
          bb = rings[0][n],
          area =
            (q[bb * 3] - q[aa * 3]) * (q[bottom * 3 + 2] - q[aa * 3 + 2]) -
            (q[bb * 3 + 2] - q[aa * 3 + 2]) * (q[bottom * 3] - q[aa * 3]);
        if (area > 0) face(aa, bottom, bb);
        else face(aa, bb, bottom);
      }
      result.segments++;
    }
    if (result.rocks >= 12 || hash(mx, mz, 3) > 0.35) continue;
    const x = mx + nx * w * 0.62,
      z = mz + nz * w * 0.62,
      r = 0.14 + hash(mx, mz, 5) * 0.24,
      y =
        (sampleHeight(x + surface.origin.x, z + surface.origin.z) ??
          (p[a + 1] + p[b + 1]) / 2 + surface.origin.y) - surface.origin.y;
    const rock: number[] = [];
    for (const [vx, vy, vz] of [
      [0, 1, 0],
      [1, 0, 0],
      [0, 0, 1],
      [-1, 0, 0],
      [0, 0, -1],
      [0, -1, 0],
    ])
      rock.push(
        add(
          x + vx * r * (0.8 + seed * 0.5),
          y + r * 0.18 + vy * r * 0.8,
          z + vz * r,
          0.55 + (vy + 1) * 0.2
        )
      );
    for (let k = 1; k <= 4; k++) {
      const n = k === 4 ? 1 : k + 1;
      face(rock[0], rock[k], rock[n]);
      face(rock[5], rock[n], rock[k]);
    }
    result.rocks++;
  }
  return result;
}

/** Geometry-derived ambient visibility, using a bounded hemisphere march.
 * Closed-mesh vertical intersections distinguish a cave's air from its roof.
 * Spatial bins avoid a vertex × full-scene triangle scan.
 */
export function surfaceOcclusion(
  surfaces: readonly DetailSurface[],
  nativeHeight: (x: number, z: number) => number | undefined
): Float32Array[] {
  const binSize = 0.8;
  const grids = surfaces.map((s) => {
    const bins = new Map<string, number[]>(),
      p = s.positions,
      ids = s.indices;
    for (let i = 0; i < ids.length; i += 3) {
      const tri = [ids[i], ids[i + 1], ids[i + 2]],
        xx = tri.map((v) => p[v * 3]),
        zz = tri.map((v) => p[v * 3 + 2]);
      for (
        let z = Math.floor(Math.min(...zz) / binSize);
        z <= Math.floor(Math.max(...zz) / binSize);
        z++
      )
        for (
          let x = Math.floor(Math.min(...xx) / binSize);
          x <= Math.floor(Math.max(...xx) / binSize);
          x++
        ) {
          const key = `${x}:${z}`,
            list = bins.get(key) ?? [];
          list.push(i);
          bins.set(key, list);
        }
    }
    return { s, bins };
  });
  // Query only nearby sectors; an air sample must consider the union of all
  // candidate solids rather than depend on which sector streamed first.
  const regionSize = 4,
    regions = new Map<string, typeof grids>();
  for (const grid of grids) {
    const s = grid.s;
    for (
      let z = Math.floor(s.origin.z / regionSize);
      z <= Math.floor((s.origin.z + s.depth) / regionSize);
      z++
    )
      for (
        let x = Math.floor(s.origin.x / regionSize);
        x <= Math.floor((s.origin.x + s.width) / regionSize);
        x++
      ) {
        const key = `${x}:${z}`,
          list = regions.get(key) ?? [];
        list.push(grid);
        regions.set(key, list);
      }
  }
  const solid = (x: number, y: number, z: number) => {
    let covered = false;
    for (const { s, bins } of regions.get(
      `${Math.floor(x / regionSize)}:${Math.floor(z / regionSize)}`
    ) ?? []) {
      const px = x - s.origin.x,
        pz = z - s.origin.z;
      if (px < 0 || px > s.width || pz < 0 || pz > s.depth) continue;
      covered = true;
      const hits: number[] = [],
        p = s.positions,
        ids = s.indices;
      for (const i of bins.get(`${Math.floor(px / binSize)}:${Math.floor(pz / binSize)}`) ?? []) {
        const a = ids[i] * 3,
          b = ids[i + 1] * 3,
          c = ids[i + 2] * 3,
          den = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
        if (Math.abs(den) < 1e-10) continue;
        const u = ((p[b + 2] - p[c + 2]) * (px - p[c]) + (p[c] - p[b]) * (pz - p[c + 2])) / den,
          v = ((p[c + 2] - p[a + 2]) * (px - p[c]) + (p[a] - p[c]) * (pz - p[c + 2])) / den;
        if (u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001) {
          const height = u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1] + s.origin.y;
          if (height > y + 0.015 && !hits.some((h) => Math.abs(h - height) < 1e-4))
            hits.push(height);
        }
      }
      if (hits.length % 2 === 1) return true;
    }
    if (covered) return false;
    const h = nativeHeight(x, z);
    return h !== undefined && y < h - 0.015;
  };
  // One native field for the whole cavity. Per-sector coarse caches selected
  // different representative vertices at the very same join. Pick a stable
  // on-surface representative before evaluating any hemisphere rays.
  const anchor = [...surfaces].sort(
    (a, b) =>
      (a.seedOrigin?.x ?? a.origin.x) - (b.seedOrigin?.x ?? b.origin.x) ||
      (a.seedOrigin?.z ?? a.origin.z) - (b.seedOrigin?.z ?? b.origin.z)
  )[0];
  const offsetX = anchor ? (anchor.seedOrigin?.x ?? anchor.origin.x) - anchor.origin.x : 0;
  const offsetZ = anchor ? (anchor.seedOrigin?.z ?? anchor.origin.z) - anchor.origin.z : 0;
  const round = (n: number) => Math.round(n * 10000) / 10000;
  const address = (s: DetailSurface, i: number) => {
    const p = s.positions,
      n = s.normals;
    const qx = round(p[i * 3] + s.origin.x + offsetX),
      qy = round(p[i * 3 + 1] + s.origin.y),
      qz = round(p[i * 3 + 2] + s.origin.z + offsetZ);
    const nn = [round(n[i * 3]), round(n[i * 3 + 1]), round(n[i * 3 + 2])],
      length = Math.hypot(...nn) || 1;
    const [nx, ny, nz] = nn.map((n) => n / length);
    return {
      key: `${Math.round(qx / 0.65)}:${Math.round(qy / 0.65)}:${Math.round(qz / 0.65)}:${Math.round(nx * 2)}:${Math.round(ny * 2)}:${Math.round(nz * 2)}`,
      rank: [qx, qy, qz, ...nn],
      x: qx - offsetX,
      y: qy,
      z: qz - offsetZ,
      nx,
      ny,
      nz,
    };
  };
  const samples = new Map<string, ReturnType<typeof address>>(),
    cache = new Map<string, number>();
  for (const s of surfaces)
    for (let i = 0; i < s.depths.length; i++) {
      if (s.depths[i] < 0.03) continue;
      const sample = address(s, i),
        old = samples.get(sample.key);
      const first = old && sample.rank.findIndex((v, i) => v !== old.rank[i]);
      if (!old || (first !== undefined && first >= 0 && sample.rank[first] < old.rank[first]))
        samples.set(sample.key, sample);
    }
  return surfaces.map((s) => {
    const ao = new Float32Array(s.positions.length / 3).fill(1);
    for (let i = 0; i < ao.length; i++) {
      if (s.depths[i] < 0.03) continue;
      const key = address(s, i).key;
      let value = cache.get(key);
      if (value === undefined) {
        const { x, y, z, nx, ny, nz } = samples.get(key)!;
        const tx = Math.abs(ny) < 0.9 ? -nz : 1,
          ty = 0,
          tz = Math.abs(ny) < 0.9 ? nx : 0,
          tl = Math.hypot(tx, tz) || 1,
          ux = tx / tl,
          uz = tz / tl,
          bx = ny * uz,
          by = nz * ux - nx * uz,
          bz = -ny * ux;
        let blocked = 0;
        for (let k = 0; k < 8; k++) {
          const angle = (k * Math.PI) / 4,
            dx = nx * 0.65 + (ux * Math.cos(angle) + bx * Math.sin(angle)) * 0.76,
            dy = ny * 0.65 + by * Math.sin(angle) * 0.76,
            dz = nz * 0.65 + (uz * Math.cos(angle) + bz * Math.sin(angle)) * 0.76;
          for (const distance of [0.3, 0.8, 1.6, 3])
            if (
              solid(
                x + nx * 0.06 + dx * distance,
                y + ny * 0.06 + dy * distance,
                z + nz * 0.06 + dz * distance
              )
            ) {
              blocked += 1 - distance / 4;
              break;
            }
        }
        value = Math.max(0.28, 1 - (0.9 * blocked) / 8);
        cache.set(key, value);
      }
      ao[i] = value;
    }
    return ao;
  });
}

/** Height of the actual rendered surface beneath a potential rim footprint.
 * Binned once per committed rebuild; distant sectors never enter a query. */
export function excavationRimSupport(
  surfaces: readonly DetailSurface[],
  nativeHeight: (x: number, z: number) => number | undefined
) {
  const cells = new Map<string, { s: DetailSurface; tri: number }[]>(),
    coverage = new Map<string, DetailSurface[]>(),
    step = 2;
  for (const s of surfaces) {
    for (let z = Math.floor(s.origin.z / step); z <= Math.floor((s.origin.z + s.depth) / step); z++)
      for (
        let x = Math.floor(s.origin.x / step);
        x <= Math.floor((s.origin.x + s.width) / step);
        x++
      ) {
        const key = `${x}:${z}`,
          list = coverage.get(key) ?? [];
        list.push(s);
        coverage.set(key, list);
      }
    for (let i = 0; i < s.indices.length; i += 3) {
      const p = s.positions,
        vs = [s.indices[i] * 3, s.indices[i + 1] * 3, s.indices[i + 2] * 3];
      const xs = vs.map((v) => p[v] + s.origin.x),
        zs = vs.map((v) => p[v + 2] + s.origin.z);
      for (let z = Math.floor(Math.min(...zs) / step); z <= Math.floor(Math.max(...zs) / step); z++)
        for (
          let x = Math.floor(Math.min(...xs) / step);
          x <= Math.floor(Math.max(...xs) / step);
          x++
        ) {
          const key = `${x}:${z}`,
            list = cells.get(key) ?? [];
          list.push({ s, tri: i });
          cells.set(key, list);
        }
    }
  }
  return (x: number, z: number): number | undefined => {
    const native = nativeHeight(x, z);
    if (native === undefined) return undefined;
    const key = `${Math.floor(x / step)}:${Math.floor(z / step)}`;
    if (
      !(coverage.get(key) ?? []).some(
        (s) =>
          x >= s.origin.x &&
          x <= s.origin.x + s.width &&
          z >= s.origin.z &&
          z <= s.origin.z + s.depth
      )
    )
      return native;
    let top = -Infinity;
    for (const { s, tri } of cells.get(key) ?? []) {
      const p = s.positions,
        ids = s.indices,
        a = ids[tri] * 3,
        b = ids[tri + 1] * 3,
        c = ids[tri + 2] * 3,
        px = x - s.origin.x,
        pz = z - s.origin.z;
      const den = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
      if (Math.abs(den) < 1e-10) continue;
      const u = ((p[b + 2] - p[c + 2]) * (px - p[c]) + (p[c] - p[b]) * (pz - p[c + 2])) / den;
      const v = ((p[c + 2] - p[a + 2]) * (px - p[c]) + (p[a] - p[c]) * (pz - p[c + 2])) / den;
      if (u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001) {
        const y = u * p[a + 1] + v * p[b + 1] + (1 - u - v) * p[c + 1] + s.origin.y;
        if (y <= native + 0.05) top = Math.max(top, y);
      }
    }
    return top >= native - 0.05 ? top : undefined;
  };
}
