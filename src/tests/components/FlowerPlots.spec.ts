import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, within } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { flowerBeds, wildFlower } from '@/models/biology/FlowerGenes';
import { FlowerSeed } from '@/models/inventory/items/Biology';
import FlowerPlots from '@/views/gui/FlowerPlots.vue';

it('keeps identical packets distinct and only replaces a flower on confirmation', async () => {
  setActivePinia(createPinia());
  const production = useProductionStore(),
    pack = useInventoryStore();
  const plant = vi.spyOn(production, 'plantFlower').mockResolvedValue(true);
  const habitat = newHabitat('grove');
  habitat.nutrients = 50;
  habitat.flowers = flowerBeds.map((_, index) => ({
    genes: wildFlower('grove', index),
    growth: 1,
  }));
  production.data.biology = { ...newBiosphere(), beds: { grove: habitat } };
  const twins = [0, 1].map((index) => ({
    ...new FlowerSeed(1, wildFlower('dome', 0)),
    position: { type: 'inventory' as const, index },
    stackId: 'twin-' + index,
  }));
  pack.setItems(twins);
  const view = render(FlowerPlots, { props: { id: 'grove' } });
  const grid = within(view.getByRole('list', { name: 'Seeds in your backpack' }));
  const [first, second] = grid.getAllByRole('button');
  expect(first.getAttribute('aria-label')).toBe(second.getAttribute('aria-label'));
  await fireEvent.click(second);
  expect(second.getAttribute('aria-pressed')).toBe('true');
  expect(first.getAttribute('aria-pressed')).toBe('false');
  expect(plant).not.toHaveBeenCalled();
  await fireEvent.click(view.getByRole('button', { name: 'Replace Left flower' }));
  expect(plant).toHaveBeenCalledWith('grove', 0, 'twin-1');
  pack.setItems([twins[0]]);
  await nextTick();
  expect(view.queryByRole('button', { name: 'Replace Left flower' })).toBeNull();
  expect(first.getAttribute('aria-pressed')).toBe('false');
});
