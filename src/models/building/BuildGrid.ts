import { CELL } from '@/models/machines/Irrigation';
import {
  resourcePosition,
  resourceToLocal,
  type Point2,
  type SpatialContext,
} from '@/models/machines/Spatial';

export const BUILD_GRID_CELL = CELL;
export const BUILD_GRID_SNAP = CELL / 4;
export type BuildGridMode = 'off' | 'guides' | 'snap';
export const isBuildGridMode = (value: unknown): value is BuildGridMode =>
  value === 'off' || value === 'guides' || value === 'snap';

/** The water resource frame survives floating origin shifts. Call only for a
 * fresh ground input, never a saved pose or history restore. */
export function snapBuildPoint<T extends Point2>(point: T, context: SpatialContext): T {
  const p = resourcePosition(point, context);
  return {
    ...point,
    ...resourceToLocal(
      {
        x: Math.round(p.x / BUILD_GRID_SNAP) * BUILD_GRID_SNAP,
        z: Math.round(p.z / BUILD_GRID_SNAP) * BUILD_GRID_SNAP,
      },
      context
    ),
  };
}
