import { parseRaw16BitHeightmap, buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import { sampleGridHeightBilinear } from '@/models/terrain/TerrainHeightSampler';
import type { TerrainChunkData } from '@/stores/terrainStore';
import { TERRAIN_HEIGHT_SCALE } from './AtlasCoordinates';

export interface SurveyTile {
  x: number;
  z: number;
  positions: ArrayLike<number> | null;
  resolution: number;
  source: 'live terrain' | 'heightmap' | 'unavailable';
}
export function buildSurveyPositions(
  buffer: ArrayBuffer,
  x: number,
  z: number,
  edits: TerrainChunkData | null
): { positions: Float32Array; resolution: number } {
  const { data, resolution } = parseRaw16BitHeightmap(buffer);
  const { positions } = buildTerrainMeshBuffers({
    heightmapData: data,
    chunkX: x,
    chunkY: z,
    chunkSize: 128,
    resolution,
    heightScale: TERRAIN_HEIGHT_SCALE,
    skirtDepth: 0,
  });
  // Edits use the gameplay mesh grid; only apply matching grid coordinates.
  if (edits && resolution === edits.width && resolution === edits.height) {
    for (const v of edits.vertexData) {
      if (
        typeof v.height === 'number' &&
        Number.isFinite(v.height) &&
        v.x >= 0 &&
        v.y >= 0 &&
        v.x < resolution &&
        v.y < resolution
      )
        positions[(v.y * resolution + v.x) * 3 + 1] = v.height;
    }
  }
  return { positions, resolution };
}
export function sampleSurvey(tile: SurveyTile, x: number, z: number): number | null {
  return tile.positions
    ? sampleGridHeightBilinear(
        tile.positions,
        tile.resolution,
        128,
        x - tile.x * 128,
        z - tile.z * 128
      )
    : null;
}
