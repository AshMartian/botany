import { excavationSurfaceQuery } from './ExcavationSurfaceQuery';
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData';
import {
  buildRimGeometry,
  surfaceOcclusion,
  EXCAVATION_DETAIL_REACH,
  type DetailSurface,
} from './ExcavationDetail';
import {
  copyExcavationTopNormals,
  exposedExcavationIndices,
  stitchExcavationNormals,
} from './ExcavationNormals';
import { sampleGridHeightTriangle } from './TerrainHeightSampler';
import { terrainWork } from './TerrainWork';
import type { SavedVolumePatch } from './ExcavationState';
import type { VolumePoint, VolumeMeshData, VolumeVoid } from './VolumeTypes';

export interface NativeGrid {
  origin: VolumePoint;
  resolution: number;
  size: number;
  positions: ArrayLike<number>;
  normals?: ArrayLike<number>;
}
export interface ViewSector {
  patch: SavedVolumePatch;
  origin: VolumePoint;
  grid: number;
  sealed: boolean;
  voids: VolumeVoid[];
  /** False only for unchanged sectors outside the changed lighting/support neighborhood. */
  refresh?: boolean;
  existing?: {
    positions: Float32Array;
    indices: Uint32Array;
    depths: Float32Array;
    normals: Float32Array;
  };
}
export interface MaskInput {
  id: number;
  original: ArrayLike<number>;
  patches: (Pick<SavedVolumePatch, 'resolution' | 'gridX' | 'gridZ' | 'nx' | 'nz'> & {
    sealed: boolean;
  })[];
}
export interface ViewJob {
  kind: 'view';
  grids: NativeGrid[];
  sectors: ViewSector[];
  masks: MaskInput[];
}

/** Include the lighting representative/ray reach and the bounded spoil. Include
 * touching sectors for smooth join normals, without invalidating a whole mine. */
export function viewSectorAffected(
  sector: { origin: VolumePoint; width: number; depth: number },
  changes: readonly { origin: VolumePoint; width: number; depth: number }[]
) {
  return changes.some(
    (c) =>
      sector.origin.x <= c.origin.x + c.width + EXCAVATION_DETAIL_REACH &&
      sector.origin.x + sector.width >= c.origin.x - EXCAVATION_DETAIL_REACH &&
      sector.origin.z <= c.origin.z + c.depth + EXCAVATION_DETAIL_REACH &&
      sector.origin.z + sector.depth >= c.origin.z - EXCAVATION_DETAIL_REACH
  );
}

/** Retain one additional detail halo as read-only context. A distant cavity
 * cannot shadow/support the changed workface and need not cross the worker boundary. */
export function viewWorkset(sectors: ViewSector[]) {
  const targets = sectors.filter((s) => s.refresh !== false || !s.existing).map((s) => s.patch);
  return sectors.filter((s) => viewSectorAffected(s.patch, targets));
}

export function prepareMask({ original, patches }: MaskInput) {
  const blocked = new Set<number>();
  const skirts = new Set<number>();
  for (const patch of patches) {
    const replaceTop = !patch.sealed;
    for (let z = patch.gridZ; z < patch.gridZ + patch.nz - 1; z++)
      for (let x = patch.gridX; x < patch.gridX + patch.nx - 1; x++) {
        const cell = z * patch.resolution + x;
        if (replaceTop) blocked.add(cell);
        // The native skirt would put a wall across a buried chunk crossing.
        skirts.add(cell);
      }
  }
  const resolution = patches[0].resolution,
    indices = new Uint32Array(original.length);
  let count = 0;
  const faceMap = new Int32Array(original.length / 3).fill(-1);
  const cells = resolution - 1,
    skirtStart = cells * cells * 6;
  for (let i = 0; i < original.length; i += 3) {
    const a = original[i],
      b = original[i + 1],
      c = original[i + 2];
    // Native top triangles share their upper-left cell's minimum vertex index.
    if (Math.max(a, b, c) < resolution * resolution && blocked.has(Math.min(a, b, c))) continue;
    if (i >= skirtStart) {
      const edge = Math.floor((i - skirtStart) / (cells * 6));
      const cell = Math.floor(((i - skirtStart) % (cells * 6)) / 6);
      const topCell =
        edge === 0
          ? cell
          : edge === 1
            ? (cells - 1) * resolution + cell
            : edge === 2
              ? cell * resolution
              : cell * resolution + cells - 1;
      if (skirts.has(topCell)) continue;
    }
    faceMap[i / 3] = count / 3;
    indices[count++] = a;
    indices[count++] = b;
    indices[count++] = c;
  }

  return { indices: indices.slice(0, count), faceMap };
}

export function gridHeight(grids: NativeGrid[], x: number, z: number) {
  for (const grid of grids) {
    const u = x - grid.origin.x,
      v = z - grid.origin.z;
    if (u < 0 || v < 0 || u >= grid.size || v >= grid.size) continue;
    const y = sampleGridHeightTriangle(grid.positions, grid.resolution, grid.size, u, v);
    if (y !== null) return y + grid.origin.y;
  }
  return undefined;
}

function surfaceBuffers(patch: SavedVolumePatch, sealed: boolean, data: VolumeMeshData) {
  const { positions } = data;
  const normals = new Float32Array(positions.length);
  VertexData.ComputeNormals(positions, data.indices, normals);
  const depths = new Float32Array(positions.length / 3);
  for (let i = 0; i < data.positions.length; i += 3) {
    const x = Math.max(
      0,
      Math.min(patch.nx - 1, (data.positions[i] / patch.width) * (patch.nx - 1))
    );
    const z = Math.max(
      0,
      Math.min(patch.nz - 1, (data.positions[i + 2] / patch.depth) * (patch.nz - 1))
    );
    const ix = Math.min(patch.nx - 2, Math.floor(x)),
      iz = Math.min(patch.nz - 2, Math.floor(z));
    const u = x - ix,
      v = z - iz;
    const a = patch.heights[iz * patch.nx + ix],
      b = patch.heights[iz * patch.nx + ix + 1];
    const c = patch.heights[(iz + 1) * patch.nx + ix],
      d = patch.heights[(iz + 1) * patch.nx + ix + 1];
    // Match the source grid diagonal exactly rather than its bilinear approximation.
    const top = v >= u ? a + (d - c) * u + (c - a) * v : a + (b - a) * u + (d - b) * v;
    const depth = Math.max(0, top - data.positions[i + 1] - patch.origin.y);
    depths[i / 3] = depth;
    if (depth < 0.002) {
      const dx = (((b - a) * (1 - v) + (d - c) * v) * (patch.nx - 1)) / patch.width;
      const dz = (((c - a) * (1 - u) + (d - b) * u) * (patch.nz - 1)) / patch.depth;

      const length = Math.hypot(dx, 1, dz);
      normals[i] = -dx / length;
      normals[i + 1] = 1 / length;
      normals[i + 2] = -dz / length;
    }
  }
  return {
    positions,
    normals,
    depths,
    indices: Uint32Array.from(
      exposedExcavationIndices(positions, data.indices, patch.width, patch.depth, depths, sealed)
    ),
  };
}

function attributes(positions: Float32Array, offset: VolumePoint) {
  const native = positions.slice(),
    uvs = new Float32Array((positions.length / 3) * 2);
  for (let i = 0, j = 0; i < positions.length; i += 3) {
    uvs[j++] = positions[i] / 4;
    uvs[j++] = positions[i + 2] / 4;
    native[i] += offset.x;
    native[i + 1] += offset.y;
    native[i + 2] += offset.z;
  }
  return { native, uvs };
}

export function prepareDetails(
  surfaces: DetailSurface[],
  sample: (x: number, z: number) => number | undefined,
  offsets: VolumePoint[],
  targets?: ReadonlySet<number>
) {
  const query = terrainWork('detailIndex', () => excavationSurfaceQuery(surfaces, sample));
  const ao = terrainWork('ao', () => surfaceOcclusion(surfaces, sample, query, targets));
  return terrainWork('rim', () => {
    const support = query.rimHeight;
    return surfaces.map((surface, i) => {
      if (targets && !targets.has(i)) return undefined;
      const data = buildRimGeometry(surface, support);
      if (!data.segments) return { ao: ao[i] };
      const positions = Float32Array.from(data.positions),
        indices = Uint32Array.from(data.indices),
        normals = new Float32Array(positions.length);
      VertexData.ComputeNormals(positions, indices, normals);
      return {
        ao: ao[i],
        rim: {
          positions,
          indices,
          normals,
          ...attributes(positions, offsets[i]),
          occlusion: Float32Array.from(data.occlusion),
          rocks: data.rocks,
          segments: data.segments,
        },
      };
    });
  });
}
export type ViewResult = ReturnType<typeof prepareView>;
export function prepareView(
  { sectors, grids, masks }: ViewJob,
  build: (p: SavedVolumePatch, v: VolumeVoid[]) => VolumeMeshData
) {
  sectors = viewWorkset(sectors);
  const offsets = sectors.map(({ origin, grid }) => {
    const g = grids[grid].origin;
    return { x: origin.x - g.x, y: origin.y - g.y, z: origin.z - g.z };
  });
  const surfaces = sectors.map(({ patch, grid, origin, sealed, voids, existing }) => {
    const data = existing ? undefined : terrainWork('mesh', () => build(patch, voids));
    const buffers = existing ?? terrainWork('surface', () => surfaceBuffers(patch, sealed, data!));
    const surface = {
      ...buffers,
      origin,
      width: patch.width,
      depth: patch.depth,
      seedOrigin: {
        x:
          (patch.frame ?? 'raster') === 'raster'
            ? ((patch.origin.x % 18432) + 18432) % 18432
            : patch.origin.x,
        z: patch.origin.z,
      },
    };
    const g = grids[grid];
    if (g.normals) copyExcavationTopNormals(surface, { ...g, normals: g.normals });
    return surface;
  });
  terrainWork('stitch', () => stitchExcavationNormals(surfaces));
  const targets = new Set(
    sectors.flatMap((s, i) => (s.refresh !== false || !s.existing ? [i] : []))
  );
  const details = prepareDetails(surfaces, (x, z) => gridHeight(grids, x, z), offsets, targets);
  const parts = Object.fromEntries(
    sectors.flatMap(({ patch, existing }, i) => {
      if (!targets.has(i)) return [];
      const { positions, indices, depths, normals } = surfaces[i];
      return [
        [
          patch.key,
          {
            normals,
            detail: details[i]!,
            geometry: existing
              ? undefined
              : { positions, indices, depths, ...attributes(positions, offsets[i]) },
          },
        ],
      ];
    })
  );
  return {
    parts,
    masks: terrainWork('mask', () => Object.fromEntries(masks.map((m) => [m.id, prepareMask(m)]))),
  };
}
