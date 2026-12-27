import type { FactoryAllocation } from './FactoryEnergy';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { BELT_SECONDS, ingredientId, inletLimit, type FactoryBelt } from './FactoryBays';
import type { ProductionUnit } from './Production';

/** Material inside the building but outside the shared stock. */
export function internalStock(unit: ProductionUnit) {
  let total = 0;
  for (const belt of unit.belts ?? []) total += belt.cargo?.quantity ?? 0;
  for (const bay of unit.bays ?? [])
    if (bay?.received) for (const q of Object.values(bay.received)) total += q;
  return total;
}

export function stockSize(stock: Record<string, number>): number {
  return Object.values(stock).reduce((n, q) => n + q, 0);
}
/** Includes belt cargo and inlet stock, so disconnecting never needs free room. */
export function usedCapacity(unit?: ProductionUnit): number {
  return unit ? stockSize(unit.stock) + internalStock(unit) : 0;
}
export function bufferCapacity(blueprintId: string): number {
  if (blueprintId === 'industrial_factory_01') return 192;
  if (blueprintId === 'rover_pad_01') return 16;
  return blueprintId === 'storage_depot_01'
    ? 240
    : blueprintId === 'replicator_01'
      ? 64
      : blueprintId === 'hauler_01'
        ? 0
        : 32;
}

/** Only finished goods released to shared stock are available for export. */
export function storeOutput(unit: ProductionUnit, item: string, quantity: number) {
  unit.stock[item] = (unit.stock[item] ?? 0) + quantity;
  const produced = (unit.produced ??= {});
  produced[item] = (produced[item] ?? 0) + quantity;
}

// A direct machine output enters its belt on completion, never the shared
// stock. Buffer-fed lines collect just the deficit for the next active batch.
export function loadInlets(
  unit: ProductionUnit,
  colonyLevel: number,
  id: string,
  energy?: FactoryAllocation
) {
  for (const belt of unit.belts ?? []) {
    if (belt.off || (energy && !energy.belt(id, belt))) continue;
    if (belt.from !== -1 || belt.cargo || !unit.stock[belt.item]) continue;
    const bay = unit.bays?.[belt.to];
    if (bay?.off || !bay?.batches || !bay.recipeId) continue;
    const recipe = CraftingRegistry.getById(bay.recipeId);
    if (!recipe || (recipe.level ?? 1) > colonyLevel) continue;
    const input = Object.entries(recipe.inputs).find(([name]) => ingredientId(name) === belt.item);
    if (!input) continue;
    const quantity = Math.min(unit.stock[belt.item], input[1] - (bay.received?.[belt.item] ?? 0));
    if (quantity <= 0) continue;
    unit.stock[belt.item] -= quantity;
    belt.cargo = { quantity, progress: 0 };
  }
}

export function advanceFactoryBelts(
  unit: ProductionUnit,
  efficiency: number,
  id: string,
  energy?: FactoryAllocation
) {
  for (const belt of unit.belts ?? []) {
    const cargo = belt.cargo;
    if (!cargo || belt.off || (energy && !energy.belt(id, belt))) continue;
    cargo.progress += efficiency / BELT_SECONDS;
    if (cargo.progress + 1e-9 < 1) continue;
    const destination = unit.bays?.[belt.to];
    if (belt.to !== -1 && !destination) throw Error('Missing factory belt destination.');
    const stock = destination ? (destination.received ??= {}) : unit.stock;
    const current = stock[belt.item] ?? 0;
    const delivered = destination
      ? Math.max(0, Math.min(cargo.quantity, inletLimit(destination, belt.item) - current))
      : cargo.quantity;
    if (delivered && destination) stock[belt.item] = current + delivered;
    else if (delivered) storeOutput(unit, belt.item, delivered);
    cargo.quantity -= delivered;
    if (!cargo.quantity) delete belt.cargo;
    else cargo.progress = 1;
  }
}

/** Each item has only one dedicated inlet per machine. Disconnecting it
 * releases both the arriving load and the entire unspent inlet to stock. */
export function releaseBelt(unit: ProductionUnit, belt: FactoryBelt) {
  const target = unit.bays?.[belt.to];
  const quantity = (belt.cargo?.quantity ?? 0) + (target?.received?.[belt.item] ?? 0);
  if (quantity) unit.stock[belt.item] = (unit.stock[belt.item] ?? 0) + quantity;
  if (target?.received) delete target.received[belt.item];
  delete belt.cargo;
}
