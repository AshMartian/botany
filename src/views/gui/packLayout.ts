import type { ItemPosition } from '@/stores/inventoryStore';

export const PACK_COLUMNS = 9;
export const BAY_SIZE = PACK_COLUMNS * 3;

// Compact shelves read down, then across. Slot zero stays at the top left.
// Empty and filtered positions are retained, and hotbar slots have a separate group.
export function packLayout<T extends { position?: ItemPosition }>(entries: T[]) {
  const groups = new Map<number, (T | undefined)[]>();
  for (const entry of entries) {
    const pos = entry.position;
    if (!pos) continue;
    const bar = pos.type === 'hotbar';
    const bay = bar ? -1 : Math.floor(pos.index / BAY_SIZE);
    const slots = groups.get(bay) ?? Array(bar ? PACK_COLUMNS : BAY_SIZE).fill(undefined);
    const i = pos.index % BAY_SIZE;
    const slot = bar
      ? i
      : (i % PACK_COLUMNS) * (BAY_SIZE / PACK_COLUMNS) + Math.floor(i / PACK_COLUMNS);
    slots[slot] = entry;
    groups.set(bay, slots);
  }
  return [...groups]
    .sort(([a], [b]) => a - b)
    .map(([bay, slots]) => ({
      label: bay === -1 ? 'Hotbar' : 'Bay ' + (bay + 1),
      slots,
      positions: slots.map(
        (_, i): ItemPosition =>
          bay === -1
            ? { type: 'hotbar', index: i }
            : {
                type: 'inventory',
                index: bay * BAY_SIZE + (i % 3) * PACK_COLUMNS + Math.floor(i / 3),
              }
      ),
    }));
}
