export const GRID = 5;
export const CORE = 12;
export const BAY = 4;
export const cell = (index: number) => ({
  x: ((index % GRID) - 2) * BAY,
  z: (Math.floor(index / GRID) - 2) * BAY,
});
// Sides follow Babylon's positive yaw convention, starting at the street.
export function neighbour(i: number, side: number) {
  const next = i + [GRID, 1, -GRID, -1][side];
  if (
    next < 0 ||
    next >= GRID * GRID ||
    (side % 2 && Math.floor(next / GRID) !== Math.floor(i / GRID))
  )
    return -1;
  return next;
}
export function portCell(floor: string, side: number) {
  let last = CORE;
  for (;;) {
    const next = neighbour(last, side);
    if (next < 0) return last;
    if (floor[next] !== '.') last = next;
    else {
      const beyond = neighbour(next, side);
      return beyond >= 0 && floor[beyond] !== '.' ? beyond : last;
    }
  }
}
export function portDistance(floor: string, side: number) {
  const p = cell(portCell(floor, side));
  return Math.hypot(p.x, p.z) + BAY / 2;
}
export function sideFor(angle: number) {
  return ((Math.round((angle * 2) / Math.PI) % 4) + 4) % 4;
}
