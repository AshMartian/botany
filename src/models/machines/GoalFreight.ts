import { automationCapability } from './MachineAutomation';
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
  return !!state.lines?.some(
    (line) =>
      line.kind === 'belt' &&
      line.from === from &&
      line.to === to &&
      ((line.auto && compatible) || (!line.auto && line.item === item)) &&
      (includeClosed || (!line.paused && line.split?.weight !== 0))
  );
}

// Subassemblies share the bench buffer. Keep the ingredients for the final
// batch there while the active recipe makes another part.
export function goalInputs(unit: ProductionUnit | undefined, item: string) {
  return unit?.goal?.remaining ? (recipeInputs(unit.goal.recipeId)[item] ?? 0) : 0;
}

// Stock promised to a goal cannot be exported on unrelated routes.
export function goalRouteKey(from: string, to: string, item: string) {
  return JSON.stringify([from, to, item]);
}
export function goalReserve(routes: GoalRoute[], from: string, item: string, state?: ProductionState, pending?: ReadonlyMap<string, number>) {
  const remaining = routes.map((route) => ({ ...route }));
  // Cargo already left its source. Match it to the receiving goal exactly
  // once, preferring its original source before a later reassignment.
  if (state) for (const unit of Object.values(state.units)) {
    if (!unit.cargo || !unit.destinationId) continue;
    let loaded = unit.cargo.quantity;
    for (const exact of [true, false]) for (const route of remaining) {
      if (!loaded || route.to !== unit.destinationId || route.item !== unit.cargo.itemId ||
          (route.from === unit.sourceId) !== exact) continue;
      const count = Math.min(loaded, route.amount);
      route.amount -= count;
      loaded -= count;
    }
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
