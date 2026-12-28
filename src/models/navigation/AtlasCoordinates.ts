import WorldManager from '@/models/terrain/WorldManager';

export interface MapPoint {
  x: number;
  z: number;
}
export const TERRAIN_HEIGHT_SCALE = 512;
export const wrap = (value: number, size: number): number => ((value % size) + size) % size;
export function clampPoint(point: MapPoint): MapPoint {
  return {
    x: wrap(point.x, WorldManager.WORLD_WIDTH),
    z: Math.max(0, Math.min(WorldManager.WORLD_HEIGHT - 0.0001, point.z)),
  };
}

// Matches Babylon sphere UVs: U runs east around -Y; V runs north to south.
export function toGlobe(point: MapPoint, radius = 2.52): { x: number; y: number; z: number } {
  const u = (point.x / WorldManager.WORLD_WIDTH) * Math.PI * 2;
  const v = (point.z / WorldManager.WORLD_HEIGHT) * Math.PI;
  return {
    x: radius * Math.sin(v) * Math.cos(u),
    y: radius * Math.cos(v),
    z: -radius * Math.sin(v) * Math.sin(u),
  };
}
export function fromGlobe(point: { x: number; y: number; z: number }): MapPoint {
  const radius = Math.hypot(point.x, point.y, point.z);
  return clampPoint({
    x:
      (wrap(Math.atan2(-point.z, point.x), Math.PI * 2) / (Math.PI * 2)) * WorldManager.WORLD_WIDTH,
    z:
      (Math.acos(Math.max(-1, Math.min(1, point.y / radius))) / Math.PI) *
      WorldManager.WORLD_HEIGHT,
  });
}
export function chunkAt(point: MapPoint): { x: number; z: number; id: string } {
  const p = clampPoint(point);
  const x = Math.floor(p.x / WorldManager.chunkSize);
  const z = Math.floor(p.z / WorldManager.chunkSize);
  return { x, z, id: `${x}_${z}` };
}
export function floodRisk(
  height: number | null,
  level: number
): 'unknown' | 'lowland' | 'shore' | 'highland' {
  if (height === null || !Number.isFinite(height)) return 'unknown';
  if (height <= level) return 'lowland';
  return height - level < 10 ? 'shore' : 'highland';
}
export function resolveStructurePosition(
  building: { position: MapPoint; globalPosition?: MapPoint },
  origin: MapPoint
): MapPoint {
  return (
    building.globalPosition ?? {
      x: building.position.x + origin.x,
      z: building.position.z + origin.z,
    }
  );
}

/** Shortest east/west route, expressed relative to the horizontal camera heading. */
export function waypointBearing(player: MapPoint, target: MapPoint, forward: MapPoint) {
  const width = WorldManager.WORLD_WIDTH;
  const east = wrap(target.x - player.x + width / 2, width) - width / 2;
  const south = target.z - player.z;
  const distance = Math.hypot(east, south);
  return {
    distance,
    radians: Math.atan2(east * forward.z - south * forward.x, east * forward.x + south * forward.z),
  };
}
