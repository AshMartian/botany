import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { CraftingRegistry, recipeOutputs } from '@/models/building/CraftingRecipe';
import { productionItem } from './Production';

/** Expand missing construction materials through live recipes, retaining batch leftovers.
 * This is a shopping/crafting guide, not a second economy or a payment path.
 */
export type PlanningMode = 'deposits' | 'field-bootstrap';

export function planCrafting(
  recipeId: string,
  inventory: Record<string, number>,
  buffered: Record<string, number> = {},
  mode: PlanningMode = 'deposits'
) {
  const recipe = CraftingRegistry.getById(recipeId);
  if (!recipe) throw new Error('Recipe unavailable.');
  const plan = planMaterials(recipe.inputs, inventory, buffered, mode);
  plan.steps.push({ recipeId: recipe.id, batches: 1 });
  return plan;
}

export function planConstruction(
  blueprintId: string,
  inventory: Record<string, number>,
  buffered: Record<string, number> = {},
  mode: PlanningMode = 'deposits'
) {
  const catalog = new FabricationCatalog();
  const blueprint = catalog.structure(blueprintId);
  if (!blueprint) throw new Error('Blueprint unavailable.');
  return planMaterials(blueprint.resourceCost, inventory, buffered, mode);
}
export function planMaterials(
  cost: Record<string, number>,
  inventory: Record<string, number>,
  buffered: Record<string, number> = {},
  mode: PlanningMode = 'deposits'
) {
  const available = new Map(
    Object.entries(inventory).map(([name, quantity]) => [name.toLowerCase(), quantity])
  );
  const bank = new Map(
    Object.entries(buffered).map(([name, quantity]) => [name.toLowerCase(), quantity])
  );
  const collect: Record<string, number> = {};
  const gather: Record<string, number> = {};
  const steps: Array<{ recipeId: string; batches: number }> = [];
  const visiting = new Set<string>();
  const require = (name: string, quantity: number) => {
    const key = name.toLowerCase(),
      have = available.get(key) ?? 0;
    const used = Math.min(have, quantity);
    available.set(key, have - used);
    let needed = quantity - used;
    const banked = Math.min(needed, bank.get(key) ?? 0);
    if (banked > 0) {
      bank.set(key, (bank.get(key) ?? 0) - banked);
      collect[name] = (collect[name] ?? 0) + banked;
      needed -= banked;
    }
    if (needed <= 0) return;
    const recipes = CraftingRegistry.getAllRecipes().filter(
      (recipe) => productionItem(recipe.outputItemId).name.toLowerCase() === key
    );
    const funded = (r: (typeof recipes)[number]) =>
      Object.entries(r.inputs).every(([input, amount]) => {
        const id = input.toLowerCase();
        return (
          (available.get(id) ?? 0) + (bank.get(id) ?? 0) >=
          amount * Math.ceil(needed / r.outputQuantity)
        );
      });
    // First tools use finite loose iron. Real ice-derived water is planned only
    // when available; dry soil must not become a bootstrap water source.
    const surfaceAluminium = key === 'aluminium';
    const fieldMaterial =
      surfaceAluminium || (mode === 'field-bootstrap' && (key === 'iron' || key === 'water'));
    const ready = recipes.find(
      (r) => (!fieldMaterial || surfaceAluminium || r.inputs.Regolith === undefined) && funded(r)
    );
    const recipe = fieldMaterial
      ? ready
      : (ready ??
        (mode === 'field-bootstrap' && key === 'silicon'
          ? recipes.find((r) => r.id === 'refine_silicon')
          : undefined) ??
        recipes.find((r) => r.tags.includes('Ore')) ??
        recipes[0]);
    if (!recipe) {
      gather[name] = (gather[name] ?? 0) + needed;
      return;
    }
    if (visiting.has(recipe.id)) throw new Error(`Circular recipe dependency: ${recipe.id}`);
    visiting.add(recipe.id);
    const batches = Math.ceil(needed / recipe.outputQuantity);
    for (const [input, amount] of Object.entries(recipe.inputs)) require(input, amount * batches);
    visiting.delete(recipe.id);
    // Credit co-products once, before expanding the next dependency.
    // A lithium batch can meet the battery's iron cost too.
    for (const [id, quantity] of Object.entries(recipeOutputs(recipe))) {
      const output = productionItem(id).name.toLowerCase();
      available.set(output, (available.get(output) ?? 0) + batches * quantity);
    }
    available.set(key, (available.get(key) ?? 0) - needed);
    const step = steps.find((step) => step.recipeId === recipe.id);
    if (step) step.batches += batches;
    else steps.push({ recipeId: recipe.id, batches });
  };
  for (const [resource, quantity] of Object.entries(cost)) require(resource, quantity);
  // The same ledger that spends leftovers on downstream recipes owns the
  // displayed surplus. Never round up the construction order itself.
  const surplus: Record<string, number> = {};
  for (const { recipeId } of steps) {
    const recipe = CraftingRegistry.getById(recipeId);
    if (!recipe) continue;
    for (const id of Object.keys(recipeOutputs(recipe))) {
      const left = available.get(productionItem(id).name.toLowerCase()) ?? 0;
      if (left > 0) surplus[id] = left;
    }
  }
  return { gather, collect, steps, surplus };
}
