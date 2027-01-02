import { planResourceConsumption } from '@/models/inventory/ResourceCost';
import type { ProductionDraft, InventoryItemWithPosition } from '@/stores/inventoryStore';
import { planInventoryAddition } from '@/models/inventory/InventoryAddition';
import {
  productionItem,
  resolveProductionMaterial,
  bufferCapacity,
  unitFor,
  recipeInputs,
  type ProductionUnit,
  type ProductionSite,
  type ProductionState,
} from './Production';
import { worldPosition, type Point2, type WorldPoint } from './Spatial';
import * as Spatial from './Spatial';
import type { ConstructionPaymentReceipt } from './ConstructionPayment';
import { packedClaimId } from './Recovery';
import { emptyBays } from './FactoryBays';
export const STORAGE_ACCESS_RADIUS = 300;
export function storageDistance(a: Point2, b: Point2, origin: Point2): number {
  const distance = Reflect.get(Spatial, 'worldDistance') as
    | undefined
    | ((a: Point2, b: Point2, origin: Point2) => number);
  return distance ? distance(a, b, origin) : Math.hypot(a.x - b.x, a.z - b.z);
}
export function materialId(name: string): string {
  const id = resolveProductionMaterial(name);
  if (!id) throw new Error('Unsupported material: ' + name);
  return id;
}
export function localStorageSites(
  sites: readonly ProductionSite[],
  center: WorldPoint,
  origin: Point2,
  disabled: Readonly<Record<string, boolean>> = {}
): ProductionSite[] {
  return sites
    .filter(
      (s) =>
        s.blueprintId === 'storage_depot_01' &&
        !disabled[s.id] &&
        storageDistance(worldPosition(s, origin), center, origin) <= STORAGE_ACCESS_RADIUS
    )
    .sort((a, b) => a.id.localeCompare(b.id));
}
export function materialCounts(
  items: readonly { id: string; quantity: number }[],
  production: ProductionState,
  sources: readonly ProductionSite[]
): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const item of items) counts[item.id] = (counts[item.id] ?? 0) + item.quantity;
  for (const source of sources)
    for (const [id, q] of Object.entries(production.units[source.id]?.stock ?? {}))
      counts[id] = (counts[id] ?? 0) + q;
  return counts;
}
export function canFund(
  cost: Record<string, number>,
  items: readonly { id: string; quantity: number }[],
  production: ProductionState,
  sources: readonly ProductionSite[]
): boolean {
  const counts = materialCounts(items, production, sources);
  return Object.entries(normalizedMaterialCost(cost)).every(([id, q]) => (counts[id] ?? 0) >= q);
}
/** Only the batch already in progress owns buffer stock. Future queued work
 * remains available to a deliberate player craft. Dedicated inlets are separate. */
export function availableCraftBuffer(unit?: ProductionUnit): Record<string, number> {
  const available = { ...(unit?.stock ?? {}) };
  if (!unit) return available;
  const orders = unit.bays
    ? unit.bays.map((order, index) => ({ order, index }))
    : [{ order: unit, index: -1 }];
  for (const { order, index } of orders) {
    if (!order?.recipeId || !order.batches || !(order.progress > 0)) continue;
    for (const [id, quantity] of Object.entries(recipeInputs(order.recipeId))) {
      if (index >= 0 && unit.belts?.some((belt) => belt.to === index && belt.item === id)) continue;
      available[id] = Math.max(0, (available[id] ?? 0) - quantity);
    }
  }
  return available;
}

function manualDepots(
  production: ProductionState,
  sources: readonly ProductionSite[],
  station: ProductionSite
) {
  return [
    ...new Map(
      sources
        .filter(
          (source) =>
            source.id !== station.id &&
            source.blueprintId === 'storage_depot_01' &&
            production.recovery?.['building:' + source.id]?.phase !== 'reserved'
        )
        .map((source) => [source.id, source])
    ).values(),
  ].sort((a, b) => a.id.localeCompare(b.id));
}

export function manualMaterialCounts(
  items: readonly { id: string; quantity: number }[],
  production: ProductionState,
  sources: readonly ProductionSite[],
  station: ProductionSite
): Record<string, number> {
  const counts = materialCounts(items, production, manualDepots(production, sources, station));
  for (const [id, q] of Object.entries(availableCraftBuffer(production.units[station.id])))
    counts[id] = (counts[id] ?? 0) + q;
  return counts;
}

/** Quotes and the durable transaction share this direct source plan. */
export function planManualMaterials(
  draft: Pick<ProductionDraft, 'items' | 'production'>,
  cost: Record<string, number>,
  sources: readonly ProductionSite[],
  station: ProductionSite
) {
  const free = availableCraftBuffer(draft.production.units[station.id]);
  const withdrawals: Array<{ source: string; id: string; quantity: number }> = [];
  const personal: Record<string, number> = {};
  const depots = manualDepots(draft.production, sources, station);
  for (const [id, quantity] of Object.entries(normalizedMaterialCost(cost))) {
    const own = Math.min(quantity, free[id] ?? 0);
    if (own) withdrawals.push({ source: station.id, id, quantity: own });
    let needed = quantity - own;
    const pack = draft.items
      .filter((item) => item.id === id)
      .reduce((n, item) => n + item.quantity, 0);
    personal[id] = Math.min(needed, pack);
    needed -= personal[id];
    for (const source of depots) {
      const take = Math.min(needed, draft.production.units[source.id]?.stock[id] ?? 0);
      if (take > 0) withdrawals.push({ source: source.id, id, quantity: take });
      needed -= take;
      if (!needed) break;
    }
    if (needed > 0) throw Error('Insufficient resources.');
  }
  return { items: consumeItems(draft.items, personal), withdrawals };
}

export function payManualMaterials(
  draft: ProductionDraft,
  cost: Record<string, number>,
  sources: readonly ProductionSite[],
  station: ProductionSite
) {
  const plan = planManualMaterials(draft, cost, sources, station);
  draft.items = plan.items;
  for (const { source, id, quantity } of plan.withdrawals)
    unitFor(draft.production, source).stock[id] -= quantity;
}

/** Stage an entire order into personal inventory or leave every store unchanged. */
export function planStaging(
  draft: Pick<ProductionDraft, 'items' | 'production'>,
  cost: Record<string, number>,
  sources: readonly ProductionSite[],
  capacity: number
) {
  if (!canFund(cost, draft.items, draft.production, sources))
    throw new Error('Not enough materials in inventory and nearby Storage Zones.');
  let items = draft.items;
  const withdrawals: Array<{ source: string; id: string; quantity: number }> = [];
  for (const [name, q] of Object.entries(cost)) {
    const id = materialId(name),
      have = items.filter((i) => i.id === id).reduce((n, i) => n + i.quantity, 0);
    let needed = Math.max(0, q - have);
    for (const source of sources) {
      const available = draft.production.units[source.id]?.stock[id] ?? 0,
        take = Math.min(needed, available);
      if (!take) continue;
      const plan = planInventoryAddition(items, productionItem(id, take), capacity);
      if (plan.added !== take)
        throw new Error('Clear inventory space to stage construction materials.');
      items = plan.items;
      withdrawals.push({ source: source.id, id, quantity: take });
      needed -= take;
    }
  }
  return { items, withdrawals };
}
export function stageMaterials(
  draft: ProductionDraft,
  cost: Record<string, number>,
  sources: readonly ProductionSite[],
  capacity: number
): void {
  const plan = planStaging(draft, cost, sources, capacity);
  draft.items = plan.items;
  for (const w of plan.withdrawals) unitFor(draft.production, w.source).stock[w.id] -= w.quantity;
}
export function consumeItems(
  items: InventoryItemWithPosition[],
  cost: Record<string, number>
): InventoryItemWithPosition[] {
  const result = planResourceConsumption(items, cost);
  if (!result) throw new Error('Insufficient materials.');
  return result;
}

export function normalizedMaterialCost(
  cost: Record<string, number>,
  resolveId: (name: string) => string = materialId
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [name, quantity] of Object.entries(cost)) {
    if (!Number.isSafeInteger(quantity) || quantity < 0)
      throw new Error('Invalid construction cost.');
    if (!quantity) continue;
    const id = resolveId(name);
    result[id] = (result[id] ?? 0) + quantity;
    if (!Number.isSafeInteger(result[id])) throw new Error('Invalid construction cost.');
  }
  return result;
}

/** Debit the actual sources directly; backpack capacity never enters this plan. */
export function payConstructionMaterials(
  draft: ProductionDraft,
  cost: Record<string, number>,
  sources: readonly ProductionSite[],
  identity: {
    id: string;
    playerId: string;
    kit?: { stackId: string; blueprintId: string; recoveredFrom?: string };
    storageOnly?: boolean;
  }
): ConstructionPaymentReceipt {
  if (!draft.constructionPayments)
    throw new Error('Construction requires an exclusive durable payment transaction.');
  const journal = draft.constructionPayments;
  if (!identity.id || !identity.playerId)
    throw new Error('Construction payment identity unavailable.');
  if (journal[identity.id]) throw new Error('This construction payment is already pending.');
  const debits = debitConstructionMaterials(draft, cost, sources, identity.kit, identity);
  const receipt = {
    id: identity.id,
    buildingId: identity.id,
    playerId: identity.playerId,
    ...debits,
  };
  draft.constructionPayments = { ...journal, [receipt.id]: receipt };
  return receipt;
}

// For lines and equipment the purchase and the addition are one save.
// Only separate building placement needs a durable recovery receipt.
export function debitConstructionMaterials(
  draft: ProductionDraft,
  cost: Record<string, number>,
  sources: readonly ProductionSite[],
  kit?: { stackId: string; blueprintId: string; recoveredFrom?: string },
  options?: { id: string; storageOnly?: boolean }
) {
  const identity = { kit, id: options?.id ?? '', storageOnly: options?.storageOnly ?? false };
  let items = draft.items.map((item) => ({ ...item, position: { ...item.position } }));
  const receipt: Pick<ConstructionPaymentReceipt, 'personal' | 'storage'> = {
    personal: [],
    storage: [],
  };
  const debitItem = (index: number, quantity: number) => {
    const item = items[index];
    receipt.personal.push({ ...item, position: { ...item.position }, quantity });
    item.quantity -= quantity;
  };
  if (identity.kit) {
    if (identity.storageOnly)
      throw new Error('Automated construction cannot spend a personal kit.');
    const { stackId } = identity.kit;
    const index = items.findIndex((item) => item.stackId === stackId);
    if (
      index < 0 ||
      items[index].quantity < 1 ||
      items[index].placeableBlueprintId !== identity.kit.blueprintId ||
      packedClaimId(items[index].id) !== identity.kit.recoveredFrom
    )
      throw new Error('The selected building kit is unavailable.');
    debitItem(index, 1);
  }
  const withdrawals = new Map<string, number>();
  const eligible = [
    ...new Map(
      sources
        .filter(
          (s) =>
            s.blueprintId === 'storage_depot_01' &&
            draft.production.recovery?.['building:' + s.id]?.phase !== 'reserved'
        )
        .map((s) => [s.id, s])
    ).values(),
  ].sort((a, b) => a.id.localeCompare(b.id));
  for (const [id, quantity] of Object.entries(normalizedMaterialCost(cost))) {
    let needed = quantity;
    for (let index = 0; !identity.storageOnly && index < items.length && needed > 0; index++) {
      if (items[index].id.toLowerCase() !== id.toLowerCase()) continue;
      const take = Math.min(needed, items[index].quantity);
      if (take > 0) {
        debitItem(index, take);
        needed -= take;
      }
    }
    for (const source of eligible) {
      if (!needed) break;
      const key = source.id + '\0' + id;
      const take = Math.min(
        needed,
        (draft.production.units[source.id]?.stock[id] ?? 0) - (withdrawals.get(key) ?? 0)
      );
      if (take > 0) {
        receipt.storage.push({ source: source.id, itemId: id, quantity: take });
        withdrawals.set(key, (withdrawals.get(key) ?? 0) + take);
        needed -= take;
      }
    }
    if (needed > 0)
      throw new Error(
        identity.storageOnly
          ? 'Not enough materials in enabled Storage Zones within 300 m of the work site.'
          : 'Not enough materials in inventory and enabled Storage Zones within 300 m.'
      );
  }
  items = items.filter((item) => item.quantity > 0);
  // Publish the plan only after every cost and kit has been validated.
  if (identity.kit?.recoveredFrom) {
    const claim = draft.production.recovery?.[identity.kit.recoveredFrom];
    if (
      !claim?.kit ||
      claim.phase !== 'claimed' ||
      claim.blueprintId !== identity.kit.blueprintId ||
      claim.kit.deployedAs ||
      draft.production.units[identity.id]
    )
      throw new Error('This packed structure is unavailable or already deployed.');
    // Reserve the unique kit in the same transaction as its inventory debit.
    // New sites start without old routes, active orders, or production credits.
    const kit = claim.kit;
    kit.deployedAs = identity.id;
    if (
      kit.condition !== undefined ||
      kit.energyWh !== undefined ||
      kit.residue ||
      kit.reserveKwh !== undefined ||
      kit.expanded ||
      kit.chargeKwh !== undefined
    ) {
      const unit = unitFor(draft.production, identity.id);
      if (kit.condition !== undefined) unit.condition = kit.condition;
      if (kit.energyWh !== undefined) unit.energyWh = kit.energyWh;
      if (kit.residue) unit.residue = { ...kit.residue };
      if (kit.reserveKwh !== undefined) unit.reserveKwh = kit.reserveKwh;
      if (kit.powerpackModules !== undefined) unit.powerpackModules = kit.powerpackModules;
      if (kit.expanded) {
        unit.expanded = kit.expanded;
        unit.bays = emptyBays(kit.expanded);
      }
      if (kit.chargeKwh !== undefined)
        unit.meter = {
          chargeKwh: kit.chargeKwh,
          usedKwh: 0,
          inputKw: 0,
          demandKw: 0,
          drawKw: 0,
          connected: false,
          powered: [],
          runningBelts: [],
          runningLines: [],
        };
    }
  }
  draft.items = items;
  for (const debit of receipt.storage)
    draft.production.units[debit.source].stock[debit.itemId] -= debit.quantity;
  return receipt;
}

/** Compensation restores deltas, never stale whole inventories/buffers.
 * If a source/slot is unavailable, the atomic draft aborts and its durable claim remains. */
export function refundConstructionMaterials(
  draft: ProductionDraft,
  receipt: ConstructionPaymentReceipt,
  availableSourceIds: ReadonlySet<string>,
  capacity: number
): void {
  const held = draft.constructionPayments?.[receipt.id];
  if (!held) return;
  receipt = held;
  for (const debit of receipt.storage)
    if (!availableSourceIds.has(debit.source) || !draft.production.units[debit.source])
      throw new Error('Construction recovery retained: original Storage Zone is unavailable.');
  let items = draft.items.map((item) => ({ ...item, position: { ...item.position } }));
  for (const debit of receipt.personal) {
    let remaining = debit.quantity;
    const existing = items.find((item) => item.stackId === debit.stackId);
    if (existing) {
      if (existing.id !== debit.id)
        throw new Error('Construction recovery retained: personal stack changed.');
      const take = Math.min(remaining, Math.max(0, existing.maxStackSize - existing.quantity));
      existing.quantity += take;
      remaining -= take;
    } else if (
      (debit.position.type === 'hotbar' || debit.position.index < capacity) &&
      !items.some(
        (item) =>
          item.position.type === debit.position.type && item.position.index === debit.position.index
      )
    ) {
      items.push({ ...debit, position: { ...debit.position } });
      remaining = 0;
    }
    if (remaining > 0) {
      const addition = planInventoryAddition(items, { ...debit, quantity: remaining }, capacity);
      if (addition.added !== remaining)
        throw new Error(
          'Construction recovery retained: clear a personal inventory slot and retry.'
        );
      items = addition.items;
    }
  }
  const totals = new Map<string, number>();
  for (const debit of receipt.storage)
    totals.set(debit.source, (totals.get(debit.source) ?? 0) + debit.quantity);
  for (const [id, quantity] of totals)
    if (
      Object.values(draft.production.units[id].stock).reduce((sum, q) => sum + q, 0) + quantity >
      bufferCapacity('storage_depot_01')
    )
      throw new Error('Construction recovery retained: make room in the original Storage Zone.');
  draft.items = items;
  for (const item of receipt.personal) {
    const key = packedClaimId(item.id);
    if (!key) continue;
    const kit = draft.production.recovery?.[key]?.kit;
    if (kit?.deployedAs !== receipt.id)
      throw new Error('Packed structure recovery needs its original payment record.');
    delete kit.deployedAs;
    delete draft.production.units[receipt.id];
  }
  for (const debit of receipt.storage) {
    const stock = draft.production.units[debit.source].stock;
    stock[debit.itemId] = (stock[debit.itemId] ?? 0) + debit.quantity;
  }
  delete draft.constructionPayments?.[receipt.id];
}
