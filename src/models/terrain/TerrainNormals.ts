import { VertexData } from '@babylonjs/core';
import { copyEdgeNormalsToSkirt } from './HeightmapParser';

/** Every terrain rebuild must exclude the vertical crack-hiding skirts. */
export function computeTerrainSurfaceNormals(
  positions: Float32Array,
  indices: Uint32Array | number[],
  resolution: number
): Float32Array {
  const normals = new Float32Array(positions.length);
  const mainIndexCount = (resolution - 1) * (resolution - 1) * 6;
  const surfaceIndices =
    indices instanceof Uint32Array
      ? indices.subarray(0, mainIndexCount)
      : indices.slice(0, mainIndexCount);
  VertexData.ComputeNormals(positions, surfaceIndices, normals);
  copyEdgeNormalsToSkirt(normals, resolution);
  return normals;
}

export interface TerrainNormalPatch {
  chunkX: number;
  chunkZ: number;
  resolution: number;
  /** Independent perimeter normals, ordered south/north/west/east; never overwrite with blends. */
  sourceEdges: Float32Array;
  normals: Float32Array;
}

/** Retain 4×resolution normals instead of duplicating the entire CPU vertex buffer per chunk. */
export function captureTerrainEdgeNormals(normals: Float32Array, resolution: number): Float32Array {
  const edges = new Float32Array(4 * resolution * 3);
  for (let i = 0; i < resolution; i++) {
    const vertices = [
      i,
      (resolution - 1) * resolution + i,
      i * resolution,
      i * resolution + resolution - 1,
    ];
    for (let side = 0; side < 4; side++)
      for (let component = 0; component < 3; component++)
        edges[(side * resolution + i) * 3 + component] = normals[vertices[side] * 3 + component];
  }
  return edges;
}

/** Update only changed patches' perimeters and the loaded neighbours sharing those vertices. */
export function stitchTerrainNormalEdges<T extends TerrainNormalPatch>(
  patches: ReadonlyMap<string, T>,
  changed: Iterable<T>
): Set<T> {
  const dirty = new Set<T>();
  const visited = new Set<string>();
  for (const patch of changed) {
    const last = patch.resolution - 1;
    const stitch = (x: number, z: number) => {
      const key = `${patch.resolution}:${patch.chunkX * last + x}:${patch.chunkZ * last + z}`;
      if (visited.has(key)) return;
      visited.add(key);
      const xs =
        x === 0
          ? [patch.chunkX - 1, patch.chunkX]
          : x === last
            ? [patch.chunkX, patch.chunkX + 1]
            : [patch.chunkX];
      const zs =
        z === 0
          ? [patch.chunkZ - 1, patch.chunkZ]
          : z === last
            ? [patch.chunkZ, patch.chunkZ + 1]
            : [patch.chunkZ];
      const group: { patch: T; index: number }[] = [];
      let nx = 0,
        ny = 0,
        nz = 0;
      for (const cz of zs)
        for (const cx of xs) {
          const neighbour = patches.get(`${cx}_${cz}`);
          if (!neighbour || neighbour.resolution !== patch.resolution) continue;
          const vx = (patch.chunkX - cx) * last + x;
          const vz = (patch.chunkZ - cz) * last + z;
          const index = (vz * patch.resolution + vx) * 3;
          // The fixed grid diagonal gives corners one or two incident triangles;
          // non-corner edge vertices have three. Match their surface contributions.
          const corner = (vx === 0 || vx === last) && (vz === 0 || vz === last);
          const weight = corner ? ((vx === 0) === (vz === 0) ? 2 : 1) : 3;
          const edge =
            vz === 0
              ? vx
              : vz === last
                ? patch.resolution + vx
                : vx === 0
                  ? 2 * patch.resolution + vz
                  : 3 * patch.resolution + vz;
          nx += neighbour.sourceEdges[edge * 3] * weight;
          ny += neighbour.sourceEdges[edge * 3 + 1] * weight;
          nz += neighbour.sourceEdges[edge * 3 + 2] * weight;
          group.push({ patch: neighbour, index });
        }
      if (group.length < 2) return;
      const length = Math.hypot(nx, ny, nz);
      if (!Number.isFinite(length) || length < 1e-8) return;
      for (const entry of group) {
        entry.patch.normals[entry.index] = nx / length;
        entry.patch.normals[entry.index + 1] = ny / length;
        entry.patch.normals[entry.index + 2] = nz / length;
        dirty.add(entry.patch);
      }
    };
    for (let i = 0; i <= last; i++) {
      stitch(i, 0);
      stitch(i, last);
      if (i > 0 && i < last) {
        stitch(0, i);
        stitch(last, i);
      }
    }
  }
  for (const patch of dirty) copyEdgeNormalsToSkirt(patch.normals, patch.resolution);
  return dirty;
}
