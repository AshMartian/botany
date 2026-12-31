import { geologyGeographic, type GeologyRecord, registerPoint } from './GeologyRegistration';
import { viewPoint } from './GeologyView';
import { unprojectTerrain } from './PlanetTopology';
import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import WorldManager from './WorldManager';
import type { VolumePoint } from './VolumeTypes';

export type OreFrame = 'raster' | 'north' | 'south';
export const ORE_SURVEY_RANGE = 48;
export const ORE_MIN_DRILL_DISTANCE = 6;
export const ORE_DRILL_RANGE = 24;
interface ProjectedWorld {
  terrainChart?: OreFrame;
  toTerrain?: (point: Vector3) => Vector3;
  terrainToEngine?: (point: Vector3) => Vector3;
  terrainToGlobal?: (point: { x: number; z: number }) => { x: number; z: number };
}
const projected = () => WorldManager as typeof WorldManager & ProjectedWorld;
export function activeOreFrame(): OreFrame {
  return projected().terrainChart ?? 'raster';
}
export function engineToOre(point: VolumePoint): Vector3 {
  const p = new Vector3(point.x, point.y, point.z),
    world = projected();
  return world.toTerrain ? world.toTerrain(p) : world.toGlobal(p);
}
export function orePointToEngine(point: VolumePoint): Vector3 {
  const p = new Vector3(point.x, point.y, point.z),
    world = projected();
  return world.terrainToEngine ? world.terrainToEngine(p) : world.toEngine(p);
}
/** Choose the nearest physical copy of a persisted raster longitude. */
export function orePointInFrame(
  point: VolumePoint,
  frame: OreFrame = 'raster',
  reference: VolumePoint = engineToOre({ x: 0, y: 0, z: 0 })
): VolumePoint {
  return frame === 'raster'
    ? {
        ...point,
        x:
          point.x +
          Math.round((reference.x - point.x) / WorldManager.WORLD_WIDTH) * WorldManager.WORLD_WIDTH,
      }
    : { ...point };
}
/** All saved sites can be presented; geographic distance still limits actual work. */
export function oreInActiveChart(
  deposit: { center: VolumePoint; surfaceY?: number } & GeologyRecord,
  reference?: VolumePoint
): VolumePoint {
  const record = deposit.registration
    ? deposit
    : {
        ...deposit,
        registration: registerPoint(
          'ore-view',
          deposit.center,
          deposit.frame ?? 'raster',
          deposit.surfaceY ?? deposit.center.y
        ),
      };
  const p = viewPoint(deposit.center, record, activeOreFrame(), (x, z) => {
    const e = orePointToEngine({ x, y: 0, z });
    return globalThis.terrainManager?.sampleHeightAtEngine(e.x, e.z)?.y;
  });
  if ((deposit.frame ?? 'raster') !== activeOreFrame() && deposit.surfaceY !== undefined) {
    const engine = orePointToEngine(p),
      top = globalThis.terrainManager?.sampleHeightAtEngine(engine.x, engine.z)?.y;
    if (top !== undefined) p.y = deposit.center.y + top - deposit.surfaceY;
  }
  return orePointInFrame(p, activeOreFrame(), reference);
}
export function oreToEngine(
  deposit: { center: VolumePoint; surfaceY?: number } & GeologyRecord
): Vector3 | null {
  return orePointToEngine(oreInActiveChart(deposit));
}
export function oreGeographicPoint(deposit: {
  center: VolumePoint;
  frame?: OreFrame;
  geographicCenter?: VolumePoint;
  registration?: GeologyRecord['registration'];
}): VolumePoint {
  if (deposit.registration)
    return { ...geologyGeographic(deposit.center, deposit), y: deposit.center.y };
  if (deposit.geographicCenter) return { ...deposit.geographicCenter };
  const world = projected();
  if ((deposit.frame ?? 'raster') === activeOreFrame() && world.terrainToGlobal) {
    return { ...world.terrainToGlobal(deposit.center), y: deposit.center.y };
  }
  return { ...unprojectTerrain(deposit.center, deposit.frame ?? 'raster'), y: deposit.center.y };
}
/** Pin both addresses on discovery; inactive charts can still provide atlas waypoints. */
export function oreGeographicAddress(point: VolumePoint): VolumePoint {
  const world = projected();
  return world.terrainToGlobal ? { ...world.terrainToGlobal(point), y: point.y } : { ...point };
}
