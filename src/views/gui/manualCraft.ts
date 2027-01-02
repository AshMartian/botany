import { computed, type ComputedRef } from 'vue';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import { planInventoryAddition, useInventoryStore } from '@/stores/inventoryStore';
import { createCraftedItem, type ICraftingRecipe } from '@/models/building/CraftingRecipe';
import { getItemDisplayName } from '@/models/inventory/ItemIconRegistry';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMaterialStore } from '@/stores/materialStore';

// Input funding grows monotonically with batch size. Output space does not. A
// larger craft may free an entire input slot that a smaller one keeps.
function packLimit(recipe: ICraftingRecipe, limit: number, stationId?: string) {
  const materials = useMaterialStore();
  const inventory = useInventoryStore();
  const stage = (n: number) =>
    materials.craftPayment(FabricationCatalog.bill(recipe, n), stationId);
  let staged = stage(limit);
  if (!staged) {
    let low = 0,
      high = limit;
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      const items = stage(mid);
      if (items) {
        low = mid;
        staged = items;
      } else high = mid;
    }
    limit = low;
  }
  while (limit && staged) {
    const paid = staged;
    const output = createCraftedItem(recipe.outputItemId, recipe.outputQuantity * limit);
    const { added } = planInventoryAddition(paid, output, inventory.maxInventorySize);
    if (added === output.quantity) return limit;
    // A smaller craft can only leave more unconsumed inputs. Skip directly
    // to what fits now and verify again if it frees fewer slots.
    limit = Math.floor(added / recipe.outputQuantity);
    if (limit) staged = stage(limit);
  }
  return 0;
}

// Quote only immediate player crafts. A timed order must retain every requested batch.
export function manualCraft(recipe: ICraftingRecipe, requested: number, stationId?: string) {
  const buildings = useBuildingStore();
  let check = buildings.canCraftRecipe(recipe.id, requested, stationId);
  let amount = requested;
  if (requested > 1 && check.reason === 'Insufficient resources.') {
    const materials = useMaterialStore();
    for (const [name, perBatch] of Object.entries(recipe.inputs)) {
      if (perBatch > 0)
        amount = Math.min(amount, Math.floor(materials.count(name, stationId) / perBatch));
      if (!amount) break;
    }
    if (amount && amount < requested)
      check = buildings.canCraftRecipe(recipe.id, amount, stationId);
  }
  if (amount > 1 && check.reason === 'Inventory is full.') {
    amount = packLimit(recipe, amount - 1, stationId);
    if (amount) check = buildings.canCraftRecipe(recipe.id, amount, stationId);
  }
  if (!check.ok) return { ...check, amount: 0, title: check.reason };
  const output = amount * recipe.outputQuantity;
  const quantity = amount < requested ? amount + ' of ' + requested : String(amount);
  const title =
    quantity +
    (requested === 1 ? ' batch' : ' batches') +
    ' → ' +
    output +
    ' ' +
    getItemDisplayName(recipe.outputItemId);
  return { ...check, amount, title };
}

// A card uses the same reactive quote for its button, hover details and click.
export function useCraftOffers(
  request: () => number,
  station: () => string | undefined = () => undefined
) {
  const quotes = new WeakMap<ICraftingRecipe, ComputedRef<ReturnType<typeof manualCraft>>>();
  return (recipe: ICraftingRecipe) => {
    let offer = quotes.get(recipe);
    if (!offer) {
      offer = computed(() => manualCraft(recipe, request(), station()));
      quotes.set(recipe, offer);
    }
    return offer.value;
  };
}
