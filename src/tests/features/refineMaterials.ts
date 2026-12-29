import { expect } from 'vitest';
import { useProductionStore } from '@/stores/productionStore';
import { PRODUCTION_CYCLE_SECONDS } from '@/models/machines/ProcessorQueue';
import { metals } from '@/models/machines/Refinery';
import { recipeInputs } from '@/models/machines/Production';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';

// Run funded auto batches and collect them through the same transactions as the inspector.
export async function refineMaterials(id: string, recipe: string, count: number) {
  const store = useProductionStore();
  const goal = metals.find((metal) => metal === CraftingRegistry.getById(recipe)?.outputItemId);
  if (!goal) throw Error('Expected a refining step');
  expect(await store.load()).toBe(true);
  expect(await store.configureRefinery(id, { goal }), store.message).toBe(true);
  for (const [input, amount] of Object.entries(recipeInputs(recipe)))
    expect(await store.transfer(id, input, amount * count, 'deposit'), store.message).toBe(true);
  for (let i = 0; i < count * PRODUCTION_CYCLE_SECONDS; i++) await store.tick();
  expect(store.data.units[id].stock[goal], store.data.units[id].status).toBe(count);
  expect(await store.transfer(id, goal, count, 'withdraw'), store.message).toBe(true);
}
