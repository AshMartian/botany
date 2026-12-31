/** Geographic addresses remain the atlas's equirectangular raster; terrain charts are separate. */
export const PLANET_WIDTH = 18432,
  PLANET_HEIGHT = 9216;
export const CAP_CHART_EDGE = 1280;
export type TerrainChart = 'raster' | 'north' | 'south';
export interface PlanetPoint {
  x: number;
  z: number;
}
const wrap = (n: number, size: number) => ((n % size) + size) % size;
export function normalizeGeographic(point: PlanetPoint): PlanetPoint {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.z)) return { x: 0, z: PLANET_HEIGHT / 2 };
  let x = point.x,
    z = wrap(point.z, PLANET_HEIGHT * 2);
  if (z > PLANET_HEIGHT) {
    z = PLANET_HEIGHT * 2 - z;
    x += PLANET_WIDTH / 2;
  }
  return { x: z === 0 || z === PLANET_HEIGHT ? 0 : wrap(x, PLANET_WIDTH), z };
}
/** Recovered Mars raster starts at the antimeridian (the legacy TIFF/RAW
 * convention), not Greenwich. Saved raster/chart coordinates stay unchanged. */
export function fromGeographicDegrees(point: { latitude: number; longitude: number }): PlanetPoint {
  if (
    !Number.isFinite(point.latitude) ||
    Math.abs(point.latitude) > 90 ||
    !Number.isFinite(point.longitude)
  )
    throw new RangeError('Invalid Mars geographic coordinate');
  return normalizeGeographic({
    x: (wrap(point.longitude + 180, 360) / 360) * PLANET_WIDTH,
    z: ((90 - point.latitude) / 180) * PLANET_HEIGHT,
  });
}
export function toGeographicDegrees(point: PlanetPoint): { latitude: number; longitude: number } {
  const p = normalizeGeographic(point);
  return {
    latitude: 90 - (p.z / PLANET_HEIGHT) * 180,
    longitude: (p.x / PLANET_WIDTH) * 360 - 180,
  };
}
export function chartAt(point: PlanetPoint): TerrainChart {
  const { z } = normalizeGeographic(point);
  return z <= CAP_CHART_EDGE ? 'north' : z >= PLANET_HEIGHT - CAP_CHART_EDGE ? 'south' : 'raster';
}
/** Polar azimuthal equidistant projection, R = width/2π = height/π in existing game units. */
export function projectTerrain(point: PlanetPoint, chart: TerrainChart): PlanetPoint {
  const p = normalizeGeographic(point);
  if (chart === 'raster') return p;
  const r = chart === 'north' ? p.z : PLANET_HEIGHT - p.z;
  const longitude = (p.x / PLANET_WIDTH) * Math.PI * 2;
  return { x: r * Math.sin(longitude), z: (chart === 'north' ? 1 : -1) * r * Math.cos(longitude) };
}
export function unprojectTerrain(point: PlanetPoint, chart: TerrainChart): PlanetPoint {
  if (chart === 'raster') return normalizeGeographic(point);
  const r = Math.hypot(point.x, point.z);
  const x =
    r < 1e-9
      ? 0
      : (Math.atan2(point.x, (chart === 'north' ? 1 : -1) * point.z) / (Math.PI * 2)) *
        PLANET_WIDTH;
  return normalizeGeographic({ x, z: chart === 'north' ? r : PLANET_HEIGHT - r });
}

/** Parallel chart axes differ by longitude; preserve movement and camera heading when rebasing. */
export function frameHeadingDelta(
  from: TerrainChart,
  to: TerrainChart,
  point: PlanetPoint
): number {
  const lambda = (normalizeGeographic(point).x / PLANET_WIDTH) * Math.PI * 2;
  const angle = (chart: TerrainChart) =>
    chart === 'north' ? lambda : chart === 'south' ? -lambda : 0;
  return angle(to) - angle(from);
}
