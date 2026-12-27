import { planIssue, snapshotPlan, type FloorPlan } from './FloorPlan';
import { roomKit, firstInterior, type Kit, type Furnishing } from './InteriorLayout';

export const residentKits = ['B', 'L', 'W', 'G'] as const;
export function isResidentKit(room: string): room is Kit {
  return residentKits.some((k) => k === room);
}

// Keep the purchased shell, lift, partitions and every other room intact.
// Custom decks use explicit furnishings, so changing their room code alone
// would leave the old furniture in place.
export function refitRoom(plan: FloorPlan, level: number, index: number, kit: Kit) {
  const floor = plan.floors[level];
  if (!floor || !isResidentKit(floor[index]) || !isResidentKit(kit) || floor[index] === kit) return;
  const next = snapshotPlan(plan);
  const layout = next.interiors?.[level];
  next.floors[level] = floor.slice(0, index) + kit + floor.slice(index + 1);
  if (layout) {
    const replacement = roomKit(next.floors[level], layout, index, kit);
    if (!replacement) return;
    layout.items = replacement.items;
  }
  if (!planIssue(next)) return next;
}

export interface RoomFab {
  label: string;
  use: Kit;
  parts: readonly [Furnishing, Furnishing, Furnishing];
}
export const roomFabs: RoomFab[] = [
  { label: 'Reading nook', use: 'L', parts: ['shelf', 'seat', 'lamp'] },
  { label: 'Cinema', use: 'L', parts: ['screen', 'seat', 'footstool'] },
  { label: 'Galley', use: 'W', parts: ['stove', 'locker', 'seat'] },
  { label: 'Washroom', use: 'W', parts: ['sink', 'locker', 'lamp'] },
];
export function installRoomFab(plan: FloorPlan, level: number, index: number, fab: RoomFab) {
  const floor = plan.floors[level];
  if (!floor || !isResidentKit(floor[index])) return;
  const next = snapshotPlan(plan);
  const revised = floor.slice(0, index) + fab.use + floor.slice(index + 1);
  const layout = next.interiors?.[level] ?? firstInterior(floor);
  const interior = roomKit(revised, layout, index, fab.use, fab.parts);
  if (!interior) return;
  next.floors[level] = revised;
  (next.interiors ??= {})[level] = interior;
  if (!planIssue(next)) return next;
}
