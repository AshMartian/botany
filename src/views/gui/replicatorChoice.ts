import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { recipeInputs, type ProductionUnit } from '@/models/machines/Production';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useColonyStore } from '@/stores/colonyStore';

type Site = { id: string; blueprintId: string };

// Picker preferences are local UI state. Only Save can change the machine's order.
function key(site: Site) {
  return 'replicator:recipe:' + JSON.stringify([useInventoryStore().currentPlayerId, site.id]);
}

export function rememberRecipe(site: Site, live: string | undefined, recipe: string) {
  if (site.blueprintId !== 'replicator_01') return;
  try {
    localStorage.setItem(key(site), JSON.stringify({ live, recipe }));
  } catch {
    // Private browsing can disable storage. The picker still works for this visit.
  }
}

function packCounts() {
  const pack: Record<string, number> = {};
  for (const item of useInventoryStore().items)
    pack[item.id] = (pack[item.id] ?? 0) + item.quantity;
  return pack;
}

export function initialRecipe(site: Site, unit?: ProductionUnit): string {
  if (site.blueprintId !== 'replicator_01') return unit?.recipeId || 'refine_iron_ore';
  const level = useColonyStore().level;
  const recipes = CraftingRegistry.getAllRecipes().filter(
    (r) => !r.poweredOnly && !r.requiresFactory && (r.level ?? 1) <= level
  );
  try {
    const last = JSON.parse(localStorage.getItem(key(site)) ?? 'null');
    // A different order may have arrived from the construction queue since the last visit.
    if (last && last.live === unit?.recipeId && recipes.some((r) => r.id === last.recipe))
      return last.recipe;
  } catch {
    // Ignore unreadable or unavailable local preferences.
  }
  // A retained legacy order stays inspectable even when it is hidden from new choices.
  if (unit?.recipeId && CraftingRegistry.getById(unit.recipeId)) return unit.recipeId;

  const pack = packCounts();
  let partial, buffered;
  for (const recipe of recipes) {
    const inputs = Object.entries(recipeInputs(recipe.id));
    if (inputs.every(([id, q]) => pack[id] >= q)) return recipe.id;
    if (inputs.every(([id, q]) => (pack[id] ?? 0) + (unit?.stock[id] ?? 0) >= q))
      buffered ??= recipe.id;
    if (inputs.some(([id]) => pack[id] > 0)) partial ??= recipe.id;
  }
  return buffered ?? partial ?? 'refine_iron_ore';
}

export function manualFeed(recipe: string, unit?: ProductionUnit) {
  const pack = packCounts();
  const inputs = Object.entries(recipeInputs(recipe));
  if (!inputs.length) return { id: 'regolith', quantity: 0 };
  const [id, needed] =
    inputs.find(([item, q]) => pack[item] > 0 && (unit?.stock[item] ?? 0) < q) ??
    inputs.find(([item]) => pack[item] > 0) ??
    inputs[0];
  if (!pack[id]) {
    const buffered = Object.keys(unit?.stock ?? {}).find((item) => (unit?.stock[item] ?? 0) > 0);
    if (buffered) return { id: buffered, quantity: 1 };
  }
  const missing = Math.max(0, needed - (unit?.stock[id] ?? 0));
  return { id, quantity: Math.min(missing || needed, pack[id] || needed) };
}
