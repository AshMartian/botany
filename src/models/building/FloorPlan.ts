import type { BuildResourceCost } from './BuildObject';

export const GRID = 5;
export const CORE = 12;
export const BAY = 4;
export const MAX_DECKS = 6;
export const TRANSIT_Y = 5.4;
// B1 belongs to a bored connection. Keep it outside the editable floors so it
// never changes a tower's footing, room count or the cost of surface construction.
export const BASEMENT_FLOOR = '.'.repeat(CORE) + 'C' + '.'.repeat(GRID * GRID - CORE - 1);
const DECK_HEIGHT = 3.6;
export const floorY = (i: number) =>
  i === -1 ? -6 : i === 0 ? 0.08 : TRANSIT_Y + (i - 1) * DECK_HEIGHT;
export const floorHeight = (i: number) => (i === 0 ? TRANSIT_Y - floorY(0) : DECK_HEIGHT);
export const roomNames = {
  L: 'Lounge',
  B: 'Bunks',
  G: 'Garden',
  W: 'Workshop',
  C: 'Lift',
  '.': 'Erase',
} as const;
export type Room = keyof typeof roomNames;
export interface FloorPlan {
  floors: string[];
  link: 'bridge' | 'tube';
}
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
export function presetPlan(style = 'Court'): FloorPlan {
  const floors =
    style === 'Spire'
      ? ['..B..', '.BBW.', '.LCL.', '.GGG.', '.....']
      : style === 'Wing'
        ? ['.....', '.BWW.', '.BC..', '.GL..', '.GG..']
        : ['.....', '.BWW.', '.LCL.', '.GGL.', '.....'];
  const base = floors.join('');
  return {
    floors:
      style === 'Spire' ? [base, base, base, base, '.......B...LCL...G.......'] : [base, base],
    link: 'bridge',
  };
}
export function planIssue(plan: FloorPlan) {
  if (
    !plan ||
    !['bridge', 'tube'].includes(plan.link) ||
    !Array.isArray(plan.floors) ||
    plan.floors.length < 2 ||
    plan.floors.length > MAX_DECKS
  )
    return 'Keep two to six floors for transit.';
  for (const [level, cells] of plan.floors.entries()) {
    const error = 'Floor ' + (level + 1) + ' needs ';
    if (typeof cells !== 'string' || !/^[LBWG.]{12}C[LBWG.]{12}$/.test(cells))
      return error + 'a lift core.';
    const used = [...cells].flatMap((v, i) => (v === '.' ? [] : [i]));
    if (used.length < 2) return error + 'a room beside the lift.';
    if (level && used.some((i) => plan.floors[level - 1][i] === '.'))
      return error + 'support beneath each room.';
    const linked = new Set([CORE]);
    for (const i of linked) {
      for (let side = 0; side < 4; side++) {
        const j = neighbour(i, side);
        if (j >= 0 && cells[j] !== '.') linked.add(j);
      }
    }
    if (linked.size !== used.length) return error + 'a path from every room to the lift.';
  }
  return '';
}
export function copyPlan(plan?: FloorPlan): FloorPlan | undefined {
  return plan && !planIssue(plan) ? { link: plan.link, floors: [...plan.floors] } : undefined;
}
export function planRadius(plan: FloorPlan) {
  return Math.max(
    ...[...plan.floors[0]].map((v, i) => {
      const { x, z } = cell(i);
      return v === '.' ? 0 : Math.hypot(Math.abs(x) + 2.25, Math.abs(z) + 2.25);
    })
  );
}
export const area = (plan: FloorPlan) =>
  plan.floors.join('').replaceAll('.', '').length * BAY * BAY;
// A placed foundation buys the vertical envelope. Repartitioning or extending
// within that envelope never generates material refunds or new resident slots.
export function plotCost(base: BuildResourceCost, plan: FloorPlan) {
  const extra = Math.max(0, plan.floors[0].replaceAll('.', '').length - 4);
  return {
    ...base,
    Iron: base.Iron + extra * 2,
    Regolith: base.Regolith + extra * 3,
    Wire: base.Wire + extra,
  };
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
