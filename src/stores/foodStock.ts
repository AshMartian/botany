import type { ProductionDraft } from './inventoryStore';
import { planInventoryAddition } from '@/models/inventory/InventoryAddition';
import { SpoiledFood } from '@/models/inventory/items/Biology';
import {
  ageFood,
  moveFood,
  type FoodStore,
  type PackFood,
  type Pantry,
} from '@/models/machines/Freshness';
import type { ProductionSite } from '@/models/machines/Production';
import { gardenRoom } from '@/models/machines/GardenOutlet';

function packFor({ production, playerId }: ProductionDraft): PackFood {
  // Stable across stack splits and reordering. One ledger for each player's pack.
  const packs = (production.packFood ??= {});
  return (packs['player:' + (playerId ?? 'local')] ??= {});
}

export function transferFood(
  draft: ProductionDraft,
  unit: FoodStore,
  quantity: number,
  deposit: boolean
) {
  const pack = packFor(draft);
  if (deposit) moveFood(pack, unit, quantity);
  else moveFood(unit, pack, quantity);
}

export function agePack(draft: ProductionDraft, capacity: number) {
  const count = draft.items.reduce((sum, i) => sum + (i.id === 'food' ? i.quantity : 0), 0);
  if (!count && !draft.production.packFood) return;
  const pack = packFor(draft);
  const spoiled = ageFood(pack, count);
  let remaining = spoiled;
  if (remaining) {
    // Remove from smaller stacks first to open a slot for the waste stack.
    const stacks = draft.items
      .filter((i) => i.id === 'food')
      .sort((a, b) => a.quantity - b.quantity);
    for (const stack of stacks) {
      const n = Math.min(stack.quantity, remaining);
      stack.quantity -= n;
      remaining -= n;
      if (!remaining) break;
    }
    draft.items = draft.items.filter((i) => i.quantity);
  }
  const waste = (pack.overflow ?? 0) + spoiled;
  if (!waste) return;
  const plan = planInventoryAddition(draft.items, new SpoiledFood(waste).serialize(), capacity);
  draft.items = plan.items;
  // A full pack can temporarily have no free slot for a partial stack split.
  // Keep the debit durable and retry automatically after a slot opens.
  if (plan.added < waste) pack.overflow = waste - plan.added;
  else delete pack.overflow;
}

export function ageReserve(draft: ProductionDraft, sites: readonly ProductionSite[]) {
  const { production, colony } = draft;
  if (!colony.data.food && !production.pantryFood) return;
  const pantry: Pantry = (production.pantryFood ??= {});
  const expired = ageFood(pantry, colony.data.food);
  if (expired) {
    colony.stage({ food: Math.max(0, colony.data.food - expired) });
    pantry.waste = (pantry.waste ?? 0) + expired;
  }
  // The reserve may be fractional. Return only whole portions to
  // greenhouse collection points so their belts handle the next leg.
  if (!pantry.waste) return;
  for (const site of sites) {
    if (site.blueprintId !== 'hydroponics_01' || colony.data.disabled[site.id]) continue;
    const stock = production.units[site.id]?.stock;
    if (!stock) continue;
    const n = Math.min(gardenRoom(production, site.id), Math.floor(pantry.waste + 1e-9));
    if (n) {
      stock.spoiled_food = (stock.spoiled_food ?? 0) + n;
      pantry.waste = Math.max(0, pantry.waste - n);
    }
    if (pantry.waste < 1) break;
  }
}
