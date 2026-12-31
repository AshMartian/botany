import { pendingWater } from '@/models/machines/UtilityTransfers';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import type { InventoryItemWithPosition, ProductionDraft } from '@/stores/inventoryStore';
import type { ConstructionPaymentReceipt } from './ConstructionPayment';
import type { BuildFreight } from './BuildFreight';
import { newProduction, type ProductionState } from './Production';
import { packedClaimId } from './Recovery';
import { goalRemovalBlock } from './ProductionGoals';
import { allLines, type Worksite } from './Worksite';
import { refundConstructionMaterials } from './MaterialAccess';

export type Debits = Pick<ConstructionPaymentReceipt, 'personal' | 'storage'>;
export interface ConstructionEdit {
  after: PlacedBuildingData;
  before?: PlacedBuildingData;
  plan?: { site: Worksite; request?: BuildFreight; previous?: Worksite };
  debits: Debits;
  blocked?: string;
}
export interface ConstructionResult {
  id: string;
  removed: boolean;
  planned: boolean;
}

export function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value));
}

export function describeEdit(entry: ConstructionEdit | undefined, redo: boolean, name: string) {
  if (!entry) return '';
  const action = entry.before ? 'move' : entry.plan ? 'plan' : 'build';
  return (redo ? 'Redo ' : 'Undo ') + action + ' · ' + name;
}

// Only record the affected stacks, never a snapshot of unrelated gameplay.
export function personalPayment(
  previous: InventoryItemWithPosition[],
  next: InventoryItemWithPosition[]
): Debits {
  const remaining = new Map(next.map((item) => [item.stackId, item.quantity]));
  return {
    personal: previous.flatMap((item) => {
      const quantity = item.quantity - (remaining.get(item.stackId) ?? 0);
      return quantity ? [{ ...item, quantity }] : [];
    }),
    storage: [],
  };
}

export function repay(draft: ProductionDraft, debits: Debits, sources: ReadonlySet<string>) {
  for (const item of debits.personal) {
    let needed = item.quantity;
    // The original slot may be occupied when the player undoes a build.
    // Prefer the original stack, but also accept an equivalent refunded kit.
    const candidates = draft.items.filter(
      (i) =>
        i.id === item.id &&
        i.placeableBlueprintId === item.placeableBlueprintId &&
        JSON.stringify(i.lineage) === JSON.stringify(item.lineage) &&
        JSON.stringify(i.flower) === JSON.stringify(item.flower)
    );
    candidates.sort(
      (a, b) => Number(b.stackId === item.stackId) - Number(a.stackId === item.stackId)
    );
    for (const available of candidates) {
      const take = Math.min(needed, available.quantity);
      available.quantity -= take;
      needed -= take;
      if (!needed) break;
    }
    if (needed) throw Error('Return ' + item.name + ' to the pack before redoing.');
  }
  draft.items = draft.items.filter((item) => item.quantity > 0);
  for (const { source, itemId, quantity } of debits.storage) {
    const stock = draft.production.units[source]?.stock;
    if (
      !sources.has(source) ||
      (stock?.[itemId] ?? 0) < quantity ||
      draft.production.recovery?.['building:' + source]
    )
      throw Error('Restock and enable the original Storage Zone within range.');
    stock[itemId] -= quantity;
  }
}

// In a plan transaction, inventory and worksite change in the same write.
// Building transactions use this on an isolated draft to preflight refunds.
export function credit(
  draft: ProductionDraft,
  receipt: ConstructionPaymentReceipt,
  sources: ReadonlySet<string>,
  capacity: number
) {
  const refund = { ...draft, constructionPayments: { [receipt.id]: receipt } };
  refundConstructionMaterials(refund, receipt, sources, capacity);
  draft.items = refund.items;
}

// The refund planner clones the pack and mutates only source stocks,
// packed-kit deployment flags and the receipt map. Isolate just those rows.
export function checkCredit(
  draft: ProductionDraft,
  receipt: ConstructionPaymentReceipt,
  sources: ReadonlySet<string>,
  capacity: number
) {
  const production = newProduction();
  for (const { source } of receipt.storage) {
    const unit = draft.production.units[source];
    if (unit) production.units[source] = { ...unit, stock: { ...unit.stock } };
  }
  for (const item of receipt.personal) {
    const key = packedClaimId(item.id);
    if (!key) continue;
    const claim = draft.production.recovery?.[key];
    if (!claim?.kit) continue;
    production.recovery ??= {};
    production.recovery[key] = { ...claim, kit: { ...claim.kit } };
  }
  credit(
    { colony: draft.colony, production, items: draft.items, polarSpent: {} },
    receipt,
    sources,
    capacity
  );
}

export function planIssue(state: ProductionState, request?: BuildFreight) {
  return request?.jobs.length ||
    request?.area.some((id) => state.units[id]?.buildHaul || state.units[id]?.autopilot)
    ? 'Supply started. Review the construction queue first.'
    : '';
}

export function buildUndoIssue(state: ProductionState, id: string) {
  if (allLines(state).some((l) => l.from === id || l.to === id))
    return 'Disconnect lines before undoing construction.';
  if (
    state.buildFreight?.some((d) => d.area.includes(id)) ||
    pendingWater(state).some((w) => w.tankId === id && w.status === 'pending')
  )
    return 'Finish the active supply operation first.';
  const blocked = goalRemovalBlock(state, id);
  if (blocked) return blocked;
  if (state.soy?.[id]?.soil || Object.keys(state.biology?.planters?.[id] ?? {}).length)
    return 'Garden in use. Move it or recover the supplies.';
  const unit = state.units[id];
  if (!unit) return '';
  if (Object.values(unit.stock).some((q) => q > 0))
    return 'Unload the building first or choose Move.';
  if (
    unit.batches ||
    unit.burnSeconds ||
    unit.progress ||
    unit.upcoming?.length ||
    unit.repeatRecipe ||
    unit.residue ||
    unit.produced ||
    unit.cargo ||
    unit.bays?.some(Boolean) ||
    unit.belts?.length ||
    unit.expanded ||
    (unit.reserveKwh !== undefined && (unit.powerpackModules !== 1 || unit.reserveKwh > 0)) ||
    unit.borer ||
    unit.excavationWorkKey ||
    unit.maintenanceTarget ||
    state.trades?.[id] ||
    state.biology?.beds[id]
  )
    return 'Production or service started. Choose Move instead.';
  return '';
}
