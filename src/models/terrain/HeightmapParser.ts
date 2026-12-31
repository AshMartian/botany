export interface HeightmapGridResult {
  data: Float32Array;
  resolution: number;
  min: number;
  max: number;
}

export interface TerrainMeshBuffers {
  positions: Float32Array;
  indices: Uint32Array;
  uvs: Float32Array;
  mainVertexCount: number;
  mainIndexCount: number;
}

export const DEFAULT_TERRAIN_SKIRT_DEPTH = 12;

/**
 * Generates deterministic world-space procedural Mars heightmap data in [0.05, 0.95].
 * Uses the same Z orientation as parseRaw16BitHeightmap/buildTerrainMeshBuffers so
 * adjacent chunks share bit-for-bit identical heights along X and Z borders when
 * called with the same global noise2D function.
 */
export function generateProceduralHeightmap(params: {
  chunkX: number;
  chunkY: number;
  chunkSize: number;
  resolution: number;
  noise2D: (x: number, y: number) => number;
}): Float32Array {
  const { chunkX, chunkY, chunkSize, resolution, noise2D } = params;
  const data = new Float32Array(resolution * resolution);
  const spacing = chunkSize / (resolution - 1);

  for (let row = 0; row < resolution; row++) {
    const meshZ = resolution - 1 - row;
    const worldZ =
      meshZ === resolution - 1 ? (chunkY + 1) * chunkSize : chunkY * chunkSize + meshZ * spacing;

    for (let x = 0; x < resolution; x++) {
      const worldX =
        x === resolution - 1 ? (chunkX + 1) * chunkSize : chunkX * chunkSize + x * spacing;

      // Specify amplitudes in metres. On the 512 m vertical scale the old
      // 0.25 and 0.08 detail weights alone displaced the surface by up to
      // 128 m and 41 m. Keep the same mean datum and three simplex samples.
      const basin = 28 * noise2D(worldX / 455, worldZ / 455);
      const ridge = 19 * noise2D(worldX / 190, worldZ / 190);
      // Rotate the small spurs so they break up the larger lattice directions.
      const spur =
        2.4 * noise2D((0.8 * worldX + 0.6 * worldZ) / 57, (0.8 * worldZ - 0.6 * worldX) / 57);
      data[row * resolution + x] = 0.425 + (basin + ridge + spur) / 512;
    }
  }

  return data;
}

/**
 * Parses a raw 16-bit unsigned little-endian heightmap buffer into normalized [0, 1] floats.
 * Matches the Mars patch_Z_X.raw orientation where Z is reversed (top-to-bottom -> size-1..0).
 */
export function parseRaw16BitHeightmap(buffer: ArrayBuffer): HeightmapGridResult {
  if (buffer.byteLength < 2) {
    throw new Error(`Heightmap buffer too small: ${buffer.byteLength} bytes`);
  }

  const bytes = new Uint8Array(buffer);
  const pixelCount = Math.floor(bytes.length / 2);
  const resolution = Math.round(Math.sqrt(pixelCount));

  if (resolution * resolution * 2 !== bytes.length) {
    throw new Error(
      `Invalid heightmap byte length ${buffer.byteLength}: expected square 16-bit grid`
    );
  }

  const data = new Float32Array(resolution * resolution);
  let byteIndex = 0;
  let min = 1;
  let max = 0;

  for (let z = resolution - 1; z >= 0; z--) {
    for (let x = 0; x < resolution; x++) {
      const rawHeight = (bytes[byteIndex + 1] * 256 + bytes[byteIndex]) / 65535;
      const clamped = Number.isFinite(rawHeight) ? rawHeight : 0;
      data[x + z * resolution] = clamped;
      if (clamped < min) min = clamped;
      if (clamped > max) max = clamped;
      byteIndex += 2;
    }
  }

  return { data, resolution, min, max };
}

/**
 * Deterministic world-space surface detail, shared by interior and border vertices.
 */
export function computeSubtleSurfaceNoise(worldX: number, worldZ: number): number {
  const scale = 0.01;
  return (Math.sin(worldX * scale) * Math.cos(worldZ * scale) + 1) / 2;
}

interface TerrainGrid {
  heightmapData: Float32Array;
  chunkX: number;
  chunkY: number;
  chunkSize: number;
  resolution: number;
  heightScale: number;
}

function visitTerrainGrid(
  { heightmapData, chunkX, chunkY, chunkSize, resolution, heightScale }: TerrainGrid,
  write: (index: number, x: number, y: number, z: number) => void
) {
  const spacing = chunkSize / (resolution - 1);

  for (let z = 0; z < resolution; z++) {
    const localZ = z === resolution - 1 ? chunkSize : z * spacing;
    for (let x = 0; x < resolution; x++) {
      const localX = x === resolution - 1 ? chunkSize : x * spacing;
      const heightIndex = (resolution - 1 - z) * resolution + x;

      let height = 0;
      if (heightIndex < heightmapData.length) {
        const rawHeight = heightmapData[heightIndex];
        height = Number.isFinite(rawHeight) ? rawHeight * heightScale : 0;
      }

      // Evaluate detail on the whole surface. Suppressing it on the perimeter
      // creates a trench at every patch border even when shared heights match.
      // Pin endpoints to exact world coordinates, as in the procedural source.
      const worldX = x === resolution - 1 ? (chunkX + 1) * chunkSize : chunkX * chunkSize + localX;
      const worldZ = z === resolution - 1 ? (chunkY + 1) * chunkSize : chunkY * chunkSize + localZ;
      height += computeSubtleSurfaceNoise(worldX, worldZ) * 5;

      write(z * resolution + x, localX, height, localZ);
    }
  }
}

/** Native height-only buffer for unloaded simulation. No skirts, indices or GPU data. */
export function buildTerrainHeights(params: TerrainGrid): Float32Array {
  const heights = new Float32Array(params.resolution ** 2);
  visitTerrainGrid(params, (index, _x, y) => {
    heights[index] = y;
  });
  return heights;
}

/**
 * Builds typed-array mesh buffers (positions, indices, uvs) for a terrain chunk,
 * including downward perimeter skirts appended AFTER the main grid vertices so
 * main grid vertex indices `z * resolution + x` (`0 .. resolution*resolution - 1`)
 * remain 100% unchanged for TerrainModificationManager.
 */
export function buildTerrainMeshBuffers(
  params: TerrainGrid & { skirtDepth?: number }
): TerrainMeshBuffers {
  const { resolution, skirtDepth = DEFAULT_TERRAIN_SKIRT_DEPTH } = params;
  const hasSkirt = skirtDepth > 0;
  const mainVertexCount = resolution * resolution;
  const skirtVertexCount = hasSkirt ? 4 * resolution : 0;
  const totalVertexCount = mainVertexCount + skirtVertexCount;

  const mainQuadCount = (resolution - 1) * (resolution - 1);
  const mainIndexCount = mainQuadCount * 6;
  const skirtIndexCount = hasSkirt ? 4 * (resolution - 1) * 6 : 0;
  const totalIndexCount = mainIndexCount + skirtIndexCount;

  const positions = new Float32Array(totalVertexCount * 3);
  const uvs = new Float32Array(totalVertexCount * 2);
  const indices = new Uint32Array(totalIndexCount);

  visitTerrainGrid(params, (index, x, y, z) => {
    positions[index * 3] = x;
    positions[index * 3 + 1] = y;
    positions[index * 3 + 2] = z;
    uvs[index * 2] = (index % resolution) / (resolution - 1);
    uvs[index * 2 + 1] = Math.floor(index / resolution) / (resolution - 1);
  });

  let indexOffset = 0;
  for (let z = 0; z < resolution - 1; z++) {
    for (let x = 0; x < resolution - 1; x++) {
      const bottomLeft = z * resolution + x;
      const bottomRight = bottomLeft + 1;
      const topLeft = (z + 1) * resolution + x;
      const topRight = topLeft + 1;

      indices[indexOffset++] = bottomLeft;
      indices[indexOffset++] = bottomRight;
      indices[indexOffset++] = topRight;

      indices[indexOffset++] = bottomLeft;
      indices[indexOffset++] = topRight;
      indices[indexOffset++] = topLeft;
    }
  }

  if (hasSkirt) {
    // Skirt vertex layout (all appended after mainVertexCount):
    // [0 * res .. 1 * res - 1]: South edge (z = 0, x = 0..res-1)
    // [1 * res .. 2 * res - 1]: North edge (z = res-1, x = 0..res-1)
    // [2 * res .. 3 * res - 1]: West edge  (x = 0, z = 0..res-1)
    // [3 * res .. 4 * res - 1]: East edge  (x = res-1, z = 0..res-1)
    const southStart = mainVertexCount;
    const northStart = mainVertexCount + resolution;
    const westStart = mainVertexCount + 2 * resolution;
    const eastStart = mainVertexCount + 3 * resolution;

    const writeSkirtVertex = (mainIdx: number, skirtIdx: number) => {
      positions[skirtIdx * 3] = positions[mainIdx * 3];
      positions[skirtIdx * 3 + 1] = positions[mainIdx * 3 + 1] - skirtDepth;
      positions[skirtIdx * 3 + 2] = positions[mainIdx * 3 + 2];
      uvs[skirtIdx * 2] = uvs[mainIdx * 2];
      uvs[skirtIdx * 2 + 1] = uvs[mainIdx * 2 + 1];
    };

    for (let i = 0; i < resolution; i++) {
      writeSkirtVertex(i, southStart + i);
      writeSkirtVertex((resolution - 1) * resolution + i, northStart + i);
      writeSkirtVertex(i * resolution, westStart + i);
      writeSkirtVertex(i * resolution + (resolution - 1), eastStart + i);
    }

    // South skirt (z = 0, outward normal -Z)
    for (let x = 0; x < resolution - 1; x++) {
      const e0 = x;
      const e1 = x + 1;
      const s0 = southStart + x;
      const s1 = southStart + x + 1;
      indices[indexOffset++] = e0;
      indices[indexOffset++] = s0;
      indices[indexOffset++] = s1;
      indices[indexOffset++] = e0;
      indices[indexOffset++] = s1;
      indices[indexOffset++] = e1;
    }

    // North skirt (z = res - 1, outward normal +Z)
    for (let x = 0; x < resolution - 1; x++) {
      const e0 = (resolution - 1) * resolution + x;
      const e1 = e0 + 1;
      const s0 = northStart + x;
      const s1 = northStart + x + 1;
      indices[indexOffset++] = e0;
      indices[indexOffset++] = e1;
      indices[indexOffset++] = s1;
      indices[indexOffset++] = e0;
      indices[indexOffset++] = s1;
      indices[indexOffset++] = s0;
    }

    // West skirt (x = 0, outward normal -X)
    for (let z = 0; z < resolution - 1; z++) {
      const e0 = z * resolution;
      const e1 = (z + 1) * resolution;
      const s0 = westStart + z;
      const s1 = westStart + z + 1;
      indices[indexOffset++] = e0;
      indices[indexOffset++] = e1;
      indices[indexOffset++] = s1;
      indices[indexOffset++] = e0;
      indices[indexOffset++] = s1;
      indices[indexOffset++] = s0;
    }

    // East skirt (x = res - 1, outward normal +X)
    for (let z = 0; z < resolution - 1; z++) {
      const e0 = z * resolution + (resolution - 1);
      const e1 = (z + 1) * resolution + (resolution - 1);
      const s0 = eastStart + z;
      const s1 = eastStart + z + 1;
      indices[indexOffset++] = e0;
      indices[indexOffset++] = s0;
      indices[indexOffset++] = s1;
      indices[indexOffset++] = e0;
      indices[indexOffset++] = s1;
      indices[indexOffset++] = e1;
    }
  }

  return { positions, indices, uvs, mainVertexCount, mainIndexCount };
}

/**
 * Updates appended perimeter skirt vertex Y positions to stay `skirtDepth` below
 * their corresponding main grid edge vertices after seam stitching or edge edits.
 */
export function syncSkirtVertexHeights(
  positions: Float32Array,
  resolution: number,
  skirtDepth = DEFAULT_TERRAIN_SKIRT_DEPTH
): void {
  const mainVertexCount = resolution * resolution;
  const expectedLength = (mainVertexCount + 4 * resolution) * 3;
  if (positions.length < expectedLength) return;

  const southStart = mainVertexCount;
  const northStart = mainVertexCount + resolution;
  const westStart = mainVertexCount + 2 * resolution;
  const eastStart = mainVertexCount + 3 * resolution;

  for (let i = 0; i < resolution; i++) {
    positions[(southStart + i) * 3 + 1] = positions[i * 3 + 1] - skirtDepth;
    positions[(northStart + i) * 3 + 1] =
      positions[((resolution - 1) * resolution + i) * 3 + 1] - skirtDepth;
    positions[(westStart + i) * 3 + 1] = positions[i * resolution * 3 + 1] - skirtDepth;
    positions[(eastStart + i) * 3 + 1] =
      positions[(i * resolution + (resolution - 1)) * 3 + 1] - skirtDepth;
  }
}

/**
 * Copies main-grid perimeter vertex normals onto their corresponding skirt vertices
 * so terrain edges render without a vertical-face normal crease.
 */
export function copyEdgeNormalsToSkirt(normals: Float32Array, resolution: number): void {
  const mainVertexCount = resolution * resolution;
  const expectedLength = (mainVertexCount + 4 * resolution) * 3;
  if (normals.length < expectedLength) return;

  const southStart = mainVertexCount;
  const northStart = mainVertexCount + resolution;
  const westStart = mainVertexCount + 2 * resolution;
  const eastStart = mainVertexCount + 3 * resolution;

  const copyNormal = (srcIdx: number, dstIdx: number) => {
    normals[dstIdx * 3] = normals[srcIdx * 3];
    normals[dstIdx * 3 + 1] = normals[srcIdx * 3 + 1];
    normals[dstIdx * 3 + 2] = normals[srcIdx * 3 + 2];
  };

  for (let i = 0; i < resolution; i++) {
    copyNormal(i, southStart + i);
    copyNormal((resolution - 1) * resolution + i, northStart + i);
    copyNormal(i * resolution, westStart + i);
    copyNormal(i * resolution + (resolution - 1), eastStart + i);
  }
}
