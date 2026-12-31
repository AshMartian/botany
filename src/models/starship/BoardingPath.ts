import { Vector3 } from '@babylonjs/core';
export function stairFloor(z: number, end: number, exit: number) {
  if (z <= 1.3) return 2.05;
  if (z <= 4.9) return 2.05 - ((z - 1.3) * 1.98) / 3.6;
  if (z <= 6.8) return 0.07 + ((z - 4.9) * (end + 0.025 - 0.07)) / 1.9;
  return end + 0.025 + ((z - 6.8) * (exit - end - 0.025)) / 2.2;
}
export function canEnterStairs(p: Vector3, end: number, exit: number) {
  return (
    Math.abs(p.x) <= 1.2 &&
    p.z >= 0.85 &&
    p.z <= 9.5 &&
    Math.abs(p.y - 0.94 - stairFloor(p.z, end, exit)) < 0.38
  );
}
export function boardingPath(start: Vector3, end: number, exit: number, inbound: boolean) {
  const node = (z: number) => new Vector3(0, stairFloor(z, end, exit) + 0.94, z);
  return inbound
    ? [
        start.clone(),
        node(start.z),
        ...[6.8, 4.9, 1.3, 1.1].filter((z) => z < start.z - 0.01).map(node),
      ]
    : [node(1.1), node(1.3), node(4.9), node(6.8), node(9)];
}
