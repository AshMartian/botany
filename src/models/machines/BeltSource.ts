import { CraftingRegistry, isRefineryRecipe, recipeFitsProcessor, recipeOutputs } from '@/models/building/CraftingRecipe';
import { atmosphericProcess } from './AtmosphericProcessing';
import type { ProductionSite, ProductionUnit } from './Production';

/** Possible products of a source. Storage can supply any compatible stock. */
export function beltSourceOutputs(blueprintId: string): string[] | undefined {
  if (blueprintId === 'storage_depot_01') return undefined;
  const fixed: Record<string, string[]> = {
    excavator_01: ['regolith', 'soil', 'iron_ore', 'silica_ore'],
    polar_harvester_01: ['water_ice', 'frozen_co2'],
    biology_lab_01: ['mycelium_culture', 'dome_spore'],
    soil_reclaimer_01: ['soil'],
    mycelium_bed_01: [], living_dome_01: [], mycelium_dome_01: [],
  };
  if (Object.hasOwn(fixed, blueprintId)) return fixed[blueprintId];
  const atmosphere = atmosphericProcess(blueprintId);
  if (atmosphere) return Object.keys(atmosphere.outputs);
  if (!['replicator_01', 'refinery_01', 'industrial_factory_01'].includes(blueprintId)) return [];
  return [...new Set(CraftingRegistry.getAllRecipes().filter((recipe) =>
    blueprintId === 'refinery_01'
      ? isRefineryRecipe(recipe.id)
      : recipeFitsProcessor(recipe, blueprintId, blueprintId === 'industrial_factory_01')
  ).flatMap((recipe) => Object.keys(recipeOutputs(recipe))))].sort();
}

const ingredientId = (name: string) => {
  const id = name.toLowerCase().replace(/ /g, '_');
  return id === 'photovoltaic_cell' ? 'solar_cell' : id;
};

/** Protect inputs promised to the current and queued batches, even when the
 * same material can be another recipe's output. Historic production and
 * legacy orders remain exportable when they are not reserved as inputs. */
export function beltSourceAvailable(site: ProductionSite | undefined, unit: ProductionUnit | undefined, item: string): number {
  const stock = unit?.stock[item] ?? 0;
  if (!site || site.blueprintId === 'storage_depot_01') return stock;
  const outputs = beltSourceOutputs(site.blueprintId) ?? [];
  const processor = ['replicator_01', 'industrial_factory_01'].includes(site.blueprintId);
  const outputsItem = (recipeId?: string) => {
    const recipe = recipeId && CraftingRegistry.getById(recipeId);
    return !!recipe && Object.hasOwn(recipeOutputs(recipe), item);
  };
  // Processor buffers can contain ingredients that are also outputs of an
  // unrelated recipe. Require current/historic output evidence instead of
  // assuming every craftable item in that buffer was produced here.
  const processorOutput = processor && (
    (unit?.produced?.[item] ?? 0) > 0 ||
    outputsItem(unit?.recipeId) ||
    outputsItem(unit?.repeatRecipe) ||
    (unit?.bays ?? []).some((bay) => outputsItem(bay?.recipeId))
  );
  if (processor ? !processorOutput : !outputs.includes(item)) return 0;
  let reserved = 0;
  const add = (order?: { recipeId?: string; batches: number }) => {
    const recipe = order?.recipeId && CraftingRegistry.getById(order.recipeId);
    if (!recipe || !order?.batches) return;
    for (const [name, amount] of Object.entries(recipe.inputs))
      if (ingredientId(name) === item) reserved += amount * order.batches;
  };
  if (unit?.bays) {
    for (const bay of unit.bays) {
      if (!bay) continue;
      add(bay);
      for (const next of bay.upcoming ?? []) add(next);
    }
  } else {
    add(unit);
    for (const next of unit?.upcoming ?? []) add(next);
    if (unit?.repeatRecipe && (!unit.batches || unit.recipeId !== unit.repeatRecipe))
      add({ recipeId: unit.repeatRecipe, batches: 1 });
  }
  return Math.max(0, stock - reserved);
}
