import { projectTerrain, PLANET_WIDTH, type TerrainChart } from '@/models/terrain/PlanetTopology';
import { miniMapView } from '@/models/terrain/MiniMapView';
import WorldManager from '@/models/terrain/WorldManager';
import type { MapPoint } from './AtlasCoordinates';

export interface MiniMapMarkerTarget {
  id: string;
  kind: 'waypoint' | 'entrance';
  point: MapPoint;
  label: string;
}

export interface MiniMapMarkerPosition extends MiniMapMarkerTarget {
  left: number;
  top: number;
  edge: boolean;
  /** Radians for an upward-pointing glyph; the minimap uses native chart axes. */
  rotation: number;
  distance: number;
}

/** Geographic targets and the player share the exact native tile frame used by MiniMap. */
export function miniMapMarker(
  target: MiniMapMarkerTarget,
  player: MapPoint,
  chart: TerrainChart,
  size: number,
  padding = 10
): MiniMapMarkerPosition | null {
  if (
    ![target.point.x, target.point.z, player.x, player.z, size, padding].every(Number.isFinite) ||
    size <= 0 ||
    padding < 0 ||
    padding >= size / 2
  )
    return null;
  const origin = projectTerrain(player, chart);
  const destination = projectTerrain(target.point, chart);
  // Choose the nearest longitude copy while retaining the current unshifted middle tile.
  if (chart === 'raster')
    destination.x += Math.round((origin.x - destination.x) / PLANET_WIDTH) * PLANET_WIDTH;
  const dx = destination.x - origin.x;
  const dz = destination.z - origin.z;
  const scale = size / (3 * WorldManager.chunkSize);
  const view = miniMapView(origin, size);
  const x = dx * scale;
  const y = dz * scale;
  const half = size / 2 - padding;
  // Intersect the ray from the actual player dot, not the container centre.
  let factor = 1;
  if (x > 0) factor = Math.min(factor, (half - view.left) / x);
  else if (x < 0) factor = Math.min(factor, (-half - view.left) / x);
  if (y > 0) factor = Math.min(factor, (half - view.top) / y);
  else if (y < 0) factor = Math.min(factor, (-half - view.top) / y);
  factor = Math.max(0, Math.min(1, factor));
  return {
    ...target,
    left: view.left + x * factor,
    top: view.top + y * factor,
    edge: factor < 1,
    rotation: Math.atan2(y, x) + Math.PI / 2,
    distance: Math.hypot(dx, dz),
  };
}
