import { ExcavationPending } from './ExcavationJobs';
import {
  BoreTerrainUnavailable,
  forward,
  atlasBearing,
  BORE_HEIGHT,
  BORE_RADIUS,
  BORE_STEP,
  type BoreCut,
} from '@/models/machines/Borer';
import type { ProductionState } from '@/models/machines/Production';
import { activeOreFrame, orePointToEngine } from '@/models/terrain/OreCoordinates';
import { brushHitsColumn, intersectsExcavationSupport } from '@/models/terrain/ExcavationSupport';
import { rubbleWorkKey } from '@/models/terrain/BackhoeWorkPlan';
import { cutRoots } from '@/models/biology/RootNetwork';
import type { ExcavationService } from './ExcavationService';
import type { WorldPoint } from '@/models/machines/Spatial';

export function boreSurface(p: WorldPoint) {
  if (activeOreFrame() !== 'raster')
    throw new BoreTerrainUnavailable('Return to the main surface map to operate TBM-1.');
  const local = orePointToEngine(p);
  const surface = window.terrainManager?.sampleHeightAtEngine(local.x, local.z)?.y;
  if (surface === undefined || !Number.isFinite(surface))
    throw new BoreTerrainUnavailable('Move closer to load the tunnel terrain.');
  return surface;
}
// Only offer alternatives on failed installation. Never redirect a paid
// launch or mutate terrain while probing a nearby bearing.
export function launchPoint(
  center: WorldPoint,
  heading: number,
  state: ProductionState,
  excavation: Pick<ExcavationService, 'supports'>,
  surface = boreSurface
) {
  const inspect = (yaw: number) => {
    const dir = forward(yaw, 0);
    const start = { x: center.x + dir.x * 6, y: center.y, z: center.z + dir.z * 6 };
    start.y = surface(start);
    const approach = { id: 'portal', center: start, radius: BORE_RADIUS };
    if (excavation.supports(undefined, start).some((c) => brushHitsColumn(approach, c)))
      return 'Entrance blocked';
    if (
      intersectsExcavationSupport(state.excavation, [
        { ...start, radius: 1.3, top: start.y + 1, bottom: start.y - 0.25 },
      ])
    )
      return 'Open cut at entrance';
    return start;
  };
  const start = inspect(heading);
  if (typeof start !== 'string') return start;
  for (let angle = 10; angle <= 90; angle += 10) {
    for (const candidate of [heading + angle, heading - angle]) {
      try {
        if (typeof inspect(candidate) === 'string') continue;
      } catch (error) {
        if (error instanceof BoreTerrainUnavailable) continue;
        throw error;
      }
      throw Error(
        `${start} · try a launch heading of ${Math.round(atlasBearing(candidate)) % 360}°. Kit retained.`
      );
    }
  }
  throw Error(start + ' · rotate the heading or choose another dock. Kit retained.');
}

/** Cut to the face of the rotating head. Overlap successive cylinders at bends.
 * The floor follows the grade while leaving a central channel between the tracks. */
export function physicalBore(excavation: ExcavationService, state: ProductionState): BoreCut {
  return (from, to, dir) => {
    if (to.y > boreSurface(to) + 0.18)
      throw Error('Above ground · lower the head to stay on the slope');
    // A pitched mast projects the cutter farther forward on a descent.
    const half = (BORE_STEP + 2.15 - BORE_HEIGHT * Math.min(0, dir.y)) / 2;
    const axis = { x: dir.x * half, y: dir.y * half, z: dir.z * half };
    const center = { x: from.x + axis.x, y: from.y + axis.y + BORE_HEIGHT, z: from.z + axis.z };
    for (const point of [
      from,
      to,
      { x: center.x + axis.x, y: center.y + axis.y - BORE_HEIGHT, z: center.z + axis.z },
    ]) {
      if (boreSurface(point) - point.y > 23) throw Error('24 m depth limit · raise the cutter');
    }
    // A packed kit can be redeployed on the same dock. A stroke number
    // scoped to this rig would collide with the first tunnel's brush IDs.
    const id = 'tbm-v2:' + JSON.stringify([center.x, center.y, center.z, axis.x, axis.y, axis.z]);
    const brush = { id, center, axis, radius: BORE_RADIUS };
    if (excavation.supports(undefined, center).some((c) => brushHitsColumn(brush, c)))
      throw Error('Protected structure ahead · turn or reverse');
    let result: ReturnType<ExcavationService['cut']>;
    try {
      result = excavation.cut(state, center, brush.radius, false, id, axis);
    } catch (error) {
      if (error instanceof ExcavationPending) throw new BoreTerrainUnavailable(error.message);
      throw error;
    }
    if (!result.removedVolume) return [];
    const key = rubbleWorkKey(center);
    const loose = { ...result.state.autoRemainder };
    loose[key] = (loose[key] ?? 0) + result.regolithVolume;
    if (loose[key] > 4096) throw Error('Collect loose regolith before extending this tunnel.');
    result.state.autoRemainder = loose;
    state.excavation = result.state;
    state.ore = result.ore;
    cutRoots(state.biology, result.rootVolumes);
    return Object.keys(result.removedRegions).filter((k) => result.removedRegions[k] > 1e-6);
  };
}
