import { computed } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { productionItem } from '@/models/machines/Production';
import {
  planInventoryAddition,
  useInventoryStore,
  type InventoryItemWithPosition,
} from '@/stores/inventoryStore';

export interface StockMove {
  stack?: InventoryItemWithPosition;
  slot?: number;
  quantity?: number;
}

// Mirrors the largest single transaction accepted by productionStore.transfer.
// The store rechecks stock and capacity in its durable transaction.
const MAX_TRANSFER = 240;

export function useStockTransferLimits(
  stock: () => Record<string, number> | undefined,
  free: (item: string) => number
) {
  const inventory = useInventoryStore();
  const carried = computed(() => {
    const counts: Record<string, number> = {};
    for (const item of inventory.items) counts[item.id] = (counts[item.id] ?? 0) + item.quantity;
    return counts;
  });
  const protectedSpores = computed(() =>
    inventory.items.some((item) => item.id === 'dome_spore' && item.lineage)
  );

  function loadLimit(id: string) {
    if (id === 'dome_spore' && protectedSpores.value) return 0;
    return Math.max(0, Math.min(carried.value[id] ?? 0, free(id), MAX_TRANSFER));
  }

  function collectLimit(id: string) {
    const available = Math.min(stock()?.[id] ?? 0, MAX_TRANSFER);
    if (available <= 0) return 0;
    return planInventoryAddition(
      inventory.items,
      productionItem(id, available),
      inventory.maxInventorySize
    ).added;
  }

  function planDrop(
    id: string,
    source: 'pack' | 'here',
    requested: number,
    stack?: { quantity: number }
  ) {
    const direction: 'deposit' | 'withdraw' = source === 'pack' ? 'deposit' : 'withdraw';
    if (!Number.isInteger(requested) || requested < 1) {
      return { direction, quantity: 0, reason: 'Enter a whole quantity above zero.' };
    }
    const limit =
      source === 'pack'
        ? Math.min(loadLimit(id), stack?.quantity ?? MAX_TRANSFER)
        : collectLimit(id);
    const quantity = Math.min(requested, limit);
    let reason = '';
    if (!quantity) {
      if (source === 'pack') {
        if (id === 'dome_spore' && protectedSpores.value)
          reason = 'Plant inherited spores directly to keep their traits.';
        else reason = carried.value[id] ? 'No space here.' : 'No items left in your pack.';
      } else {
        reason = stock()?.[id] ? 'No pack space for this item.' : 'No items left here.';
      }
    }
    return { direction, quantity, reason };
  }

  return { carried, protectedSpores, loadLimit, collectLimit, planDrop };
}

// Splits and drags limit deposits to the chosen stack. Bulk moves use the resource total.
export function transferStock(
  site: string,
  item: string,
  count: number,
  direction: 'deposit' | 'withdraw',
  stackId?: string
) {
  const production = useProductionStore();
  return stackId
    ? production.transfer(site, item, count, direction, undefined, stackId)
    : production.transfer(site, item, count, direction);
}
