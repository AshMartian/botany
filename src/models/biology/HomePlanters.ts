import type { ProductionSite } from '../machines/Production';
import type { Item } from '../building/InteriorLayout';
import { neighbour, portCell } from '../building/FloorGrid';

type Home = Pick<ProductionSite, 'blueprintId' | 'floorPlan'>;
export interface PlanterSlot {
  id: string;
  label: string;
}
// Index ranges identify the stock leaves in a shared batch. The planter body,
// light and working surface always stay in the original building mesh.
export interface PlanterSpan {
  id: string;
  first: number;
  end: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  height: number;
  radius: number;
}

export const hydroSlots = [
  { id: 'hydro-1', label: 'Hydro tray · left' },
  { id: 'hydro-2', label: 'Hydro tray · right' },
];
export const lobbySlots = [
  { id: 'lobby-1', label: 'Lobby · left' },
  { id: 'lobby-2', label: 'Lobby · right' },
];
export const ringSlots = [
  { id: 'ring-1', label: 'Front cup' },
  { id: 'ring-2', label: 'Rear left cup' },
  { id: 'ring-3', label: 'Rear right cup' },
];

// The planter belongs to the floor and location. Moving chairs, changing
// partitions or rotating the planter should never move someone else's plant.
export function furnitureSlot(level: number, { kind, x, z }: Item) {
  return kind + '-' + level + '-' + Math.round(100 * x) + '-' + Math.round(100 * z);
}
export const baySlot = (level: number, cell: number) => 'bay-' + level + '-' + cell;

export function homePlanters(site: Home): PlanterSlot[] {
  if (site.blueprintId === 'habitat_dome_01') return hydroSlots;
  if (site.blueprintId === 'hydroponics_01') return ringSlots;
  if (site.blueprintId !== 'residential_tower_01') return [];
  const plan = site.floorPlan;
  if (!plan) return lobbySlots;
  const slots: PlanterSlot[] = [];
  for (const [level, floor] of plan.floors.entries()) {
    const layout = plan.interiors?.[level];
    const prefix = 'Floor ' + (level + 1) + ' · ';
    let pots = 0,
      beds = 0;
    if (layout) {
      for (const item of layout.items) {
        if (item.kind !== 'pot' && item.kind !== 'grow') continue;
        const name = item.kind === 'pot' ? 'planter ' + ++pots : 'grow bed ' + ++beds;
        slots.push({ id: furnitureSlot(level, item), label: prefix + name });
      }
      continue;
    }
    // ModularTower only furnishes the first permanent outer wall. Grow
    // stations that fold away to reveal a transit port cannot hold a pot.
    for (let i = 0; i < floor.length; i++) {
      if (floor[i] !== 'G') continue;
      for (let side = 0; side < 4; side++) {
        const next = neighbour(i, side);
        if ((next < 0 || floor[next] === '.') && portCell(floor, side) !== i) {
          slots.push({ id: baySlot(level, i), label: prefix + 'grow bed ' + ++beds });
          break;
        }
      }
    }
  }
  return slots;
}
