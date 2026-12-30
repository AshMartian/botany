import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import RecipeBook from '@/views/gui/RecipeBook.vue';
import BuildMenu from '@/views/gui/BuildMenu.vue';
import StructureMarket from '@/views/gui/StructureMarket.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';

vi.mock('@/views/gui/BlueprintTurntable.vue', () => ({ default: { template: '<span />' } }));

const refinery = {
  id: 'refinery-nearby', blueprintId: 'refinery_01', position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 }, placedByPlayerId: 'test',
};
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
  useBuildingStore().placedBuildings = [refinery];
});
afterEach(cleanup);

it.each(['refine_iron_ore', 'refine_iron', 'refine_silica_ore', 'refine_silicon'])(
  'offers a truthful refinery inspector link for %s', async (id) => {
    const recipe = CraftingRegistry.getById(id);
    if (!recipe) throw Error('Missing refining recipe');
    const view = render(RecipeBook, { props: { start: { item: recipe.outputItemId, recipe: id }, returnLabel: 'Catalog' } });
    expect(view.getByTestId('machine-bill-refinery_01')).toHaveTextContent('Choose a metal goal');
    expect(view.getByText(/chooses its ore or wet-regolith route/i)).toBeVisible();
    expect(view.queryByTestId('queue-refinery_01')).toBeNull();
    expect(view.queryByTestId('book-craft')).toBeNull();
    expect(view.queryByText(/Requires a powered industrial factory bay/i)).toBeNull();
    await fireEvent.click(view.getByTestId('open-refinery-refinery-nearby'));
    expect(view.emitted('openStation')).toEqual([[refinery.id]]);
  }
);

it('opens a nearby refinery from the on-foot recipe book', async () => {
  const buildings = useBuildingStore();
  buildings.isBuildModeActive = true;
  const view = render(BuildMenu);
  await fireEvent.click(view.getByTestId('catalog-recipes'));
  await fireEvent.click(view.getByTestId('book-refine_iron_ore'));
  await fireEvent.click(view.getByTestId('open-refinery-refinery-nearby'));
  expect(buildings.isBuildModeActive).toBe(false);
  expect(useMachineStore().activeBuildingId).toBe(refinery.id);
});

it('forwards the selected refinery from the 3D marketplace', async () => {
  const view = render(StructureMarket, { props: { current: 'replicator_01', open: true, locked: false } });
  await fireEvent.click(view.getByTestId('open-recipe-book'));
  await fireEvent.click(view.getByTestId('book-refine_silicon'));
  await fireEvent.click(view.getByTestId('open-refinery-refinery-nearby'));
  expect(view.emitted('openStation')).toEqual([[refinery.id]]);
});
