import { CELL, MAX_LENS_LITRES, survey, type Quantities } from '@/models/machines/Irrigation';
import type { Point2 } from '@/models/machines/Spatial';
import type { WaterSignal } from './SurveyEquipment';
import { oreLeft, type OreItemId, type OreState } from './UndergroundOre';

export interface SurveyReading extends Point2 {
  id: string;
  item: OreItemId | 'water';
  radius: number;
  left: number;
  strength: number;
}

// The saved signal authorizes the cell. Its last-observed litres can be stale after pumping.
export function waterReading(
  signal: WaterSignal,
  center: Point2,
  spent: Quantities
): SurveyReading | undefined {
  const [col, row] = signal.key.split(',').map(Number);
  if (!Number.isFinite(col) || !Number.isFinite(row)) return;
  const { key, left } = survey({ x: col * CELL, z: row * CELL }, spent);
  if (key !== signal.key) return;
  return {
    id: key,
    item: 'water',
    x: center.x,
    z: center.z,
    radius: CELL / 2,
    left,
    strength: left / MAX_LENS_LITRES,
  };
}

export function veinReading(ore: OreState, id: string, center: Point2): SurveyReading | undefined {
  const deposit = Object.hasOwn(ore.deposits, id) && ore.deposits[id];
  if (!deposit) return;
  const left = oreLeft(ore, id);
  return {
    id,
    item: deposit.itemId,
    x: center.x,
    z: center.z,
    radius: deposit.radius,
    left,
    strength: left / deposit.capacity,
  };
}

// Veins are spherical, water lenses are square. Keep both readings where they overlap.
export function readingsAt(readings: SurveyReading[], point: Point2) {
  return readings.filter((reading) => {
    const x = point.x - reading.x,
      z = point.z - reading.z,
      r = reading.radius;
    return reading.item === 'water' ? x >= -r && x < r && z >= -r && z < r : x * x + z * z <= r * r;
  });
}
