import type { InventoryItemWithPosition } from '@/stores/inventoryStore';

export const CONSTRUCTION_PAYMENTS_KEY = 'terraform-construction-payments-v1';
export interface ConstructionPaymentReceipt {
  /** Apply only after the matching move pose is durable, including after a crash. */
  surveys?: Record<string, { before: string; length: number }>;
  /** The world-space opening left behind by a Terr-C home relocation. */
  quarryPlanId?: string;
  id: string;
  buildingId: string;
  playerId: string;
  personal: InventoryItemWithPosition[];
  storage: Array<{ source: string; itemId: string; quantity: number }>;
}
export type ConstructionPayments = Record<string, ConstructionPaymentReceipt>;

export function movedBuildingId(key: string) {
  return /^(?:undo-)?move:[^:]+:(.+)$/.exec(key)?.[1];
}

/** Unfinished receipts survive reloads independently of transient placement UI. */
export function restoreConstructionPayments(value: unknown): ConstructionPayments {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Invalid construction payment journal.');
  for (const [id, receipt] of Object.entries(value)) {
    if (
      !receipt ||
      receipt.id !== id ||
      receipt.buildingId !== id ||
      typeof receipt.playerId !== 'string' ||
      !Array.isArray(receipt.personal) ||
      !Array.isArray(receipt.storage)
    )
      throw new Error('Invalid construction payment receipt.');
    if (
      receipt.surveys !== undefined &&
      (!receipt.surveys ||
        typeof receipt.surveys !== 'object' ||
        Array.isArray(receipt.surveys) ||
        Object.values(receipt.surveys as NonNullable<ConstructionPaymentReceipt['surveys']>).some(
          (entry) =>
            !entry ||
            typeof entry.before !== 'string' ||
            !Number.isFinite(entry.length) ||
            entry.length < 0.5 ||
            entry.length > 48
        ))
    )
      throw Error('Invalid conveyor movement survey.');
    if (
      receipt.quarryPlanId !== undefined &&
      (!movedBuildingId(id) ||
        typeof receipt.quarryPlanId !== 'string' ||
        !receipt.quarryPlanId ||
        receipt.quarryPlanId.length > 80)
    )
      throw Error('Invalid quarry movement receipt.');
    for (const item of receipt.personal)
      if (
        typeof item.stackId !== 'string' ||
        typeof item.id !== 'string' ||
        !Number.isSafeInteger(item.quantity) ||
        item.quantity <= 0 ||
        !item.position ||
        !['inventory', 'hotbar'].includes(item.position.type) ||
        !Number.isSafeInteger(item.position.index) ||
        item.position.index < 0
      )
        throw new Error('Invalid personal construction debit.');
    for (const debit of receipt.storage)
      if (
        typeof debit.source !== 'string' ||
        typeof debit.itemId !== 'string' ||
        !Number.isSafeInteger(debit.quantity) ||
        debit.quantity <= 0
      )
        throw new Error('Invalid storage construction debit.');
  }
  return JSON.parse(JSON.stringify(value)) as ConstructionPayments;
}
