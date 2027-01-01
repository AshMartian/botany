import { moveFood } from '@/models/machines/Freshness';
import { gardenRoom, loadGardenOutlet } from '@/models/machines/GardenOutlet';
import {
  advanceSoy,
  ENRICHED_POTS,
  SOY_SECONDS,
  foodReserve,
  newSoyTray,
  soySlots,
  type SoyTray,
} from '@/models/biology/Soy';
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

function collect(draft: ProductionDraft, item: 'soy_seed' | 'biomass', quantity: number) {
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
  const stock = draft.production.units[id]?.stock;
  const delivered = !tray.soil && !!stock?.enriched_soil;
  const enriched =
    !tray.soil && (delivered || !draft.items.some((i) => i.id === 'soil' && i.quantity));
  draft.items = consumeItems(draft.items, {
    [enriched ? 'enriched_soil' : 'soil']: tray.soil || delivered ? 0 : 1,
    soy_seed: slots - saved,
  });
  if (delivered) stock.enriched_soil--;
  if (enriched) tray.enrichedPots = ENRICHED_POTS;
  tray.savedSeeds -= saved;
  tray.soil = true;
  tray.planted = slots;
  return 'Soy planted.';
}

export function collectSoy(draft: ProductionDraft, id: string) {
  const tray = garden(draft.production, id);
  const stock = draft.production.units[id]?.stock;
  if (!tray.biomass && !tray.savedSeeds && !stock?.biomass) throw Error('Nothing to collect.');
  const seeds = collect(draft, 'soy_seed', tray.savedSeeds);
  const biomass = collect(draft, 'biomass', tray.biomass + (stock?.biomass ?? 0));
  if (!seeds && !biomass) throw Error('Backpack full.');
  tray.savedSeeds -= seeds;
  const fromStock = Math.min(stock?.biomass ?? 0, biomass);
  if (fromStock) stock.biomass -= fromStock;
  tray.biomass -= biomass - fromStock;
  return 'Collected.';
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
    // A stopped tray still feeds the emergency reserve. Move whole portions
    // oldest first, keeping their age and never crediting a second harvest.
    const unit = draft.production.units[id];
    const topUp = Math.min(unit?.stock.food ?? 0, Math.floor(reserve - protectedFood));
    if (topUp > 0) {
      moveFood(unit, (draft.production.pantryFood ??= {}), topUp);
      unit.stock.food -= topUp;
      draft.colony.stage({ food: colony.food + topUp });
      protectedFood += topUp;
    }
    const paid = colony.gardenReceipts['soy:' + id] ?? 0;
    const flow = irrigation.get(id)?.litresPerMinute ?? 0;
    if (tray.planted && (flow || tray.progress === SOY_SECONDS)) {
      const stock = unit?.stock;
      if (!tray.enrichedPots && stock?.enriched_soil) {
        stock.enriched_soil--;
        tray.enrichedPots = ENRICHED_POTS;
      }
      // Reserve room for the whole crop, including any unpaid fraction or legacy backlog.
      const waiting = tray.produce - (tray.packed ?? 0) - paid;
      const room =
        gardenRoom(draft.production, id) + Math.max(0, reserve - protectedFood) - waiting;
      const rest = tray.enrichedPots ? tray.planted - tray.enrichedPots : 0;
      advanceSoy(tray, flow, room);
      // If a mixed harvest straddles doses, keep every fertilized pot on the next dose.
      if (rest > 0 && !tray.enrichedPots && stock?.enriched_soil) {
        stock.enriched_soil--;
        tray.enrichedPots = ENRICHED_POTS - rest;
      }
      if (!tray.planted) tray.savedSeeds -= collect(draft, 'soy_seed', tray.savedSeeds);
    }
    const pending = tray.produce - (tray.packed ?? 0) - paid;
    if (pending > 0 || tray.biomass) {
      const keep = Math.min(Math.max(0, pending), Math.max(0, reserve - protectedFood));
      protectedFood += keep;
      loadGardenOutlet(draft.production, sites, id, tray, pending - keep);
    }
  }
}
