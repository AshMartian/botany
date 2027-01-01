import { newSoyTray, soySlots } from '@/models/biology/Soy';
import { FARM, type Site } from '@/models/machines/Irrigation';
import { Soil, SoySeed } from '@/models/inventory/items';
import { useBuildingStore } from './buildingStore';
import { useProductionStore } from './productionStore';
import { planInventoryAddition, useInventoryStore, type ProductionDraft } from './inventoryStore';

function supply(draft: ProductionDraft, seeds: number, soil: boolean, capacity: number) {
  let items = draft.items;
  for (const resource of [...(seeds ? [new SoySeed(seeds)] : []), ...(soil ? [new Soil()] : [])]) {
    const plan = planInventoryAddition(items, resource.serialize(), capacity);
    if (plan.added !== resource.quantity) return false;
    items = plan.items;
  }
  draft.items = items;
  return true;
}

// The building list is loaded before this transaction. Only gardens already built
// in a pre-crop save inherit a productive tray. Even an empty map marks migration.
export function prepareSoy(
  draft: ProductionDraft,
  sites: readonly Site[],
  player: string,
  capacity: number
) {
  const { production } = draft;
  if (!production.soy) {
    production.soy = {};
    for (const s of sites) {
      if (s.blueprintId === FARM) production.soy[s.id] = newSoyTray(soySlots(production, s.id));
    }
  }
  const kits = (production.soyKits ??= {});
  const key = 'player:' + player;
  if (!kits[key] && supply(draft, 48, true, capacity)) kits[key] = true;
}

// A lost first crop must not require settlers (who need food to arrive).
// Top up only the shortfall for one tray and never duplicate stored supplies.
function shortage(
  { production, items }: Pick<ProductionDraft, 'production' | 'items'>,
  id: string
) {
  const trays = Object.values(production.soy ?? {});
  if (
    !production.soy ||
    trays.some((t) => t.planted) ||
    !useBuildingStore().placedBuildings.some((s) => s.id === id && s.blueprintId === FARM)
  )
    return;
  const count = (key: string) =>
    items.reduce((n, i) => n + (i.id === key ? i.quantity : 0), 0) +
    Object.values(production.recovery ?? {}).reduce(
      (n, claim) => n + (claim.phase === 'ready' ? (claim.stock[key] ?? 0) : 0),
      0
    ) +
    Object.values(production.units).reduce((n, u) => n + (u.stock[key] ?? 0), 0);
  const seeds = Math.max(
    0,
    soySlots(production, id) - count('soy_seed') - trays.reduce((n, t) => n + t.savedSeeds, 0)
  );
  const soil = !trays.some((t) => t.soil) && !count('soil') && !count('enriched_soil');
  return soil || seeds ? { seeds, soil } : undefined;
}

export function canRecoverSoy(id: string) {
  return !!shortage(
    { production: useProductionStore().data, items: useInventoryStore().items },
    id
  );
}

export function recoverSoy(id: string) {
  return useProductionStore().transact((draft) => {
    const need = shortage(draft, id);
    if (!need) throw Error('Check stored supplies.');
    if (!supply(draft, need.seeds, need.soil, useInventoryStore().maxInventorySize))
      throw Error('Free pack space.');
    return 'Supplies restored';
  });
}
