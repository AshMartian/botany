import {
  CraftingRegistry,
  isRefineryRecipe,
  recipeOutputs,
} from '@/models/building/CraftingRecipe';
import { ingredientId, type SupplyOrder } from './FactoryBays';
import { bufferCapacity, stockSize } from './FactoryFlow';

/** One cycle, using the same buffer for inputs, outputs and byproducts. */
export function replicatorBatch(recipeId: string, level: number) {
  const recipe = CraftingRegistry.getById(recipeId);
  const inputs = Object.entries(recipe?.inputs ?? {}).map(
    ([name, n]) => [ingredientId(name), n] as const
  );
  const outputs = recipe && !recipe.retired ? Object.entries(recipeOutputs(recipe)) : [];
  const delta =
    outputs.reduce((sum, [, n]) => sum + n, 0) - inputs.reduce((sum, [, n]) => sum + n, 0);
  const unavailable =
    !recipe || recipe.retired
      ? 'Recipe unavailable'
      : (recipe.poweredOnly || recipe.requiresFactory) && !isRefineryRecipe(recipeId)
        ? 'Requires a powered industrial factory bay'
        : recipe.level && recipe.level > level
          ? 'Requires colony level ' + recipe.level
          : '';
  return { recipe, inputs, outputs, delta, unavailable };
}

export function batchReady(
  batch: ReturnType<typeof replicatorBatch>,
  stock: Record<string, number>,
  used = stockSize(stock)
) {
  return (
    !batch.unavailable &&
    used + batch.delta <= bufferCapacity('replicator_01') &&
    batch.inputs.every(([id, amount]) => (stock[id] ?? 0) >= amount)
  );
}

/** Preserve an active cycle. Reconsider priorities after each individual batch. */
export function nextOrderIndex(
  jobs: SupplyOrder[],
  current: number,
  skipBlocked: boolean,
  ready: (index: number) => boolean
) {
  if (jobs[current]?.progress && !jobs[current].paused) return current;
  const first = jobs.findIndex((j) => !j.paused && j.batches);
  if (!skipBlocked || first < 0) return first;
  const next = jobs.findIndex((j, i) => !j.paused && j.batches && ready(i));
  return next < 0 ? first : next;
}
