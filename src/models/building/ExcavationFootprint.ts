import type { ProductionState } from '../machines/Production';
import type { Point2 } from '../machines/Spatial';
import { openCuts } from '../terrain/ExcavationSupport';
import { PLANET_WIDTH, type TerrainChart } from '../terrain/PlanetTopology';
import { quarryInFrame } from '../terrain/QuarryPlan';
import type { VolumePoint } from '../terrain/VolumeTypes';
import { foundationFootings } from './FoundationFootprint';
import { touchesOutline } from './PadPolygon';
import { boundaryOutline, type previewBoundary } from './StructureBoundaries';

type Candidate = ReturnType<typeof previewBoundary>;
export type DigZone = { id: string; kind: 'opening' | 'cut'; points: Point2[] };

// The projected axis plus the brush radius bounds a tilted bore as well as a scoop.
// Circumscribe the circle so an edge between samples never cuts into a support.
function capsule(center: Point2, axis: Point2, radius: number) {
  const angle = Math.atan2(axis.z, axis.x);
  const result: Point2[] = [];
  for (const sign of [1, -1])
    for (let i = 0; i <= 12; i++) {
      const a = angle + ((i - 6) * Math.PI) / 12;
      result.push({
        x: center.x + sign * (axis.x + (radius * Math.cos(a)) / Math.cos(Math.PI / 24)),
        z: center.z + sign * (axis.z + (radius * Math.sin(a)) / Math.cos(Math.PI / 24)),
      });
    }
  return result;
}

/** Assigned openings reserve ground. Actual missing support survives relocation.
 * Return the same engine-space polygons to validation and the drone. */
export function excavationZones(
  candidate: Candidate,
  state: Pick<ProductionState, 'excavation' | 'units'>,
  global: VolumePoint,
  frame: TerrainChart,
  moving?: string
): DigZone[] {
  if (candidate.foundationId) return [];
  const result: DigZone[] = [];
  const { position, radius } = candidate;
  const local = (p: Point2) => ({
    x: position.x + (p.x - global.x),
    z: position.z + (p.z - global.z),
  });
  let contours = candidate.contours;
  const outlines = () => (contours ??= [boundaryOutline(candidate)]);
  for (const [id, unit] of Object.entries(state.units ?? {})) {
    if (id === moving || !unit.quarryPlan) continue;
    const points = quarryInFrame(unit.quarryPlan, frame, undefined, global).opening.map(local);
    if (outlines().some((shape) => touchesOutline(shape, points)))
      result.push({ kind: 'opening', id, points });
  }
  if (!state.excavation) return result;
  const piers =
    candidate.blueprintId === 'terrain_pad_01'
      ? foundationFootings(candidate.shape, candidate.yaw).map((p) => ({
          x: p.x + position.x,
          z: p.z + position.z,
        }))
      : undefined;
  const seen = new Set<string>();
  for (const { cut } of openCuts(state.excavation, frame, { ...global, radius: radius + 0.8 })) {
    if (seen.has(cut.id)) continue;
    seen.add(cut.id);
    const axis = cut.axis ?? { x: 0, y: 0, z: 0 };
    const rise = Math.abs(axis.y);
    const gap = Math.max(global.y - 40 - cut.center.y - rise, cut.center.y - rise - global.y, 0);
    if (gap > cut.radius) continue;
    const center = local(cut.center);
    if (frame === 'raster')
      center.x += Math.round((position.x - center.x) / PLANET_WIDTH) * PLANET_WIDTH;
    const margin = Math.sqrt(cut.radius ** 2 - gap ** 2) + (piers ? 0.55 : 0.7);
    if (
      Math.hypot(center.x - position.x, center.z - position.z) >
      radius + Math.hypot(axis.x, axis.z) + margin * 1.01
    )
      continue;
    const points = capsule(center, axis, margin);
    if (
      piers
        ? piers.some((p) => touchesOutline(points, [p]))
        : outlines().some((shape) => touchesOutline(shape, points))
    )
      result.push({ kind: 'cut', id: cut.id, points });
  }
  return result;
}
