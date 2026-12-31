import type { OreDeposit } from './UndergroundOre';
import type { VolumePoint } from './VolumeTypes';

export interface OreWorkStroke {
  center: VolumePoint;
  radius: number;
  phase: 'access' | 'ore';
}

export const ORE_WORK_MIN_RANGE = 6;
export const ORE_WORK_MAX_RANGE = 24;
export const ORE_WORK_MAX_STROKES = 200;
const ACCESS_SPACING = 1.25;
const MINING_OFFSETS = [-2.8, -1.4, 0, 1.4, 2.8];

function finitePoint(point: VolumePoint): boolean {
  return (
    !!point &&
    [point.x, point.y, point.z].every((value) => Number.isFinite(value) && Math.abs(value) <= 1e9)
  );
}

// Every vein uses the same centre-out order, truncated at its own radius.
const sortedOffsets = (() => {
  const offsets: Array<{ x: number; y: number; z: number; distance: number }> = [];
  for (const x of MINING_OFFSETS)
    for (const y of MINING_OFFSETS)
      for (const z of MINING_OFFSETS) {
        const distance = Math.hypot(x, y, z);
        offsets.push({ x, y, z, distance });
      }
  offsets.sort((a, b) => a.distance - b.distance || a.x - b.x || a.y - b.y || a.z - b.z);
  return offsets;
})();

/** The rig and cutter read the same indexed workface without allocating all
 * strokes every time a frame is rendered. */
export function oreWorkPlan(source: VolumePoint, deposit: OreDeposit) {
  if (
    !finitePoint(source) ||
    !deposit ||
    !finitePoint(deposit.center) ||
    !Number.isFinite(deposit.radius) ||
    deposit.radius < 3.5 ||
    deposit.radius > 4
  )
    throw new Error('Invalid ore work order geometry.');
  const dx = deposit.center.x - source.x,
    dz = deposit.center.z - source.z;
  const horizontal = Math.hypot(dx, dz);
  if (
    horizontal < ORE_WORK_MIN_RANGE ||
    horizontal > ORE_WORK_MAX_RANGE ||
    Math.abs(deposit.center.y - source.y) > ORE_WORK_MAX_RANGE
  )
    throw new Error('Ore work order requires a vein 6–24 m away and within 24 m vertically.');
  const start = {
    x: source.x + (dx / horizontal) * 4,
    y: source.y - 0.45,
    z: source.z + (dz / horizontal) * 4,
  };
  const distance = Math.hypot(
    deposit.center.x - start.x,
    deposit.center.y - start.y,
    deposit.center.z - start.z
  );
  const steps = Math.max(1, Math.ceil(distance / ACCESS_SPACING));
  const firstOutside = sortedOffsets.findIndex((offset) => offset.distance > deposit.radius + 0.8);
  const length = steps + 1 + (firstOutside < 0 ? sortedOffsets.length : firstOutside);
  if (length > ORE_WORK_MAX_STROKES) throw new Error('Ore work order exceeds its stroke budget.');
  return {
    mouth: start,
    length,
    stroke(i: number): OreWorkStroke | undefined {
      if (!Number.isSafeInteger(i) || i < 0 || i >= length) return;
      if (i <= steps) {
        const t = i / steps;
        return {
          center: {
            x: start.x + (deposit.center.x - start.x) * t,
            y: start.y + (deposit.center.y - start.y) * t,
            z: start.z + (deposit.center.z - start.z) * t,
          },
          radius: 1.4,
          phase: 'access',
        };
      }
      const offset = sortedOffsets[i - steps - 1];
      return {
        center: {
          x: deposit.center.x + offset.x,
          y: deposit.center.y + offset.y,
          z: deposit.center.z + offset.z,
        },
        radius: 1.35,
        phase: 'ore',
      };
    },
  };
}

export function oreWorkStrokes(source: VolumePoint, deposit: OreDeposit): OreWorkStroke[] {
  const plan = oreWorkPlan(source, deposit);
  const strokes: OreWorkStroke[] = [];
  for (let i = 0; i < plan.length; i++) {
    const stroke = plan.stroke(i);
    if (stroke) strokes.push(stroke);
  }
  return strokes;
}
/** Chart-specific access scans retain their old progress; geometry/ore are never reset.
 * A newly visited representation starts by scanning old air, which earns no credit.
 */
export function selectOreWorkCursor(
  unit: {
    oreCursor?: number;
    oreCursorFrame?: OreDeposit['frame'];
    oreCursors?: Partial<Record<'raster' | 'north' | 'south', number>>;
  },
  deposit: Pick<OreDeposit, 'frame'>,
  frame: 'raster' | 'north' | 'south'
): void {
  const previous = unit.oreCursorFrame ?? deposit.frame ?? 'raster';
  if (previous !== frame) {
    const cursors = (unit.oreCursors ??= {});
    cursors[previous] = unit.oreCursor ?? 0;
    unit.oreCursor = cursors[frame] ?? 0;
  }
  unit.oreCursorFrame = frame;
}
