import { goalRoutes, type GoalRoute } from './GoalRoutes';
import { recipeInputs, type ProductionState, type ProductionUnit } from './Production';

// A closed connection still belongs to the player. Dispatch must not silently
// bypass a paused belt, a zero-share branch or a configured stock reserve.
export function goalBelt(
  state: ProductionState,
  from: string,
  to: string,
  item: string,
  includeClosed = false
) {
  return !!state.lines?.some(
    (line) =>
      line.kind === 'belt' &&
      line.from === from &&
      line.to === to &&
      (line.auto || line.item === item) &&
      (includeClosed || (!line.paused && line.split?.weight !== 0))
  );
}

// Subassemblies share the bench buffer. Keep the ingredients for the final
// batch there while the active recipe makes another part.
export function goalInputs(unit: ProductionUnit | undefined, item: string) {
  return unit?.goal?.remaining ? (recipeInputs(unit.goal.recipeId)[item] ?? 0) : 0;
}

// Stock promised to a goal cannot be exported on unrelated routes.
export function goalReserve(routes: GoalRoute[], from: string, item: string) {
  return routes.reduce(
    (count, route) => count + (route.from === from && route.item === item ? route.amount : 0),
    0
  );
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
