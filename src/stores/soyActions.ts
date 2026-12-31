import { loadGardenOutlet } from '@/models/machines/GardenOutlet';
import { advanceSoy, foodReserve, newSoyTray, soySlots, type SoyTray } from '@/models/biology/Soy';
import { FARM, pantryCapacity, type Circuit } from '@/models/machines/Irrigation';
import { consumeItems } from '@/models/machines/MaterialAccess';
import {
  productionItem,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';
import { useBuildingStore } from './buildingStore';
import { planInventoryAddition, type ProductionDraft, useInventoryStore } from './inventoryStore';

export function garden(production: ProductionState, id: string): SoyTray {
  if (!useBuildingStore().placedBuildings.some((s) => s.id === id && s.blueprintId === FARM))
    throw Error('Garden unavailable.');
  if (production.recovery?.['building:' + id]?.phase === 'reserved')
    throw Error('Finish or cancel recovery first.');
  return ((production.soy ??= {})[id] ??= newSoyTray());
}

function collect(draft: ProductionDraft, item: 'soy_seed' | 'biomass' | 'food', quantity: number) {
  if (!quantity) return 0;
  const plan = planInventoryAddition(
    draft.items,
    productionItem(item, quantity),
    useInventoryStore().maxInventorySize
  );
  draft.items = plan.items;
  return plan.added;
}

export function sowSoy(draft: ProductionDraft, id: string) {
  const tray = garden(draft.production, id);
  if (tray.planted) throw Error('Soy already planted.');
  if (draft.colony.data.disabled[id]) throw Error('Resume garden first.');
  const slots = soySlots(draft.production, id);
  const saved = Math.min(slots, tray.savedSeeds);
  draft.items = consumeItems(draft.items, { soil: tray.soil ? 0 : 1, soy_seed: slots - saved });
  tray.savedSeeds -= saved;
  tray.soil = true;
  tray.planted = slots;
  return 'Soy planted.';
}

export function collectSoy(draft: ProductionDraft, id: string) {
  const tray = garden(draft.production, id);
  const stock = draft.production.units[id]?.stock;
  if (!tray.biomass && !tray.savedSeeds && !stock?.food && !stock?.biomass)
    throw Error('Nothing to collect.');
  const seeds = collect(draft, 'soy_seed', tray.savedSeeds);
  const food = collect(draft, 'food', stock?.food ?? 0);
  const biomass = collect(draft, 'biomass', tray.biomass + (stock?.biomass ?? 0));
  if (!seeds && !biomass && !food) throw Error('Backpack full.');
  tray.savedSeeds -= seeds;
  const fromStock = Math.min(stock?.biomass ?? 0, biomass);
  if (fromStock) stock.biomass -= fromStock;
  if (food) stock.food -= food;
  tray.biomass -= biomass - fromStock;
  return 'Collected.';
}

export function packSoyFood(draft: ProductionDraft, id: string) {
  garden(draft.production, id);
  const { food, settlers } = draft.colony.data;
  if (food < foodReserve(settlers) + 1) throw Error('Keep a pantry reserve.');
  if (!collect(draft, 'food', 1)) throw Error('Backpack full.');
  draft.colony.stage({ food: food - 1 });
  return 'Food packed.';
}

/** Specialty plants take priority. Return the displaced soy seed in the same
 * transaction that plants the new variety. Never overwrite another flower. */
export function reserveSpecialtyCups(draft: ProductionDraft, id: string) {
  const tray = draft.production.soy?.[id];
  if (!tray?.planted) return;
  const displaced = tray.planted - soySlots(draft.production, id);
  if (displaced <= 0) return;
  tray.planted -= displaced;
  tray.savedSeeds += displaced - collect(draft, 'soy_seed', displaced);
}

export function growSoy(
  draft: ProductionDraft,
  sites: readonly ProductionSite[],
  irrigation: ReadonlyMap<string, Circuit>
) {
  const trays = draft.production.soy;
  if (!trays) return;
  const colony = draft.colony.data;
  const reserve = Math.min(pantryCapacity(sites), foodReserve(colony.settlers));
  let protectedFood = colony.food;
  for (const site of sites) {
    if (site.blueprintId !== FARM) continue;
    const id = site.id;
    const tray = trays[id];
    if (
      !tray ||
      colony.disabled[id] ||
      draft.production.recovery?.['building:' + id]?.phase === 'reserved'
    )
      continue;
    const flow = irrigation.get(id)?.litresPerMinute;
    if (flow && tray.planted) {
      advanceSoy(tray, flow);
      if (!tray.planted) tray.savedSeeds -= collect(draft, 'soy_seed', tray.savedSeeds);
    }
    // The pantry and the outlet can never claim the same portion of a harvest.
    // Older overflow stays claimable if an outlet is added while irrigation is idle.
    const paid = colony.gardenReceipts['soy:' + id] ?? 0;
    const pending = tray.produce - (tray.packed ?? 0) - paid;
    if (pending > 0 || tray.biomass) {
      const keep = Math.min(Math.max(0, pending), Math.max(0, reserve - protectedFood));
      protectedFood += keep;
      loadGardenOutlet(draft.production, sites, id, tray, pending - keep);
    }
  }
}
