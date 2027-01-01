import type { ShovelMode } from './ShovelBrush';
import type { VolumePoint } from './VolumeTypes';

export type VolumeShovelPlan =
  | {
      kind: 'cut';
      center: VolumePoint;
      radius: number;
      axis?: VolumePoint;
      column?: { quarryColumn: true };
    }
  | { kind: 'fill'; center: VolumePoint; radius: number; verticalScale: number; ceilingY?: number };

/** A shallow contact scoop or a supported, thin layer. This is brush intent,
 * not a volume/cost estimate: only the worker's solid difference can bill soil. */
export function volumeShovelPlan(
  point: VolumePoint,
  normal: VolumePoint,
  mode: ShovelMode,
  grade = point.y,
  average = point.y
): VolumeShovelPlan {
  if (
    ![point.x, point.y, point.z, normal.x, normal.y, normal.z, grade, average].every(
      Number.isFinite
    )
  )
    throw new Error('Aim at loaded ground.');
  const length = Math.hypot(normal.x, normal.y, normal.z);
  if (length < 0.5) throw new Error('Aim at loaded ground.');
  // Live contacts may be Babylon Vector3 instances. Their public axes are
  // accessors, so object spread would lose x/z instead of making a saved point.
  if (mode === 'Dig')
    return {
      kind: 'cut',
      radius: 0.65,
      center: {
        x: point.x + (normal.x / length) * 0.28,
        y: point.y + (normal.y / length) * 0.28,
        z: point.z + (normal.z / length) * 0.28,
      },
    };
  if (normal.y / length < 0.3) throw new Error('Aim at the floor to place soil.');
  const goal =
    mode === 'Smooth'
      ? point.y + Math.max(-0.25, Math.min(0.25, (average - point.y) * 0.35))
      : grade;
  if (mode !== 'Raise' && goal < point.y - 0.02) {
    const floor = Math.max(point.y - 0.35, goal);
    return {
      kind: 'cut',
      radius: 1.65,
      center: { x: point.x, y: floor + 0.175, z: point.z },
      axis: { x: 0, y: 0.175, z: 0 },
      column: { quarryColumn: true },
    };
  }
  return {
    kind: 'fill',
    radius: 1.65,
    verticalScale: 0.45 / 1.65,
    center: { x: point.x, y: point.y - 0.1, z: point.z },
    ceilingY: mode === 'Raise' ? undefined : goal,
  };
}

/** A small local vertex average guides smoothing. Ignore a separate roof/floor;
 * this does not trace rays or rebuild a spatial index on each hover frame. */
export function nearbyShovelGrade(
  positions: ArrayLike<number>,
  origin: VolumePoint,
  point: VolumePoint
) {
  let sum = 0,
    weight = 0;
  for (let i = 0; i < positions.length; i += 3) {
    const y = positions[i + 1] + origin.y,
      d = Math.hypot(positions[i] + origin.x - point.x, positions[i + 2] + origin.z - point.z);
    if (d > 2.25 || Math.abs(y - point.y) > 0.8) continue;
    const w = Math.max(0, 1 - d / 2.25);
    sum += w * y;
    weight += w;
  }
  return weight > 1e-6 ? sum / weight : point.y;
}
