import { FabricationCatalog } from '@/models/building/FabricationCatalog';

/** Quest and automation callers use the same bills and batch math as the marketplace. */
export function planConstruction(
  blueprintId: string,
  inventory: Record<string, number>,
  buffered: Record<string, number> = {}
) {
  const catalog = new FabricationCatalog();
  const blueprint = catalog.structure(blueprintId);
  if (!blueprint) throw new Error('Blueprint unavailable.');
  return catalog.plan(blueprint.resourceCost, inventory, buffered);
}
export function planMaterials(
  cost: Record<string, number>,
  inventory: Record<string, number>,
  buffered: Record<string, number> = {}
) {
  return new FabricationCatalog().plan(cost, inventory, buffered);
}
