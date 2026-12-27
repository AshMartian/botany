import type { Point2 } from '@/models/machines/Spatial';
import WorldManager from './WorldManager';
/** The displayed middle tile and marker use the same unshifted world chunk. */
export function miniMapView(position: Point2, size: number) {
  const chunkX = Math.floor(position.x / WorldManager.chunkSize),
    chunkZ = Math.floor(position.z / WorldManager.chunkSize),
    cell = size / 3;
  return {
    chunkX,
    chunkZ,
    left: (1 + position.x / WorldManager.chunkSize - chunkX) * cell - size / 2,
    top: (1 + position.z / WorldManager.chunkSize - chunkZ) * cell - size / 2,
    tiles: Array.from({ length: 9 }, (_, i) => {
      const row = Math.floor(i / 3),
        col = i % 3,
        x = chunkX + col - 1,
        z = chunkZ + row - 1;
      return { row, col, x, z, valid: x >= 0 && x < 144 && z >= 0 && z < 72 };
    }),
  };
}
