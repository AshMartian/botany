import { bufferCapacity, usedCapacity } from './FactoryFlow';
import { conveyorPaths } from './ConveyorNetwork';
import { automationCapability } from './MachineAutomation';
import { CraftingRegistry } from '../building/CraftingRecipe';
import type { SiteLine } from '../building/SitePlan';
import { storageBalance } from './StorageGoals';
import { goalRoutes, type GoalRoute } from './GoalRoutes';
import { recipeInputs, type ProductionState, type ProductionUnit, type ProductionSite } from './Production';

// A closed connection still belongs to the player. Dispatch must not silently
// bypass a paused belt, a zero-share branch or a configured stock reserve.
export function goalBelt(
  state: ProductionState,
  from: string,
  to: string,
  item: string,
  includeClosed = false,
  sites?: readonly ProductionSite[]
) {
  const source = sites?.find((site) => site.id === from);
  const destination = sites?.find((site) => site.id === to);
  const output = source && automationCapability(source.blueprintId).outputs();
  const compatible = !sites || (!!source && !!destination &&
    (output === undefined || output.includes(item)) &&
    automationCapability(destination.blueprintId).accepts(item));
  return conveyorPaths(state, from, item, includeClosed).some(
    (path) => path[path.length - 1].to === to && (compatible || path.every((l) => !l.auto))
  );
}

// Only the final product at the bench is dedicated to its selected depot.
// Once delivered, that stock is available to other orders as usual.
export function storageGoal(unit: ProductionUnit | undefined, item: string) {
  const g = unit?.goal;
  return g?.storage && CraftingRegistry.getById(g.recipeId)?.outputItemId === item
    ? g.storage
    : undefined;
}

// Use the same belt directions for physical transport and Terr-D's cycle
// check. A mixed outlet sends only finished goods. Its reverse can collect
// requested ingredients without draining the depot back into the idle bench.
export function goalBeltAllows(state: ProductionState, line: SiteLine, item: string) {
  const { from, to, auto } = line;
  const source = state.units[from];
  const storage = storageGoal(source, item);
  if (storage) return storage.id === to;
  if (auto && source?.goal?.storage?.id === to) return false;
  const receiver = state.units[to];
  if (!receiver?.goal?.storage || (receiver.batches && !receiver.supplyFor)) return true;
  if (receiver.goal.routes.some((r) => r.from === from && r.to === to && r.item === item))
    return true;
  // An explicit inlet from a factory outside the goal planner can still
  // supply a current ingredient. Leave room for the next batch's outputs.
  if (!receiver.supplyFor || !receiver.recipeId) return false;
  const missing = (recipeInputs(receiver.recipeId)[item] ?? 0) - (receiver.stock[item] ?? 0);
  return missing > 0 && missing > goalIncoming(state, to, item);
}

export function goalIncoming(state: ProductionState, to: string, item?: string) {
  return Object.values(state.units).reduce(
    (count, u) =>
      count + (u.destinationId === to && u.cargo && (!item || u.cargo.itemId === item) ? u.cargo.quantity : 0),
    state.conveyorParcels?.filter((p) => p.to === to && (!item || p.item === item)).length ?? 0
  );
}

/** Space for a new physical commitment. FreightDispatch maintains its own
 * projected ledger. Already-loaded deliveries use physical room at unload,
 * so they never debit themselves or deadlock on an older overbooked save. */
export function unreservedSpace(state: ProductionState, site: ProductionSite) {
  return bufferCapacity(site.blueprintId) - usedCapacity(state.units[site.id]) - goalIncoming(state, site.id);
}

export function manualGoalRoute(state: ProductionState, from: string, to: string, item: string) {
  return Object.values(state.units).some(
    (u) => !u.autopilot && u.sourceId === from && u.destinationId === to && u.itemId === item
  );
}

// Manual routes do not go through the dispatcher. A truck on this exact
// replenishment run still takes only the missing units when it docks.
export function manualGoalLimit(state: ProductionState, truck: ProductionUnit) {
  const { sourceId, destinationId, itemId } = truck;
  if (!sourceId || !destinationId || !itemId) return;
  const storage = storageGoal(state.units[sourceId], itemId);
  if (storage?.id !== destinationId) return;
  return storageBalance(state, storage, itemId).needed;
}

// Subassemblies share the bench buffer. Keep the ingredients for the final
// batch there while the active recipe makes another part.
export function goalInputs(unit: ProductionUnit | undefined, item: string) {
  return (unit?.goal?.remaining || unit?.goal?.storage) ? (recipeInputs(unit.goal.recipeId)[item] ?? 0) : 0;
}

// Stock promised to a goal cannot be exported on unrelated routes.
export function goalRouteKey(from: string, to: string, item: string) {
  return JSON.stringify([from, to, item]);
}
export function goalReserve(routes: GoalRoute[], from: string, item: string, state?: ProductionState, pending?: ReadonlyMap<string, number>) {
  const remaining = routes.map((route) => ({ ...route }));
  // Cargo already left its source. Match it to the receiving goal exactly
  // once, preferring its original source before a later reassignment.
  function subtract(from: string | undefined, to: string, cargo: string, loaded: number) {
    for (const exact of [true, false])
      for (const route of remaining) {
        if (!loaded || route.to !== to || route.item !== cargo || (route.from === from) !== exact)
          continue;
        const count = Math.min(loaded, route.amount);
        route.amount -= count;
        loaded -= count;
      }
  }
  if (state) {
    for (const unit of Object.values(state.units)) {
      if (unit.cargo && unit.destinationId)
        subtract(unit.sourceId, unit.destinationId, unit.cargo.itemId, unit.cargo.quantity);
    }
    for (const parcel of state.conveyorParcels ?? [])
      subtract(parcel.from, parcel.to, parcel.item, 1);
  }
  if (pending) for (const [key, quantity] of pending) {
    let count = quantity;
    for (const route of remaining) {
      if (!count || goalRouteKey(route.from, route.to, route.item) !== key) continue;
      const matched = Math.min(count, route.amount);
      route.amount -= matched;
      count -= matched;
    }
  }
  return remaining.reduce((sum, route) => sum + (route.from === from && route.item === item ? route.amount : 0), 0);
}

// Quotes include undelivered freight. Update them at the receiving dock so a
// second belt or a second rover in this same tick sees the new deficit.
export function settleGoalDelivery(
  state: ProductionState,
  from: string,
  to: string,
  item: string,
  amount: number,
  routes = goalRoutes(state)
) {
  if (!routes.length) return;
  // A manual delivery or a truck loaded before the source changed also
  // satisfies this receiver. Apply the units only once, source match first.
  for (const exact of [true, false]) {
    for (const route of routes) {
      if ((route.from === from) !== exact || route.to !== to || route.item !== item) continue;
      const delivered = Math.min(amount, route.amount);
      route.amount -= delivered;
      amount -= delivered;
      if (!amount) return;
    }
  }
}
