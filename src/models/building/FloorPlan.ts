import type { BuildResourceCost } from './BuildObject';

import { BAY, cell, CORE, GRID, neighbour } from './FloorGrid';
import {
  interiorIssue,
  cloneInterior,
  firstInterior,
  furnishingCost,
  type Interior,
} from './InteriorLayout';
export * from './FloorGrid';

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
  // Missing entries retain the procedural furniture and automatic partitions.
  interiors?: Record<number, Interior>;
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
  if (plan.interiors !== undefined) {
    if (!plan.interiors || typeof plan.interiors !== 'object' || Array.isArray(plan.interiors))
      return 'Invalid interior data.';
    for (const [key, interior] of Object.entries(plan.interiors)) {
      if (!/^[0-5]$/.test(key) || !plan.floors[+key]) return 'Invalid interior floor.';
      const issue = interiorIssue(plan.floors[+key], interior);
      if (issue) return 'Floor ' + (+key + 1) + ' · ' + issue;
    }
  }
  return '';
}
/** History also stores incomplete drafts, including disconnected rooms. */
export function snapshotPlan(plan: FloorPlan): FloorPlan {
  const copy: FloorPlan = { link: plan.link, floors: [...plan.floors] };
  if (plan.interiors)
    copy.interiors = Object.fromEntries(
      Object.entries(plan.interiors).map(([level, layout]) => [level, cloneInterior(layout)])
    );
  return copy;
}
export function copyPlan(plan?: FloorPlan): FloorPlan | undefined {
  return plan && !planIssue(plan) ? snapshotPlan(plan) : undefined;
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
// Fixed fixtures are included with untouched floors. A custom interior
// replaces them with individually moveable inventory-funded pieces.
export function addedFurnitureCost(plan: FloorPlan, previous?: FloorPlan) {
  const parts = (p?: FloorPlan) =>
    Object.values(p?.interiors ?? {}).flatMap((layout) => layout.items.map((item) => item.kind));
  const existing = parts(previous);
  // On the first edit of a completed storey, reuse its installed fixtures.
  // Unchanged procedural storeys cannot donate pieces to other floors.
  for (const level of Object.keys(plan.interiors ?? {})) {
    const floor = previous?.floors[+level];
    if (floor && !previous?.interiors?.[+level]) {
      existing.push(...firstInterior(floor).items.map((item) => item.kind));
    }
  }
  return furnishingCost(parts(plan), existing);
}
// A placed foundation buys the vertical envelope. Repartitioning or extending
// within that envelope never generates material refunds or new resident slots.
export function plotCost(base: BuildResourceCost, plan: FloorPlan) {
  const extra = Math.max(0, plan.floors[0].replaceAll('.', '').length - 4);
  const cost: BuildResourceCost = {
    ...base,
    Iron: base.Iron + extra * 2,
    Regolith: base.Regolith + extra * 3,
    Wire: base.Wire + extra,
  };
  for (const [name, count] of Object.entries(addedFurnitureCost(plan))) {
    cost[name] = (cost[name] ?? 0) + count;
  }
  return cost;
}
