import { advanceSoy, newSoyTray, soySlots, type SoyTray } from '@/models/biology/Soy';
import { FARM, type Circuit } from '@/models/machines/Irrigation';
import { consumeItems } from '@/models/machines/MaterialAccess';
import {
  productionItem,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';
import { useBuildingStore } from './buildingStore';
import { planInventoryAddition, type ProductionDraft, useInventoryStore } from './inventoryStore';
import { useMachineStore } from './machineStore';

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
  if (!useMachineStore().isMachineEnabled(id)) throw Error('Resume garden first.');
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
  if (!tray.biomass && !tray.savedSeeds) throw Error('Nothing to collect.');
  const seeds = collect(draft, 'soy_seed', tray.savedSeeds);
  const biomass = collect(draft, 'biomass', tray.biomass);
  if (!seeds && !biomass) throw Error('Backpack full.');
  tray.savedSeeds -= seeds;
  tray.biomass -= biomass;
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
  for (const site of sites) {
    if (site.blueprintId !== FARM) continue;
    const id = site.id;
    const tray = trays[id];
    if (!tray?.planted || draft.production.recovery?.['building:' + id]?.phase === 'reserved')
      continue;
    // The circuit already accounts for power, disabled sites and available water.
    const flow = irrigation.get(id)?.litresPerMinute;
    if (!flow) continue;
    advanceSoy(tray, flow);
    if (!tray.planted) tray.savedSeeds -= collect(draft, 'soy_seed', tray.savedSeeds);
  }
}
