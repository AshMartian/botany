import type { ICraftingRecipe } from '../building/CraftingRecipe';
import { recipeFitsProcessor } from '../building/CraftingRecipe';
import { type FactoryBay, recipeFitsBay, recipeFitsBelts } from './FactoryBays';
import {
  bufferCapacity,
  recipeInputs,
  usedCapacity,
  type ProductionSite,
  type ProductionUnit,
} from './Production';

/** A recipe can target an idle processor or a compatible, fitted factory bay.
 * Timed orders on a belt get their input from that inlet, never from a hand load. */
export function recipeSlots(
  recipe: ICraftingRecipe,
  site: ProductionSite,
  unit?: ProductionUnit
): Array<{ index: number; order: ProductionUnit | FactoryBay | undefined }> {
  if (site.blueprintId !== 'replicator_01' && site.blueprintId !== 'industrial_factory_01')
    return [];
  if (site.factoryLayout !== 1 && !unit?.bays)
    return recipeFitsProcessor(recipe, site.blueprintId) ? [{ index: -1, order: unit }] : [];
  return (unit?.bays ?? []).flatMap((bay, index) =>
    bay && recipeFitsBay(recipe, bay.kind) && recipeFitsBelts(recipe, index, unit?.belts ?? [])
      ? [{ index, order: bay }]
      : []
  );
}
export function missingLoad(
  unit: ProductionUnit,
  recipeId: string,
  index: number,
  batches: number
) {
  const bill: Record<string, number> = {};
  const linked: string[] = [];
  for (const [id, amount] of Object.entries(recipeInputs(recipeId, batches))) {
    if (index >= 0 && unit.belts?.some((b) => b.to === index && b.item === id)) {
      linked.push(id);
      continue;
    }
    const n = amount - (unit.stock[id] ?? 0);
    if (n > 0) bill[id] = n;
  }
  return { bill, linked };
}
/** A transaction revalidates every item before debiting the pack or a local store. */
export function loadOrder(
  site: ProductionSite,
  unit: ProductionUnit,
  recipe: ICraftingRecipe,
  index: number,
  batches: number,
  pay: (bill: Record<string, number>) => void
) {
  const order = recipeSlots(recipe, site, unit).find((s) => s.index === index)?.order;
  if (
    !order ||
    order.recipeId !== recipe.id ||
    !order.batches ||
    !Number.isSafeInteger(batches) ||
    batches < 1
  )
    throw Error('Order changed. Check the active machine.');
  const { bill } = missingLoad(unit, recipe.id, index, Math.min(order.batches, batches));
  const total = Object.values(bill).reduce((n, q) => n + q, 0);
  if (!total) throw Error('The buffer is already supplied.');
  if (usedCapacity(unit) + total > bufferCapacity(site.blueprintId))
    throw Error('Make room in the machine buffer.');
  pay(bill);
  for (const [id, q] of Object.entries(bill)) unit.stock[id] = (unit.stock[id] ?? 0) + q;
  return 'Loaded ' + total + ' items into the machine buffer.';
}
