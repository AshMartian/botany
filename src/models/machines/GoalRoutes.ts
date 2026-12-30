import type { ProductionState } from './Production';

export interface GoalRoute {
  from: string;
  to: string;
  item: string;
  /** Demand still outstanding at the receiving dock, including freight in transit. */
  amount: number;
}
export interface ProductionGoal {
  recipeId: string;
  /** A standing goal rechecks its destination every tick, including while idle. */
  storage?: import('./StorageGoals').StockTarget;
  batches: number;
  remaining: number;
  routes: GoalRoute[];
  status?: string;
  blocked?: boolean;
  miner?: string;
  refinery?: string;
  hauling?: string;
}

export function goalRoutes(state: ProductionState): GoalRoute[] {
  return Object.values(state.units).flatMap((unit) => unit.goal?.routes ?? []);
}
