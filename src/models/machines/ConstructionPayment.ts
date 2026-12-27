import type { InventoryItemWithPosition } from '@/stores/inventoryStore';

export const CONSTRUCTION_PAYMENTS_KEY = 'terraform-construction-payments-v1';
export interface ConstructionPaymentReceipt {
  id: string;
  buildingId: string;
  playerId: string;
  personal: InventoryItemWithPosition[];
  storage: Array<{ source: string; itemId: string; quantity: number }>;
}
export type ConstructionPayments = Record<string, ConstructionPaymentReceipt>;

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
