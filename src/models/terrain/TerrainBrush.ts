import alea from 'alea';
import { createNoise2D } from 'simplex-noise';

const fracture = createNoise2D(alea('mars-fracture-v1'));
export const fractureAt = (gx: number, gz: number) => fracture(gx * 0.71, gz * 0.71);

export interface BrushSample {
  x: number;
  z: number;
  vertexIndex: number;
  delta: number;
}

export interface NeighborOffset {
  chunkX: number;
  chunkY: number;
  centerX: number;
  centerZ: number;
}

/**
 * Positive fill keeps quadratic falloff. Excavation offsets a rounded cut with a
 * discontinuous ring of displaced spoil. Sample in global vertex coordinates
 * so a shared vertex gets exactly the same delta on both sides of a seam.
 */
export function computeBrushSamples(params: {
  centerX: number;
  centerZ: number;
  radiusInVertices: number;
  resolution: number;
  heightDelta: number;
  chunkX?: number;
  chunkY?: number;
  minDeltaThreshold?: number;
}): BrushSample[] {
  const {
    centerX,
    centerZ,
    radiusInVertices,
    resolution,
    heightDelta,
    chunkX = 0,
    chunkY = 0,
    minDeltaThreshold = 0.01,
  } = params;

  if (radiusInVertices <= 0 || heightDelta === 0) return [];

  const samples: BrushSample[] = [];
  const radiusSq = radiusInVertices * radiusInVertices;
  const minZ = Math.max(0, centerZ - radiusInVertices);
  const maxZ = Math.min(resolution - 1, centerZ + radiusInVertices);
  const minX = Math.max(0, centerX - radiusInVertices);
  const maxX = Math.min(resolution - 1, centerX + radiusInVertices);

  for (let z = minZ; z <= maxZ; z++) {
    for (let x = minX; x <= maxX; x++) {
      const distSq = (x - centerX) ** 2 + (z - centerZ) ** 2;
      if (distSq > radiusSq) continue;

      const u = Math.sqrt(distSq) / radiusInVertices;
      let falloff = (1 - u) ** 2;
      if (heightDelta < 0) {
        const gx = chunkX * (resolution - 1) + x;
        const gz = chunkY * (resolution - 1) + z;
        const chip = fractureAt(gx, gz);
        const bowl = (1 - u * u) ** 4 * (1 + chip * u * 0.35);
        const rim = Math.max(0, 1 - ((u - 0.75) / 0.25) ** 2);
        falloff = bowl - rim * (0.1 + 0.055 * chip);
      }
      const scaledDelta = heightDelta * falloff;

      if (Math.abs(scaledDelta) < minDeltaThreshold) continue;

      samples.push({
        x,
        z,
        vertexIndex: z * resolution + x,
        delta: scaledDelta,
      });
    }
  }

  return samples;
}

/**
 * Returns neighboring chunk coordinates and shifted brush center coordinates
 * when a brush overlaps chunk borders so seams stay watertight.
 */
export function getAffectedNeighborChunks(params: {
  chunkX: number;
  chunkY: number;
  centerX: number;
  centerZ: number;
  radiusInVertices: number;
  resolution: number;
}): NeighborOffset[] {
  const { chunkX, chunkY, centerX, centerZ, radiusInVertices, resolution } = params;
  const maxIdx = resolution - 1;

  const nearLeft = centerX - radiusInVertices <= 0;
  const nearRight = centerX + radiusInVertices >= maxIdx;
  const nearTop = centerZ - radiusInVertices <= 0;
  const nearBottom = centerZ + radiusInVertices >= maxIdx;

  const neighbors: NeighborOffset[] = [];
  if (nearLeft) neighbors.push({ chunkX: chunkX - 1, chunkY, centerX: centerX + maxIdx, centerZ });
  if (nearRight) neighbors.push({ chunkX: chunkX + 1, chunkY, centerX: centerX - maxIdx, centerZ });
  if (nearTop) neighbors.push({ chunkX, chunkY: chunkY - 1, centerX, centerZ: centerZ + maxIdx });
  if (nearBottom)
    neighbors.push({ chunkX, chunkY: chunkY + 1, centerX, centerZ: centerZ - maxIdx });

  if (nearLeft && nearTop) {
    neighbors.push({
      chunkX: chunkX - 1,
      chunkY: chunkY - 1,
      centerX: centerX + maxIdx,
      centerZ: centerZ + maxIdx,
    });
  }
  if (nearRight && nearTop) {
    neighbors.push({
      chunkX: chunkX + 1,
      chunkY: chunkY - 1,
      centerX: centerX - maxIdx,
      centerZ: centerZ + maxIdx,
    });
  }
  if (nearLeft && nearBottom) {
    neighbors.push({
      chunkX: chunkX - 1,
      chunkY: chunkY + 1,
      centerX: centerX + maxIdx,
      centerZ: centerZ - maxIdx,
    });
  }
  if (nearRight && nearBottom) {
    neighbors.push({
      chunkX: chunkX + 1,
      chunkY: chunkY + 1,
      centerX: centerX - maxIdx,
      centerZ: centerZ - maxIdx,
    });
  }

  return neighbors;
}
