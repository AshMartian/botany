import { Vector3 } from '@babylonjs/core';
import type { PlacedBuildingData as Site } from '@/stores/buildingStore';
export const TOWER = 'residential_tower_01';
export const FACTORY = 'industrial_factory_01';
export const ROAD_SIDE = 3.72;
export const ROAD_RADIUS = 1.76;
export type Pier = { d: number; side: number; ground: number; compact?: boolean };

export type Link = {
  a: Site;
  b: Site;
  length: number;
  start: Vector3;
  yaw: number;
  slope: number;
  levelA?: number;
  levelB?: number;
  /** Absolute walking surface heights at equal horizontal intervals. */
  deck?: number[];
  /** Sampled road heights on [roadStart, roadEnd] in passage coordinates. */
  road: number[];
  roadStart?: number;
  roadEnd?: number;
  piers?: Pier[];
  roadPiers?: Pier[];
  powered: boolean;
  kind?: 'bridge' | 'tube';
  sideA?: number;
  sideB?: number;
  shuttle?: Vector3;
};
// Beyond a portal a commuter walks on the level landing inside the station.
function height(profile: number[], progress: number) {
  const last = profile.length - 1;
  const at = Math.max(0, Math.min(last, progress * last));
  const i = Math.floor(at);
  return profile[i] + (profile[Math.min(i + 1, last)] - profile[i]) * (at - i);
}

export function point(line: Link, d: number, side = 0) {
  const y = line.deck?.length ? height(line.deck, d / line.length) : line.start.y + d * line.slope;
  return new Vector3(
    line.start.x + Math.sin(line.yaw) * d + Math.cos(line.yaw) * side,
    y,
    line.start.z + Math.cos(line.yaw) * d - Math.sin(line.yaw) * side
  );
}

/** d is absolute distance along the passage. side is relative to the road centre. */
export function roadPoint(line: Link, d: number, side = 0) {
  const start = line.roadStart ?? 0,
    end = line.roadEnd ?? line.length;
  const p = point(line, d, ROAD_SIDE + side);
  if (line.road.length) p.y = height(line.road, (d - start) / (end - start));
  return p;
}
