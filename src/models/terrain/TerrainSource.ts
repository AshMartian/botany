import { createNoise2D } from 'simplex-noise';
import alea from 'alea';
import { generateProceduralHeightmap } from './HeightmapParser';
import { marsPatch } from './MarsPatch';

export const TERRAIN_RESOLUTION = 128;
export const TERRAIN_HEIGHT_SCALE = 512;
const noise2D = createNoise2D(alea('mars_global_terrain'));

export function validTerrainBase(grid?: Float32Array): grid is Float32Array {
  // An IndexedDB structured clone can come from another JavaScript realm.
  return (
    ArrayBuffer.isView(grid) &&
    Object.prototype.toString.call(grid) === '[object Float32Array]' &&
    grid.length === TERRAIN_RESOLUTION ** 2 &&
    grid.every(Number.isFinite)
  );
}

/** The same immutable source for streamed meshes and unloaded simulation. */
export async function terrainBase(
  chunkX: number,
  chunkY: number,
  chunkSize: number,
  saved?: Float32Array
): Promise<Float32Array> {
  if (validTerrainBase(saved)) return saved;
  if (chunkX < 0 || chunkX >= 144 || chunkY < 0 || chunkY >= 72)
    throw new Error(`Invalid chunk coordinates: ${chunkX},${chunkY}`);
  try {
    return await marsPatch(chunkX, chunkY);
  } catch {
    return generateProceduralHeightmap({
      chunkX,
      chunkY,
      chunkSize,
      resolution: TERRAIN_RESOLUTION,
      noise2D,
    });
  }
}

/** Edits are absolute metres in native vertex order, including zero and negative heights. */
export function applyTerrainHeights(
  target: Float32Array,
  edits: readonly { x: number; y: number; height?: number }[],
  stride: 1 | 3
) {
  const resolution = TERRAIN_RESOLUTION;
  let changed = false;
  for (const { x, y, height } of edits) {
    if (
      typeof height === 'number' &&
      Number.isFinite(height) &&
      Number.isInteger(x) &&
      x >= 0 &&
      x < resolution &&
      Number.isInteger(y) &&
      y >= 0 &&
      y < resolution
    ) {
      target[(y * resolution + x) * stride + (stride === 3 ? 1 : 0)] = height;
      changed = true;
    }
  }
  return changed;
}
