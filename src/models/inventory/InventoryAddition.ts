import { v4 as generateUUID } from 'uuid';
import type { InventoryItemWithPosition } from '@/stores/inventoryStore';
import type { IInventoryItem } from './InventoryItem';

/** Prepare bounded stacks without mutating the live inventory or claiming unaccepted units. */
export function planInventoryAddition(
  current: InventoryItemWithPosition[],
  item: IInventoryItem,
  capacity: number
): { items: InventoryItemWithPosition[]; added: number } {
  const next = current.map((entry) => ({ ...entry, position: { ...entry.position } }));
  if (!Number.isFinite(item.quantity) || item.quantity <= 0) return { items: next, added: 0 };
  const requested = Math.floor(item.quantity);
  let remaining = requested;
  const limit =
    item.stackable && Number.isFinite(item.maxStackSize)
      ? Math.max(1, Math.floor(item.maxStackSize))
      : 1;
  if (item.stackable)
    for (const entry of next) {
      if (entry.id !== item.id || !entry.stackable || remaining <= 0) continue;
      const take = Math.max(0, Math.min(remaining, entry.maxStackSize - entry.quantity));
      entry.quantity += take;
      remaining -= take;
    }
  while (remaining > 0) {
    const occupied = new Set(
      next
        .filter((entry) => entry.position.type === 'inventory')
        .map((entry) => entry.position.index)
    );
    let index = 0;
    while (occupied.has(index) && index < capacity) index++;
    if (index >= capacity) break;
    const quantity = Math.min(remaining, limit);
    next.push({
      ...item,
      ...(item.flower ? { flower: { ...item.flower } } : {}),
      quantity,
      stackId: generateUUID(),
      position: { type: 'inventory', index },
    });
    remaining -= quantity;
  }
  return { items: next, added: requested - remaining };
}
