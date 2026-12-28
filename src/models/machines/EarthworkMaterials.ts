import type { InventoryItemWithPosition, ProductionDraft } from '@/stores/inventoryStore';
import { planInventoryAddition } from '@/stores/inventoryStore';
import { consumeItems } from './MaterialAccess';
import {
  bufferCapacity,
  usedCapacity,
  productionItem,
  unitFor,
  type ProductionSite,
} from './Production';
export interface EarthworkMaterialPlan {
  items: InventoryItemWithPosition[];
  storage: { id: string; delta: number }[];
  packHeadroom: number;
  storageHeadroom: number;
}
/** Pack first, then caller-validated nearby stores; a partial transfer is never an accepted plan. */
export function planEarthworkMaterials(
  draft: Pick<ProductionDraft, 'items' | 'production'>,
  needed: number,
  yielded: number,
  sources: readonly ProductionSite[],
  capacity: number
): EarthworkMaterialPlan {
  if (
    ![needed, yielded, capacity].every(Number.isSafeInteger) ||
    needed < 0 ||
    yielded < 0 ||
    capacity < 0 ||
    (needed && yielded)
  )
    throw Error('Invalid earthwork material order.');
  let items = draft.items,
    remaining = needed;
  const storage = new Map<string, number>(),
    seen = new Set<string>();
  const packHeadroom = planInventoryAddition(
    items,
    productionItem('regolith', 1_000_000),
    capacity
  ).added;
  const destinations = sources.filter((source) => {
    if (source.blueprintId !== 'storage_depot_01' || seen.has(source.id)) return false;
    seen.add(source.id);
    return true;
  });
  const storageHeadroom = destinations.reduce(
    (sum, s) =>
      sum + Math.max(0, bufferCapacity(s.blueprintId) - usedCapacity(draft.production.units[s.id])),
    0
  );
  const personal = items.filter((i) => i.id === 'regolith').reduce((sum, i) => sum + i.quantity, 0),
    take = Math.min(remaining, personal);
  if (take) {
    items = consumeItems(items, { Regolith: take });
    remaining -= take;
  }
  for (const source of destinations) {
    const q = Math.min(remaining, draft.production.units[source.id]?.stock.regolith ?? 0);
    if (q) {
      storage.set(source.id, -q);
      remaining -= q;
    }
  }
  if (remaining) throw Error('Not enough regolith in the pack and eligible nearby Storage Zones.');
  remaining = yielded;
  if (yielded > 0) {
    const addition = planInventoryAddition(items, productionItem('regolith', yielded), capacity);
    items = addition.items;
    remaining -= addition.added;
  }
  for (const source of destinations) {
    const free = Math.max(
      0,
      bufferCapacity(source.blueprintId) -
        usedCapacity(draft.production.units[source.id]) -
        (storage.get(source.id) ?? 0)
    );
    const q = Math.min(remaining, free);
    if (q) {
      storage.set(source.id, (storage.get(source.id) ?? 0) + q);
      remaining -= q;
    }
  }
  if (remaining) throw Error('The pack and eligible Storage Zones cannot hold all cut regolith.');
  return {
    items,
    storage: [...storage].map(([id, delta]) => ({ id, delta })),
    packHeadroom,
    storageHeadroom,
  };
}
export function applyEarthworkMaterials(draft: ProductionDraft, plan: EarthworkMaterialPlan): void {
  draft.items = plan.items;
  for (const { id, delta } of plan.storage) {
    const unit = unitFor(draft.production, id);
    unit.stock.regolith = (unit.stock.regolith ?? 0) + delta;
  }
}
