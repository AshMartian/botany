import { materialCounts } from './MaterialAccess';
import type { ProductionSite, ProductionState } from './Production';
import { outstanding, type ConstructionOrder } from './Worksite';

export interface DeliveryRow {
  item: string;
  need: number;
  pack: number;
  depot: number;
  send: number;
}

// Use the same calculation for the HUD, inspector and the durable inventory transaction.
// outstanding already subtracts deliveries on the road as well as accepted receipts.
export function worksiteDelivery(
  site: ConstructionOrder,
  state: ProductionState,
  items: readonly { id: string; quantity: number }[],
  sources: readonly ProductionSite[] = []
): DeliveryRow[] {
  const pack = materialCounts(items, state, []);
  const storage = materialCounts([], state, sources);
  return Object.entries(outstanding(site, state)).map(([item, need]) => {
    const held = pack[item] ?? 0;
    const depot = storage[item] ?? 0;
    return { item, need, pack: held, depot, send: site.sealing ? 0 : Math.min(need, held + depot) };
  });
}
