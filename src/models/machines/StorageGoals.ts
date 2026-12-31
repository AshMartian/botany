import { CraftingRegistry } from '../building/CraftingRecipe';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import { ROVER_DRIVE } from './GroundNavigation';
import type { ProductionGoal } from './GoalRoutes';
import type { ProductionSite, ProductionState } from './Production';

const DEPOT = 'storage_depot_01';
export const STOCK_CAPACITY = bufferCapacity(DEPOT);
export const STOCK_RANGE = ROVER_DRIVE.range;
export interface StockTarget {
  id: string;
  target: number;
}

export function depotDistance(bench: ProductionSite, depot: ProductionSite) {
  const [a, b] =
    bench.globalPosition && depot.globalPosition
      ? [bench.globalPosition, depot.globalPosition]
      : [bench.position, depot.position];
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function storageTargets(state: ProductionState, id: string) {
  return Object.entries(state.units).flatMap(([owner, u]) => {
    const goal = u.goal;
    if (goal?.storage?.id !== id) return [];
    const recipe = CraftingRegistry.getById(goal.recipeId);
    if (!recipe) return [];
    return [{ owner, item: recipe.outputItemId, target: goal.storage.target, status: goal.status }];
  });
}

export function checkTarget(
  state: ProductionState,
  bench: ProductionSite,
  depot: ProductionSite,
  item: string,
  target: number
) {
  if (
    state.recovery?.['building:' + depot.id]?.phase === 'reserved' ||
    state.recovery?.['building:' + bench.id]?.phase === 'reserved'
  )
    throw Error('Cancel dismantling first.');
  if (depot.blueprintId !== DEPOT || depotDistance(bench, depot) > STOCK_RANGE)
    throw Error('Choose storage within ' + STOCK_RANGE + ' m of the Replicator.');
  const others = storageTargets(state, depot.id).filter((row) => row.owner !== bench.id);
  if (others.some((row) => row.item === item))
    throw Error('Another Replicator already stocks this item here.');
  const limit = STOCK_CAPACITY - others.reduce((n, row) => n + row.target, 0);
  if (limit < 1) throw Error('Other targets use all storage capacity.');
  if (!Number.isSafeInteger(target) || target < 1 || target > limit)
    throw Error('Set a target of 1–' + limit + ' items for this storage.');
}

// Freight quotes use the physical gap. The planner separately accounts for
// cargo already picked up, so a truck never triggers a second batch en route.
export function storageBalance(state: ProductionState, storage: StockTarget, item: string) {
  const shelf = state.units[storage.id];
  const stored = shelf?.stock[item] ?? 0;
  const deficit = Math.max(0, storage.target - stored);
  let incoming = 0,
    reserved = 0;
  for (const u of Object.values(state.units)) {
    if (!u.cargo || u.destinationId !== storage.id) continue;
    reserved += u.cargo.quantity;
    if (u.cargo.itemId === item) incoming += u.cargo.quantity;
  }
  for (const parcel of state.conveyorParcels ?? []) {
    if (parcel.to !== storage.id) continue;
    reserved++;
    if (parcel.item === item) incoming++;
  }
  const free = Math.max(0, STOCK_CAPACITY - usedCapacity(shelf) - reserved);
  return {
    stored,
    deficit,
    incoming,
    free,
    needed: Math.min(free, Math.max(0, deficit - incoming)),
  };
}

export function refreshStorageGoal(state: ProductionState, owner: string, g: ProductionGoal) {
  if (!g.storage) return;
  const recipe = CraftingRegistry.getById(g.recipeId);
  if (!recipe) return;
  const item = recipe.outputItemId;
  const balance = storageBalance(state, g.storage, item);
  g.remaining = balance.needed ? 1 : 0;
  g.routes.push({ from: owner, to: g.storage.id, item, amount: balance.deficit });
  return { item, ...balance };
}
