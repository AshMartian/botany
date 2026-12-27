import type { IInventoryItem } from './InventoryItem';
import type { BuildResourceCost } from '@/models/building/BuildObject';
import type { InventoryItemWithPosition } from '@/stores/inventoryStore';
export function matchesResource(item: IInventoryItem, resourceName: string): boolean {
  const normalizedTarget = resourceName.trim().toLowerCase();
  return (
    item.name.trim().toLowerCase() === normalizedTarget ||
    item.id.trim().toLowerCase() === normalizedTarget
  );
}

function getAvailableResourceCount(items: IInventoryItem[], name: string) {
  return items.filter((i) => matchesResource(i, name)).reduce((n, i) => n + i.quantity, 0);
}
export function hasRequiredResources(
  inventoryItems: IInventoryItem[],
  recipe: BuildResourceCost | undefined
): boolean {
  if (!recipe) return true;
  for (const [resourceName, requiredAmount] of Object.entries(recipe)) {
    if (requiredAmount <= 0) continue;
    const totalAvailable = getAvailableResourceCount(inventoryItems, resourceName);
    if (totalAvailable < requiredAmount) {
      return false;
    }
  }
  return true;
}

export function planResourceConsumption(
  items: InventoryItemWithPosition[],
  cost: BuildResourceCost | undefined
): InventoryItemWithPosition[] | null {
  if (!hasRequiredResources(items, cost)) return null;
  const remaining = new Map(items.map((item) => [item.stackId, item.quantity]));
  for (const [resource, required] of Object.entries(cost ?? {})) {
    let needed = Math.max(0, required);
    for (const item of items) {
      if (!matchesResource(item, resource) || needed <= 0) continue;
      const take = Math.min(needed, remaining.get(item.stackId) ?? 0);
      remaining.set(item.stackId, (remaining.get(item.stackId) ?? 0) - take);
      needed -= take;
    }
  }
  return items
    .filter((item) => (remaining.get(item.stackId) ?? 0) > 0)
    .map((item) => ({
      ...item,
      position: { ...item.position },
      quantity: remaining.get(item.stackId) ?? item.quantity,
    }));
}
