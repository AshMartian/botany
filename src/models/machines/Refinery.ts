import { metals, type Metal } from './RegolithRecovery';
import { CraftingRegistry, isRefineryRecipe } from '../building/CraftingRecipe';
import { scheduleOrders } from './ProcessorQueue';
import type { ProductionUnit } from './Production';

export const REFINERY = 'refinery_01';
export { metals, type Metal } from './RegolithRecovery';
export interface RefinerySettings {
  goal: Metal;
  auto: boolean;
  allowRegolith: boolean;
}
export const starterRefinery: Readonly<RefinerySettings> = {
  goal: 'iron',
  auto: true,
  allowRegolith: true,
};

export function validAutomation(unit: ProductionUnit) {
  const config = unit.refinery;
  const repeat = unit.repeatRecipe && CraftingRegistry.getById(unit.repeatRecipe);
  return (
    (config === undefined ||
      (!!config &&
        metals.includes(config.goal) &&
        typeof config.auto === 'boolean' &&
        typeof config.allowRegolith === 'boolean')) &&
    (unit.repeatRecipe === undefined ||
      (!!repeat && !repeat.retired && !repeat.requiresFactory && !repeat.poweredOnly)) &&
    (unit.automatic === undefined ||
      (unit.automatic === true && !!unit.recipeId && unit.batches === 1 && !unit.bays))
  );
}

export function refineryRoutes(goal: Metal) {
  if (goal === 'aluminium' || goal === 'lithium') return ['recover_' + goal];
  return [goal === 'iron' ? 'refine_iron_ore' : 'refine_silica_ore', 'refine_' + goal];
}

// The fallback toggle belongs to ore processing. A dedicated recovery
// order explicitly requests regolith even if ore mode was previously selected.
export function isWetFallback(id: string) {
  return metals.some((metal) => refineryRoutes(metal)[1] === id);
}

export function refiningRecipe(goal: Metal, stock: Record<string, number>, allowRegolith: boolean) {
  const [ore, wet] = refineryRoutes(goal);
  if (!wet || !allowRegolith) return ore;
  const raw = goal === 'iron' ? 'iron_ore' : 'silica_ore';
  if (stock[raw] >= 2) return ore;
  // Request wet feed only when there is an actual supply of aggregate or water.
  return stock.regolith >= 15 || (stock.water > 0 && !stock[raw]) ? wet : ore;
}

// A standing job fills one idle slot only. A new finite order can displace it
// until work starts. Material is debited by advanceOrder at completion.
export function releaseIdleOrder(unit: ProductionUnit) {
  if (!unit.automatic || unit.progress || unit.upcoming?.length) return;
  delete unit.automatic;
  delete unit.supplyFor;
  delete unit.recipeId;
  unit.batches = 0;
}
export function prepareProcessor(unit: ProductionUnit, refinery: boolean) {
  if (unit.progress || unit.queueSlot === -1) return;
  if (unit.automatic && unit.upcoming?.length) {
    delete unit.automatic;
    scheduleOrders(unit, unit.upcoming);
  }
  releaseIdleOrder(unit);
  const settings = unit.refinery ?? starterRefinery;
  if (!unit.batches) {
    const next = refinery
      ? settings.auto
        ? refiningRecipe(settings.goal, unit.stock, settings.allowRegolith)
        : undefined
      : unit.goal?.storage
        ? undefined
        : unit.repeatRecipe;
    if (!next) return;
    unit.automatic = true;
    unit.recipeId = next;
    unit.batches = 1;
  }
  if (refinery && unit.recipeId && isRefineryRecipe(unit.recipeId)) {
    const metal = CraftingRegistry.getById(unit.recipeId)!.outputItemId as Metal;
    const ore = metal === 'iron' ? 'iron_ore' : 'silica_ore';
    // A committed wet order promises all of its primary and secondary
    // products. Newly arrived ore is eligible again in Auto.
    if (!unit.automatic && settings.allowRegolith && isWetFallback(unit.recipeId)) return;
    // A finite order owns its selected input while deliveries are incomplete.
    // Otherwise an empty wet order changes to ore and never requests its feed.
    // Switch only when a complete alternative is available, or the player
    // disables the wet fallback. Automatic goals remain free to select a feed.
    if (
      unit.automatic ||
      !settings.allowRegolith ||
      (unit.stock[ore] ?? 0) >= 2 ||
      ((unit.stock.regolith ?? 0) >= 15 && (unit.stock.water ?? 0) >= 1)
    )
      unit.recipeId = refiningRecipe(metal, unit.stock, settings.allowRegolith);
  }
}

// Two cycles of each route can share the 64-slot hopper without a continuous
// low-grade belt crowding out ore or the water needed to finish a batch.
export function refineryIntake(unit: ProductionUnit | undefined, item: string): number {
  const settings = unit?.refinery ?? starterRefinery;
  const goal =
    unit?.batches && unit.recipeId
      ? CraftingRegistry.getById(unit.recipeId)?.outputItemId
      : settings.auto
        ? settings.goal
        : undefined;
  if (!goal || unit?.queueSlot === -1) return 0;
  if (goal === 'aluminium' || goal === 'lithium') {
    // Leave room for the entire mixed batch in the 64-slot hopper.
    const recipe = CraftingRegistry.getById(refineryRoutes(goal)[0]);
    const count =
      Object.entries(recipe?.inputs ?? {}).find(([key]) => key.toLowerCase() === item)?.[1] ?? 0;
    return Math.max(0, (goal === 'aluminium' ? 2 : 1) * count - (unit?.stock[item] ?? 0));
  }
  const limit =
    item === (goal === 'iron' ? 'iron_ore' : 'silica_ore')
      ? 4
      : !settings.allowRegolith
        ? 0
        : item === 'regolith'
          ? 30
          : item === 'water'
            ? 2
            : 0;
  return Math.max(0, limit - (unit?.stock[item] ?? 0));
}
