import { kindOf, type FlowerGenes } from './FlowerGenes';
import type { ProductionSite } from '../machines/Production';
import type { Item } from '../building/InteriorLayout';
import { neighbour, portCell } from '../building/FloorGrid';

type Home = Pick<ProductionSite, 'blueprintId' | 'floorPlan'>;
// A socket describes the space available for a mature, indoor-trained
// specimen. A small sapling still needs the socket of its adult form.
export const socketSizes = ['Small', 'Medium', 'Large'] as const;
export type SocketSize = (typeof socketSizes)[number];
const stature = { mushroom: 0.45, flower: 0.56, vine: 0.82, tree: 1.5 };
export const indoorHeight = (genes: FlowerGenes) =>
  (genes.pioneer === 'moss' ? 0.19 : stature[kindOf(genes)]) * genes.size;
export function seedSize(genes: FlowerGenes): SocketSize {
  const height = indoorHeight(genes);
  return height <= 0.67 ? 'Small' : height <= 1.27 ? 'Medium' : 'Large';
}
export function fitsSocket(genes: FlowerGenes, socket: SocketSize) {
  return socketSizes.indexOf(seedSize(genes)) <= socketSizes.indexOf(socket);
}
export interface PlanterSlot {
  id: string;
  label: string;
  socket: SocketSize;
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

export const hydroSlots: PlanterSlot[] = [
  { id: 'hydro-1', socket: 'Small', label: 'Hydro tray · left' },
  { id: 'hydro-2', socket: 'Small', label: 'Hydro tray · right' },
];
export const lobbySlots: PlanterSlot[] = [
  { id: 'lobby-1', socket: 'Large', label: 'Lobby · left' },
  { id: 'lobby-2', socket: 'Large', label: 'Lobby · right' },
];
export const ringSlots: PlanterSlot[] = [
  { id: 'ring-1', socket: 'Small', label: 'Front cup' },
  { id: 'ring-2', socket: 'Small', label: 'Rear left cup' },
  { id: 'ring-3', socket: 'Small', label: 'Rear right cup' },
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
        slots.push({
          id: furnitureSlot(level, item),
          socket: item.kind === 'pot' ? 'Large' : 'Medium',
          label: prefix + name,
        });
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
          slots.push({
            id: baySlot(level, i),
            socket: 'Medium',
            label: prefix + 'grow bed ' + ++beds,
          });
          break;
        }
      }
    }
  }
  return slots;
}
