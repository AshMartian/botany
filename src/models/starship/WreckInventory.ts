import type { InventoryItemWithPosition } from '@/stores/inventoryStore';
import type { StarshipAnchor } from './ShipState';

export const WRECKS_STORAGE_KEY = 'terraform-pioneer-wrecks-v1';
export interface PioneerWreck {
  id: string;
  /** Older, unpublished diagnostic records may not have an owner. */
  owner?: string;
  anchor: StarshipAnchor;
  speed: number;
  items: InventoryItemWithPosition[];
}
export interface PioneerWrecks {
  version: 1;
  wrecks: PioneerWreck[];
}
export function emptyWrecks(): PioneerWrecks {
  return { version: 1, wrecks: [] };
}

/** Never guess the owner of legacy data or discard another player's wreck. */
export function ownedWrecks(records: PioneerWrecks, owner: string): PioneerWrecks {
  if (records.wrecks.some((wreck) => !wreck.owner))
    throw Error('Wreck owner is unknown. Preserve the save and restore it before continuing.');
  return { version: 1, wrecks: records.wrecks.filter((wreck) => wreck.owner === owner) };
}

/** Preserve stack identities, quantities and metadata; do not merge stacks. */
export function planWreckRecovery(
  pack: InventoryItemWithPosition[],
  contents: InventoryItemWithPosition[],
  capacity: number
) {
  const next = structuredClone(pack);
  const remaining: InventoryItemWithPosition[] = [];
  const ids = new Set(next.map((item) => item.stackId));
  const slots = new Set(next.map((item) => `${item.position.type}:${item.position.index}`));
  for (const source of contents) {
    if (ids.has(source.stackId)) throw Error('Wreck stack already exists in the pack.');
    let position = source.position;
    const originalSize = position.type === 'hotbar' ? 9 : capacity;
    if (position.index >= originalSize || slots.has(`${position.type}:${position.index}`)) {
      let index = 0;
      while (index < capacity && slots.has(`inventory:${index}`)) index++;
      if (index >= capacity) {
        remaining.push(structuredClone(source));
        continue;
      }
      position = { type: 'inventory', index };
    }
    const item = structuredClone(source);
    item.position = { ...position };
    next.push(item);
    ids.add(item.stackId);
    slots.add(`${position.type}:${position.index}`);
  }
  return { items: next, remaining };
}
