import type { SavedVolumePatch, ExcavationState } from './ExcavationState';
import type { TerrainChart } from './PlanetTopology';
import { frameHeadingDelta, projectTerrain, PLANET_WIDTH } from './PlanetTopology';
import { geologyBounds, geologyPoint, type GeologyRecord } from './GeologyRegistration';
import type { VolumePoint, VolumeVoid } from './VolumeTypes';

export type GeologySurface = (x: number, z: number) => number | undefined;
export function viewPoint(
  point: VolumePoint,
  record: GeologyRecord,
  chart: TerrainChart,
  surface?: GeologySurface
): VolumePoint {
  const r = record.registration;
  const anchor = r && projectTerrain(r.geographic, chart);
  return geologyPoint(point, record, chart, anchor ? surface?.(anchor.x, anchor.z) : undefined);
}
/** Native sectors only need foreign air whose registered bounds intersect them. */
export function geologyVoids(
  state: ExcavationState | undefined,
  target: SavedVolumePatch,
  chart: TerrainChart,
  surface?: GeologySurface
): VolumeVoid[] {
  const result: VolumeVoid[] = [];
  for (const source of Object.values(state?.patches ?? {})) {
    if (
      !source.registration ||
      source.key === target.key ||
      (!source.cuts.length && !source.settlements?.length)
    )
      continue;
    const bounds = geologyBounds(source, chart);
    let copy = 0;
    if (chart === 'raster')
      copy =
        Math.round((target.origin.x - (bounds.minX + bounds.maxX) / 2) / PLANET_WIDTH) *
        PLANET_WIDTH;
    if ((source.frame ?? 'raster') === chart && copy === 0) continue;
    if (
      bounds.maxX + copy <= target.origin.x ||
      bounds.minX + copy >= target.origin.x + target.width ||
      bounds.maxZ <= target.origin.z ||
      bounds.minZ >= target.origin.z + target.depth
    )
      continue;
    const origin = geologyPoint(source.origin, source, chart);
    origin.x += copy;
    const targetHeights: number[] = [];
    const anchor = projectTerrain(source.registration.geographic, chart);
    const offset =
      (surface?.(anchor.x, anchor.z) ?? source.registration.surfaceY) -
      source.registration.surfaceY;
    for (let z = 0; z < source.nz; z++)
      for (let x = 0; x < source.nx; x++) {
        const p = geologyPoint(
          {
            x: source.origin.x + (x * source.width) / (source.nx - 1),
            y: 0,
            z: source.origin.z + (z * source.depth) / (source.nz - 1),
          },
          source,
          chart
        );
        targetHeights.push(
          surface?.(p.x + copy, p.z) ?? source.heights[z * source.nx + x] + offset
        );
      }
    result.push({
      patch: source,
      targetHeights,
      origin,
      angle: frameHeadingDelta(source.frame ?? 'raster', chart, source.registration.geographic),
    });
  }
  return result;
}
