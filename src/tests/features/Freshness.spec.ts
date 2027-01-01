import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import {
  ageStores,
  FOOD_LIFE,
  foodStage,
  moveFood,
  type FoodStore,
} from '@/models/machines/Freshness';
import { SOL_SECONDS } from '@/models/MarsClimate';
import {
  newProduction,
  productionItem,
  restoreProduction,
  unitFor,
  advanceProduction,
} from '@/models/machines/Production';
import { agePack, ageReserve, transferFood } from '@/stores/foodStock';
import { planInventoryAddition } from '@/models/inventory/InventoryAddition';
import type { ProductionDraft } from '@/stores/inventoryStore';

const site = (blueprintId: string) => ({
  id: 'site',
  blueprintId,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'qa',
});
const chest = site('freezer_01');
const garden = site('hydroponics_01');
const reload = (data: unknown) => restoreProduction(JSON.parse(JSON.stringify(data)));

it('ages mixed food through three edible stages and converts only the old portion', () => {
  const state = newProduction();
  const bin = unitFor(state, 'site');
  bin.stock.food = 2;
  for (let i = 1; i < FOOD_LIFE; i++) {
    if (i === SOL_SECONDS + 1) bin.stock.food++;
    ageStores(state, [garden], () => 0);
    if (i === 1) expect(foodStage(bin)).toBe('Fresh');
    if (i === SOL_SECONDS) expect(foodStage(bin)).toBe('Aging');
    if (i === SOL_SECONDS * 2) expect(foodStage(bin)).toBe('Use soon');
  }
  expect(bin.stock).toEqual({ food: 3 });
  const saved = reload(state);
  advanceProduction(saved, [garden], () => 0, {});
  expect(saved.units.site.stock).toEqual({ food: 1, spoiled_food: 2 });
  expect(saved.units.site.foodAges).toEqual({ [2 * SOL_SECONDS]: 1 });
});
it('pauses indefinitely at full power and resumes on brownout after reload', () => {
  const state = newProduction();
  const bin = unitFor(state, 'site');
  bin.stock.food = 1;
  bin.foodAges = { [FOOD_LIFE - 1]: 1 };
  for (let i = 0; i < FOOD_LIFE * 2; i++) ageStores(state, [chest], () => 1);
  const saved = reload(state);
  advanceProduction(saved, [chest], () => 1, {});
  expect(saved.units.site.status).toBe('Frozen');
  expect(saved.units.site.stock.food).toBe(1);
  advanceProduction(saved, [chest], () => 0.5, {});
  expect(saved.units.site.status).toBe('Thawing');
  expect(saved.units.site.stock).toEqual({ food: 0, spoiled_food: 1 });
});
it('moves oldest portions first across merges and splits', () => {
  const a: FoodStore = { foodAges: { 0: 5, 30: 2, 1800: 1 } };
  const b: FoodStore = { foodAges: { 30: 4 } };
  moveFood(a, b, 2);
  expect(b.foodAges).toEqual({ 30: 5, 1800: 1 });
  moveFood(b, a, 1);
  expect(a.foodAges).toEqual({ 0: 5, 30: 1, 1800: 1 });
});
it('holds excess waste until a pack slot opens without losing the remaining food', () => {
  const draft = {
    production: newProduction(),
    playerId: 'test',
    items: planInventoryAddition([], productionItem('food', 30), 1).items,
  } as ProductionDraft;
  const stock = { foodAges: { 22: 28, [FOOD_LIFE - 1]: 2 } };
  transferFood(draft, stock, 30, false);
  agePack(draft, 1);
  expect(draft.items.map((i) => [i.id, i.quantity])).toEqual([['food', 28]]);
  draft.production = reload(draft.production);
  agePack(draft, 2);
  expect(draft.items.map((i) => [i.id, i.quantity])).toEqual([
    ['food', 28],
    ['spoiled_food', 2],
  ]);
  const to: FoodStore = {};
  transferFood(draft, to, 1, true);
  expect(to.foodAges).toEqual({ 24: 1 });
  expect(productionItem('spoiled_food').maxStackSize).toBe(30);
});
it('releases expired reserve only when a garden has room', () => {
  const production = newProduction();
  production.pantryFood = { foodAges: { [FOOD_LIFE - 1]: 2.5 } };
  const unit = unitFor(production, 'site');
  unit.stock.food = 7;
  const data = { food: 2.5, disabled: {} };
  const draft = {
    production,
    colony: { data, stage: (patch: object) => Object.assign(data, patch) },
  } as unknown as ProductionDraft;
  ageReserve(draft, [garden]);
  expect(data.food).toBe(0);
  expect(unit.stock.spoiled_food).toBe(1);
  unit.stock.food--;
  ageReserve(draft, [garden]);
  expect(unit.stock.spoiled_food).toBe(2);
  expect(production.pantryFood.waste).toBe(0.5);
});
it('rejects corrupt ages and accepts legacy stock with no metadata', () => {
  const state = newProduction();
  const unit = unitFor(state, 'site');
  unit.stock.food = 1;
  expect(reload(state).units.site.stock.food).toBe(1);
  unit.foodAges = { '-1': 1 };
  expect(() => reload(state)).toThrow();
});
