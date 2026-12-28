import {
  footprintPolygon,
  rotationYaw,
  type FoundationFootprint,
} from '@/models/building/FoundationFootprint';
import {
  chartAt,
  projectTerrain,
  unprojectTerrain,
  type PlanetPoint,
  type TerrainChart,
} from '@/models/terrain/PlanetTopology';

/** Project the existing paid foundation outline; never reinterpret geographic degrees as local lengths. */
export function mapStructureFootprint(
  point: PlanetPoint,
  footprint: FoundationFootprint | undefined,
  radius: number,
  rotation?: { x: number; y: number; z: number; w: number },
  chart: TerrainChart = chartAt(point)
): PlanetPoint[] {
  const center = projectTerrain(point, chart);
  const shape = footprint ?? { shape: 'round' as const, width: radius * 2, depth: radius * 2 };
  return footprintPolygon(shape, center.x, center.z, rotationYaw(rotation)).map((vertex) =>
    unprojectTerrain(vertex, chart)
  );
}
