// Metres in the factory frame. Positive Z faces the airlock. Slot numbers
// identify machines in a save and never change when the operator moves them.
export const millLane = 3.863;
export const millStation = -0.582;
export const bayZ = [2.489, millStation, -3.435] as const;
export const EXPANDED_COUNT = 8;
export const extension = 1.1;
export type FactoryExpansion = boolean | number;
export const MAX_FLOOR_MODULES = 8;
export const moduleCount = (expanded: FactoryExpansion = false) => Number(expanded);
export const floorExtension = (expanded: FactoryExpansion = false) =>
  expanded ? extension + Math.max(0, moduleCount(expanded) - 1) * 2.5 : 0;
export const factoryBayCount = (expanded: FactoryExpansion = false) =>
  expanded ? EXPANDED_COUNT + Math.max(0, moduleCount(expanded) - 1) * 8 : 6;
export const footprint = 1.18;
export const floorBounds = { minX: 2.65, maxX: 4.35, minZ: -3.45, maxZ: 3.85 };

export const factoryFootprint = (expanded: FactoryExpansion = false) => ({
  shape: 'rectangle' as const,
  width: 13.6 + 2 * floorExtension(expanded),
  // Airlock floor ends at 7.38m; its low jamb trim reaches 7.578m.
  depth: 15.2,
});

export interface MachinePose {
  x: number;
  z: number;
  /** Clockwise quarter turns from +Z in Babylon's left-handed frame. */
  turn: number;
}
type Mount = { pose?: MachinePose } | null;

export function compactPose(index: number): MachinePose {
  if (index >= 8) {
    const n = index - 8;
    const east = n % 8 >= 4;
    return {
      x: (east ? 1 : -1) * (millLane + 2.5 * (1 + Math.floor(n / 8))),
      z: 3.8 - 2.4 * (n % 4),
      turn: east ? 3 : 1,
    };
  }
  const east = index === 7 || (index >= 3 && index < 6);
  const z = index >= 6 ? 3.8 : 1.4 - 2.4 * (index % 3);
  return { x: east ? millLane : -millLane, z, turn: east ? 3 : 1 };
}

export function defaultPose(index: number): MachinePose {
  if (index >= 6) return compactPose(index);
  return { x: index < 3 ? -millLane : millLane, z: bayZ[index % 3], turn: index < 3 ? 1 : 3 };
}

export function machinePose(index: number, bay?: Mount): MachinePose {
  return bay?.pose ?? defaultPose(index);
}

export function placementError(
  bays: readonly Mount[],
  index: number,
  pose: MachinePose,
  expanded: FactoryExpansion = false
): string {
  if (!Number.isInteger(index) || index < 0 || index >= factoryBayCount(expanded))
    return 'Choose an available mount.';
  if (
    !pose ||
    !Number.isFinite(pose.x) ||
    !Number.isFinite(pose.z) ||
    !Number.isInteger(pose.turn) ||
    pose.turn < 0 ||
    pose.turn > 3
  )
    return 'Choose a position and a quarter turn.';
  const { minX, maxX, minZ, maxZ } = floorBounds;
  if (Math.abs(pose.x) < minX) return 'Leave the console and central aisle clear.';
  if (Math.abs(pose.x) > maxX + floorExtension(expanded) || pose.z < minZ || pose.z > maxZ)
    return 'Keep the machine inside the floor guides.';
  for (let i = 0; i < bays.length; i++) {
    if (i === index || !bays[i]) continue;
    const other = machinePose(i, bays[i]);
    if (
      Math.abs(pose.x - other.x) < 2 * footprint - 1e-6 &&
      Math.abs(pose.z - other.z) < 2 * footprint - 1e-6
    )
      return 'Overlaps machine ' + (i + 1) + '. Leave 2.36 m between centers.';
  }
  return '';
}

export function occupiesBay(index: number, x: number, z: number, pose = defaultPose(index)) {
  const clearance = footprint + 0.3;
  return Math.abs(x - pose.x) <= clearance && Math.abs(z - pose.z) <= clearance;
}

export type FloorPoint = { x: number; z: number };
export const freightPort = { x: 0, z: -3.7 };
export const railX = 1.28;

/** Orthogonal machine spurs share the same two trunks and rear crossing.
 * Keep the airlock and the operations console accessible from the aisle. */
export function beltPath(from: number, to: number, bays: readonly Mount[]): FloorPoint[] {
  function spur(index: number) {
    if (index === -1) return [freightPort];
    const { x, z } = machinePose(index, bays[index]);
    const edge = { x: x - Math.sign(x) * 1.08, z };
    return Math.abs(x) > 5.8
      ? [edge, { x: edge.x, z: -4.9 }, { x: Math.sign(x) * railX, z: -4.9 }]
      : [edge, { x: Math.sign(x) * railX, z }];
  }
  const start = spur(from),
    end = spur(to);
  const a = start[start.length - 1],
    b = end[end.length - 1];
  const points = [...start];
  if (a.x !== b.x) points.push({ x: a.x, z: freightPort.z }, { x: b.x, z: freightPort.z });
  points.push(...end.reverse());
  return points.filter((p, i) => i === 0 || p.x !== points[i - 1].x || p.z !== points[i - 1].z);
}

export function onBelt(
  x: number,
  z: number,
  from: number,
  to: number,
  bays: readonly Mount[]
): boolean {
  const path = beltPath(from, to, bays);
  const radius = 0.3 + 0.3;
  return path.some((a, i) => {
    const b = path[i + 1];
    return (
      b &&
      x >= Math.min(a.x, b.x) - radius &&
      x <= Math.max(a.x, b.x) + radius &&
      z >= Math.min(a.z, b.z) - radius &&
      z <= Math.max(a.z, b.z) + radius
    );
  });
}
