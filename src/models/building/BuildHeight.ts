import type { WorldPoint } from '../machines/Spatial';

export const HEIGHT_STEP = 0.1;
export const MAX_GRADE_OFFSET = 4;
export const LEVEL_SNAP_DISTANCE = 0.15;
export interface GradeLevel {
  id: string;
  point: WorldPoint;
  radius: number;
}
export interface LevelReference {
  id: string;
  label: string;
  kind?: string;
  point: WorldPoint;
  floor: number;
}
export const roundedHeight = (value: number) => Math.round(value * 1000) / 1000;
export function boundedHeight(value: number, ground: number) {
  return roundedHeight(
    Math.max(ground - MAX_GRADE_OFFSET, Math.min(ground + MAX_GRADE_OFFSET, value))
  );
}
export function snapLevel(height: number, references: readonly LevelReference[], floor = 0) {
  let closest: LevelReference | undefined;
  let gap = LEVEL_SNAP_DISTANCE + 1e-8;
  for (const reference of references) {
    const d = Math.abs(reference.point.y + reference.floor - floor - height);
    if (d < gap) {
      closest = reference;
      gap = d;
    }
  }
  return closest;
}
