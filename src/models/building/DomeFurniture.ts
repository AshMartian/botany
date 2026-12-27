import { cloneFurnishing, validFurnishingSettings } from './FurnitureSettings';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { Item, Position } from './InteriorLayout';

// Each gap is outside the envelope of every rotating bay, not just the current
// layout. The central aisle and the two airlock lanes remain available to crew.
export const domeSlots = [
  { x: 0, z: -1.4 },
  { x: -2.2, z: -0.5 },
  { x: 2.2, z: -0.5 },
  { x: 0, z: -2.3 },
] as const;
export const domeChoices = ['pot', 'locker', 'seat', 'lamp', 'footstool'] as const;
export const domeScale = 0.48;
export const domeFloorY = 0.395;
type Dome = Pick<PlacedBuildingData, 'blueprintId' | 'domeFurniture'>;

export function domeSnap(p: Position): Position {
  const distance = (slot: Position) => Math.hypot(slot.x - p.x, slot.z - p.z);
  return { ...domeSlots.reduce((a, b) => (distance(a) <= distance(b) ? a : b)) };
}

export function domeIssue(site: Dome, items: readonly Item[]): string {
  if (site.blueprintId !== 'habitat_dome_01') return 'Choose a habitat dome.';
  if (!Array.isArray(items) || items.length > domeSlots.length) return 'Use one piece per recess.';
  const occupied = new Set<number>();
  for (const item of items) {
    if (!item || !domeChoices.some((kind) => kind === item.kind))
      return 'Choose a compact furnishing for this recess.';
    if (!validFurnishingSettings(item)) return 'Unknown furniture finish.';
    if (!Number.isInteger(item.turn) || item.turn < 0 || item.turn > 3)
      return 'Rotate in quarter turns.';
    const index = domeSlots.findIndex((slot) => slot.x === item.x && slot.z === item.z);
    if (index < 0) return 'Use a marked recess to keep crew paths clear.';
    if (occupied.has(index)) return 'This recess is occupied.';
    occupied.add(index);
  }
  return '';
}

// Strip all UI state and Vue proxies at the persistence boundary.
export function domeItems(site: Dome): Item[] {
  const items = site.domeFurniture;
  if (!items || domeIssue(site, items)) return [];
  return items.map(cloneFurnishing);
}
