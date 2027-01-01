import { SOL_SECONDS } from '../MarsClimate';
import type { ProductionSite, ProductionState } from './Production';

export const FOOD_LIFE = 3 * SOL_SECONDS;
export type FoodStore = { foodAges?: Record<string, number> };
export interface Pantry extends FoodStore {
  waste?: number;
}
export interface PackFood extends FoodStore {
  overflow?: number;
}

// One sparse histogram per container, independent of stack layout. New produce
// shares the first minute's cohort. Moving or chilling food never rounds its age.
export function foodStage(store?: FoodStore) {
  const oldest = Math.max(-1, ...Object.keys(store?.foodAges ?? {}).map(Number));
  return oldest < 0
    ? ''
    : oldest < SOL_SECONDS
      ? 'Fresh'
      : oldest < SOL_SECONDS * 2
        ? 'Aging'
        : 'Use soon';
}

function add(store: FoodStore, age: number, count: number) {
  if (count <= 1e-9) return;
  const bins = (store.foodAges ??= {});
  bins[age] = (bins[age] ?? 0) + count;
}

export function moveFood(from: FoodStore, to: FoodStore | undefined, quantity: number) {
  const bins = from.foodAges;
  if (bins) {
    // Integer keys enumerate youngest first.
    for (const key of Object.keys(bins).reverse()) {
      const n = Math.min(bins[key], quantity);
      if (to) add(to, Number(key), n);
      quantity -= n;
      bins[key] -= n;
      if (bins[key] < 1e-9) delete bins[key];
      if (quantity <= 1e-9) break;
    }
    if (!Object.keys(bins).length) delete from.foodAges;
  }
  // Pre-migration inventory and food produced since the last tick.
  if (to) add(to, 0, quantity);
}
export function consumeFood(from: FoodStore, quantity: number) {
  moveFood(from, undefined, quantity);
}

export function syncFood(store: FoodStore, quantity: number) {
  const total = Object.values(store.foodAges ?? {}).reduce((sum, n) => sum + n, 0);
  if (total > quantity) consumeFood(store, total - quantity);
  if (quantity > total) {
    const youngest = Number(Object.keys(store.foodAges ?? {})[0]);
    add(store, youngest < SOL_SECONDS / 24 ? youngest : 0, quantity - total);
  }
}

export function ageFood(store: FoodStore, quantity: number, frozen = false) {
  syncFood(store, quantity);
  if (frozen || !store.foodAges) return 0;
  let expired = 0;
  const previous = store.foodAges;
  delete store.foodAges;
  for (const [key, count] of Object.entries(previous)) {
    const age = Number(key) + 1;
    if (age >= FOOD_LIFE) expired += count;
    else add(store, age, count);
  }
  return expired;
}

export function validAges(store: FoodStore, fractional = false) {
  const bins = store.foodAges;
  return (
    bins === undefined ||
    (!!bins &&
      typeof bins === 'object' &&
      !Array.isArray(bins) &&
      Object.entries(bins).every(
        ([key, n]) =>
          String(Number(key)) === key &&
          Number.isInteger(Number(key)) &&
          +key >= 0 &&
          +key < FOOD_LIFE &&
          Number.isFinite(n) &&
          n > 0 &&
          (fractional || Number.isSafeInteger(n))
      ))
  );
}

export function ageStores(
  state: ProductionState,
  sites: readonly ProductionSite[],
  power: (site: ProductionSite) => number
) {
  for (const site of sites) {
    const unit = state.units[site.id];
    // Food trucks load a single cohort, so the cargo stays one item type.
    const cargo = unit?.cargo;
    if (cargo?.itemId === 'food' && ageFood(cargo, cargo.quantity)) cargo.itemId = 'spoiled_food';
    if (!unit || (!unit.stock.food && !unit.foodAges)) continue;
    const frozen = site.blueprintId === 'freezer_01' && power(site) >= 1;
    const expired = ageFood(unit, unit.stock.food ?? 0, frozen);
    if (expired) {
      unit.stock.food -= expired;
      unit.stock.spoiled_food = (unit.stock.spoiled_food ?? 0) + expired;
    }
  }
  for (const parcel of state.conveyorParcels ?? []) {
    if (parcel.item === 'food' && ageFood(parcel, 1)) parcel.item = 'spoiled_food';
  }
}
