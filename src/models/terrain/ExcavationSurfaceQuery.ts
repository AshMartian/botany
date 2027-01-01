import type { DetailSurface } from './ExcavationDetail';

type Triangle = {
  x: number;
  z: number;
  y: number;
  ux: number;
  uz: number;
  vx: number;
  vz: number;
  uy: number;
  vy: number;
};
export interface ExcavationSurfaceQuery {
  solid(x: number, y: number, z: number): boolean;
  /** Quarter-metre visual occupancy columns; never collision or spoil support. */
  ambientSolid(x: number, y: number, z: number): boolean;
  rimHeight(x: number, z: number): number | undefined;
}

/** One detached projected-triangle index for lighting AND spoil support. The
 * barycentric transform is constant per triangle, not per hemisphere sample.
 * Coordinates stay sector-local so rebasing does not lose small cave details. */
export function excavationSurfaceQuery(
  surfaces: readonly DetailSurface[],
  nativeHeight: (x: number, z: number) => number | undefined
): ExcavationSurfaceQuery {
  const step = 0.8,
    regionSize = 4;
  const grids = surfaces.map((surface) => {
    const bins = new Map<string, Triangle[]>(),
      p = surface.positions,
      ids = surface.indices;
    for (let i = 0; i < ids.length; i += 3) {
      const a = ids[i] * 3,
        b = ids[i + 1] * 3,
        c = ids[i + 2] * 3;
      const den = (p[b + 2] - p[c + 2]) * (p[a] - p[c]) + (p[c] - p[b]) * (p[a + 2] - p[c + 2]);
      if (Math.abs(den) < 1e-10) continue;
      const tri: Triangle = {
        x: p[c],
        z: p[c + 2],
        y: p[c + 1] + surface.origin.y,
        ux: (p[b + 2] - p[c + 2]) / den,
        uz: (p[c] - p[b]) / den,
        vx: (p[c + 2] - p[a + 2]) / den,
        vz: (p[a] - p[c]) / den,
        uy: p[a + 1] - p[c + 1],
        vy: p[b + 1] - p[c + 1],
      };
      for (
        let z = Math.floor(Math.min(p[a + 2], p[b + 2], p[c + 2]) / step);
        z <= Math.floor(Math.max(p[a + 2], p[b + 2], p[c + 2]) / step);
        z++
      )
        for (
          let x = Math.floor(Math.min(p[a], p[b], p[c]) / step);
          x <= Math.floor(Math.max(p[a], p[b], p[c]) / step);
          x++
        ) {
          const key = `${x}:${z}`,
            list = bins.get(key) ?? [];
          list.push(tri);
          bins.set(key, list);
        }
    }
    return { surface, bins };
  });
  const regions = new Map<string, typeof grids>();
  for (const grid of grids) {
    const s = grid.surface;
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
  const candidates = (x: number, z: number) =>
    regions.get(`${Math.floor(x / regionSize)}:${Math.floor(z / regionSize)}`) ?? [];
  const local = (s: DetailSurface, x: number, z: number) =>
    x >= s.origin.x && x <= s.origin.x + s.width && z >= s.origin.z && z <= s.origin.z + s.depth;
  const height = (t: Triangle, x: number, z: number) => {
    const dx = x - t.x,
      dz = z - t.z,
      u = t.ux * dx + t.uz * dz,
      v = t.vx * dx + t.vz * dz;
    return u >= -1e-6 && v >= -1e-6 && u + v <= 1.000001 ? t.y + u * t.uy + v * t.vy : undefined;
  };
  // Hemisphere rays revisit the same projected area at many heights. Cache its
  // intersections once, rather than intersecting its triangles for every ray step.
  // The canonical lattice is shared across sectors and follows engine rebasing.
  const anchor = [...surfaces].sort(
    (a, b) =>
      (a.seedOrigin?.x ?? a.origin.x) - (b.seedOrigin?.x ?? b.origin.x) ||
      (a.seedOrigin?.z ?? a.origin.z) - (b.seedOrigin?.z ?? b.origin.z)
  )[0];
  const offsetX = anchor ? (anchor.seedOrigin?.x ?? anchor.origin.x) - anchor.origin.x : 0;
  const offsetZ = anchor ? (anchor.seedOrigin?.z ?? anchor.origin.z) - anchor.origin.z : 0;
  const columns = new Map<string, { covered: boolean; heights: number[][]; native?: number }>();
  const inRock = (heights: number[], y: number) => {
    const hits: number[] = [];
    for (const h of heights)
      if (h > y + 0.015 && !hits.some((old) => Math.abs(old - h) < 1e-4)) hits.push(h);
    return hits.length % 2 === 1;
  };
  return {
    ambientSolid(x, y, z) {
      const ix = Math.round((x + offsetX) * 4),
        iz = Math.round((z + offsetZ) * 4),
        key = `${ix}:${iz}`;
      let column = columns.get(key);
      if (!column) {
        const sx = ix / 4 - offsetX,
          sz = iz / 4 - offsetZ;
        column = { covered: false, heights: [] };
        for (const { surface: s, bins } of candidates(sx, sz)) {
          if (!local(s, sx, sz)) continue;
          column.covered = true;
          const px = sx - s.origin.x,
            pz = sz - s.origin.z,
            hits: number[] = [];
          for (const tri of bins.get(`${Math.floor(px / step)}:${Math.floor(pz / step)}`) ?? []) {
            const h = height(tri, px, pz);
            if (h !== undefined) hits.push(h);
          }
          column.heights.push(hits);
        }
        if (!column.covered) column.native = nativeHeight(sx, sz);
        // Job-local bounded cache; dense initial mine loads cannot grow it forever.
        if (columns.size < 8192) columns.set(key, column);
      }
      return column.covered
        ? column.heights.some((hs) => inRock(hs, y))
        : column.native !== undefined && y < column.native - 0.015;
    },
    solid(x, y, z) {
      let covered = false;
      for (const { surface: s, bins } of candidates(x, z)) {
        if (!local(s, x, z)) continue;
        covered = true;
        const px = x - s.origin.x,
          pz = z - s.origin.z,
          hits: number[] = [];
        for (const tri of bins.get(`${Math.floor(px / step)}:${Math.floor(pz / step)}`) ?? []) {
          const h = height(tri, px, pz);
          if (h !== undefined && h > y + 0.015 && !hits.some((old) => Math.abs(old - h) < 1e-4))
            hits.push(h);
        }
        if (hits.length % 2 === 1) return true;
      }
      if (covered) return false;
      const h = nativeHeight(x, z);
      return h !== undefined && y < h - 0.015;
    },
    rimHeight(x, z) {
      const native = nativeHeight(x, z);
      if (native === undefined) return undefined;
      let covered = false,
        top = -Infinity;
      for (const { surface: s, bins } of candidates(x, z)) {
        if (!local(s, x, z)) continue;
        covered = true;
        const px = x - s.origin.x,
          pz = z - s.origin.z;
        for (const tri of bins.get(`${Math.floor(px / step)}:${Math.floor(pz / step)}`) ?? []) {
          const h = height(tri, px, pz);
          if (h !== undefined && h <= native + 0.05) top = Math.max(top, h);
        }
      }
      if (!covered) return native;
      return top >= native - 0.05 ? top : undefined;
    },
  };
}
