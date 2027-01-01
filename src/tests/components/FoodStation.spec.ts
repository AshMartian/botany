import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { Food, SpoiledFood } from '@/models/inventory/items/Biology';
import { FOOD_LIFE } from '@/models/machines/Freshness';
import FoodStation from '@/views/gui/FoodStation.vue';

beforeEach(() => {
  setActivePinia(createPinia());
});

function station(blueprintId: string) {
  const buildings = useBuildingStore();
  buildings.placedBuildings = [
    {
      id: 'station',
      blueprintId,
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'player',
    },
  ];
  const production = useProductionStore();
  production.ready = true;
  production.data.units.station = { stock: {}, progress: 0, batches: 0 };
  const view = render(FoodStation, { props: { site: buildings.placedBuildings[0] } });
  return { production, view, unit: production.data.units.station };
}

it('keeps the waste action in place without spending edible food on a repeated tap', async () => {
  const { production, view } = station('digester_01');
  const pack = useInventoryStore();
  const items = [new Food(), new SpoiledFood()].map((item, index) => ({
    ...item,
    stackId: String(index),
    position: { type: 'inventory' as const, index },
  }));
  pack.setItems(items);
  const transfer = vi.spyOn(production, 'transfer').mockResolvedValue(true);
  await nextTick();
  const waste = view.getByRole('button', { name: 'Load 1 spoiled food' });
  await fireEvent.click(waste);
  pack.setItems(items.slice(0, 1));
  await nextTick();
  expect(waste.hasAttribute('disabled')).toBe(true);
  expect(view.queryByRole('button', { name: 'Load 1 food' })).toBeNull();
  await fireEvent.click(waste);
  expect(transfer).toHaveBeenCalledTimes(1);
  expect(transfer).toHaveBeenCalledWith('station', 'spoiled_food', 1, 'deposit');
});

it('shows thawing and keeps waste recoverable while a chest is offline', async () => {
  const { unit, view } = station('freezer_01');
  unit.stock = { food: 1, spoiled_food: 2 };
  unit.foodAges = { [FOOD_LIFE - 10]: 1 };
  unit.status = 'Frozen';
  await nextTick();
  expect(view.getByText('Frozen')).toBeTruthy();
  unit.status = 'Thawing';
  await nextTick();
  expect(view.getByText('Thawing · Use soon')).toBeTruthy();
  expect(view.getByRole('button', { name: 'Take 1 spoiled food' }).hasAttribute('disabled')).toBe(
    false
  );
});
