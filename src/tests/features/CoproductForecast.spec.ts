import '@/stores/terrainStore';
import { expect, it } from 'vitest';
import { constructionSupply } from '@/models/machines/ConstructionSupply';
import { emptyBays } from '@/models/machines/FactoryBays';
import { newProduction } from '@/models/machines/Production';
const f = {
  id: 'f',
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1 as const,
  position: { x: 0, y: 0, z: 0 },
};
function setup(batches = 1) {
  const state = newProduction(),
    bays = emptyBays();
  bays[0] = { kind: 'mill', recipeId: 'electrolyze_iron_oxide', batches, progress: 7 };
  state.units.f = { stock: { iron_ore: 2 * batches }, batches: 0, progress: 0, bays };
  return state;
}
it.each(['Oxygen', 'Slag'])(
  'shows queued %s co-products and their producer without creating stock',
  (item) => {
    const state = setup(),
      before = JSON.stringify(state),
      plan = constructionSupply({ [item]: 1 }, {}, state, [f], 2);
    expect(plan.gather).toEqual({});
    expect(
      plan.steps.some((s) => s.recipeId === 'electrolyze_iron_oxide' && s.stage === 'running')
    ).toBe(true);
    expect(JSON.stringify(state)).toBe(before);
  }
);
it('plans slag recycling from queued coproducts, retaining its water bill', () => {
  const state = setup(3),
    b = { id: 'b', blueprintId: 'replicator_01', position: { x: 8, y: 0, z: 0 } };
  state.units.b = { stock: { water: 1 }, batches: 0, progress: 0 };
  const plan = constructionSupply({ Concrete: 4 }, {}, state, [f, b], 2);
  expect(plan.gather).toEqual({});
  expect(plan.planned).toEqual(
    expect.arrayContaining([expect.objectContaining({ recipeId: 'mix_slag_concrete', batches: 1 })])
  );
  delete state.units.b.stock.water;
  expect(constructionSupply({ Concrete: 4 }, {}, state, [f, b], 2).gather).toMatchObject({
    'Water Ice': 1,
  });
});
