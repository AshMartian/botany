import { METHANE_GENERATOR } from '@/models/machines/MethaneGenerator';
import { acceptsLoad, allocateLoads, beltKey } from './FactoryJunctions';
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
  if (blueprintId === METHANE_GENERATOR.host) return METHANE_GENERATOR.reserveCycles * 3;
  if (blueprintId === 'industrial_factory_01') return 192;
  if (blueprintId === 'freezer_01') return 48;
  if (blueprintId === 'hydroponics_01') return 17;
  if (['restaurant_01', 'grocery_01'].includes(blueprintId)) return 8;
  if (blueprintId === 'rover_pad_01') return 16;
  return blueprintId === 'storage_depot_01'
    ? 240
    : blueprintId === 'replicator_01' || blueprintId === 'refinery_01'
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
  const requests = new Map<string, FactoryBelt[]>();
  const demand = new Map<FactoryBelt, number>();
  for (const belt of unit.belts ?? []) {
    if (belt.off || !acceptsLoad(belt) || (energy && !energy.belt(id, belt))) continue;
    if (belt.from !== -1 || belt.cargo || !unit.stock[belt.item]) continue;
    const bay = unit.bays?.[belt.to];
    if (bay?.off || !bay?.batches || !bay.recipeId) continue;
    const recipe = CraftingRegistry.getById(bay.recipeId);
    if (!recipe || recipe.retired || (recipe.level ?? 1) > colonyLevel) continue;
    const input = Object.entries(recipe.inputs).find(([name]) => ingredientId(name) === belt.item);
    if (!input) continue;
    const quantity = input[1] - (bay.received?.[belt.item] ?? 0);
    if (quantity <= 0) continue;
    demand.set(belt, quantity);
    const group = requests.get(belt.item) ?? [];
    group.push(belt);
    requests.set(belt.item, group);
  }
  for (const [item, group] of requests) {
    for (const [belt, quantity] of allocateLoads(
      group,
      'split',
      unit.stock[item],
      (b) => demand.get(b) ?? 0
    )) {
      unit.stock[item] -= quantity;
      belt.cargo = { quantity, progress: 0 };
    }
  }
}

// Keep the single-line staging slot even during a power cut. At a fork
// prefer powered, hungry receivers over machines that already have a batch.
export function outputPaths(unit: ProductionUnit, index: number, item?: string) {
  const all =
    unit.belts?.filter((b) => b.from === index && (item === undefined || b.item === item)) ?? [];
  if (!all.length) return;
  const empty = all.filter((b) => !b.cargo && acceptsLoad(b));
  if (all.length === 1) return empty;
  const powered = empty.filter(
    (b) => !b.off && (!unit.meter || unit.meter.runningBelts.includes(beltKey(b)))
  );
  const hungry = powered.filter((b) => {
    const bay = unit.bays?.[b.to];
    return (
      !bay ||
      (!bay.off &&
        (bay.status === 'Processing' || (bay.received?.[b.item] ?? 0) < inletLimit(bay, b.item)))
    );
  });
  return hungry.length ? hungry : powered;
}

export function advanceFactoryBelts(
  unit: ProductionUnit,
  efficiency: number,
  id: string,
  energy?: FactoryAllocation
) {
  const arrivals = new Map<string, FactoryBelt[]>();
  for (const belt of unit.belts ?? []) {
    const cargo = belt.cargo;
    if (!cargo || belt.off || (energy && !energy.belt(id, belt))) continue;
    cargo.progress += efficiency / BELT_SECONDS;
    if (cargo.progress + 1e-9 < 1) continue;
    cargo.progress = 1;
    const key = belt.to + ':' + belt.item;
    const group = arrivals.get(key) ?? [];
    group.push(belt);
    arrivals.set(key, group);
  }
  for (const group of arrivals.values()) {
    const { to, item } = group[0];
    const destination = unit.bays?.[to];
    if (to !== -1 && !destination) throw Error('Missing factory belt destination.');
    const stock = destination ? (destination.received ??= {}) : unit.stock;
    const space = destination ? inletLimit(destination, item) - (stock[item] ?? 0) : Infinity;
    // A closed merge waits at the receiver until reopened or disconnected.
    for (const [belt, n] of allocateLoads(group, 'merge', space, (b) => b.cargo?.quantity ?? 0)) {
      const cargo = belt.cargo;
      if (!cargo) continue;
      if (destination) stock[item] = (stock[item] ?? 0) + n;
      else storeOutput(unit, item, n);
      belt.delivered = (belt.delivered ?? 0) + n;
      cargo.quantity -= n;
      if (!cargo.quantity) delete belt.cargo;
    }
  }
}

/** Inlet stock belongs to the receiver until its last matching feed goes away. */
export function releaseBelt(unit: ProductionUnit, belt: FactoryBelt) {
  const shared = unit.belts?.some((b) => b !== belt && b.to === belt.to && b.item === belt.item);
  const target = shared ? undefined : unit.bays?.[belt.to];
  const quantity = (belt.cargo?.quantity ?? 0) + (target?.received?.[belt.item] ?? 0);
  if (quantity) unit.stock[belt.item] = (unit.stock[belt.item] ?? 0) + quantity;
  if (target?.received) delete target.received[belt.item];
  delete belt.cargo;
}
