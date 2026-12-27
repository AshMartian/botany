import { planIssue, snapshotPlan, type FloorPlan } from './FloorPlan';
import { roomKit, type Kit } from './InteriorLayout';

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
