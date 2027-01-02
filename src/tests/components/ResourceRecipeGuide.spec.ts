import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, waitFor, within } from '@testing-library/vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useProductionStore } from '@/stores/productionStore';
import { createCraftedItem } from '@/models/building/CraftingRecipe';
import { unitFor } from '@/models/machines/Production';
import ResourceRecipeGuide from '@/views/gui/ResourceRecipeGuide.vue';
import WorksiteRecipe from '@/views/gui/WorksiteRecipe.vue';
let serial = 0;
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  usePlayerStore().setPlayerId('recipe-guide-' + ++serial);
  useMaterialStore().useStorage = false;
});
function open(item = 'solar_cell', amount = 2) {
  return render(ResourceRecipeGuide, { props: { item, amount, returnLabel: 'Solar array' } });
}
it('navigates PV Cell → Wafer → Silicon → raw with no crafting and restores parent quantity through Back', async () => {
  const b = useBuildingStore(),
    before = JSON.stringify(useInventoryStore().items);
  const craft = vi.spyOn(b, 'craftRecipe');
  const view = open();
  await fireEvent.update(view.getByRole('spinbutton', { name: 'Ingredient batches' }), '3');
  await fireEvent.click(view.getByRole('button', { name: 'How to make Silicon Wafer' }));
  expect(view.getByRole('heading', { name: 'Silicon Wafer' })).toBeVisible();
  expect(view.getByRole('spinbutton')).toHaveValue(3);
  await fireEvent.click(view.getByRole('button', { name: 'How to make Silicon' }));
  await fireEvent.click(view.getByRole('button', { name: 'Refine Silica Ore' }));
  const raw = view.getByRole('button', { name: 'How to make Silica Ore' }).closest('tr')!;
  await fireEvent.click(within(raw).getAllByRole('cell')[0]);
  expect(view.getByRole('heading', { name: 'Silica Ore' })).toBeVisible();
  expect(view.getByText(/Equip a Portable Scanner and survey the ground/)).toBeVisible();
  expect(view.getByText('Ingredient steps · 4')).toBeVisible();
  await fireEvent.click(view.getByRole('button', { name: 'Back to Silicon' }));
  expect(view.getByRole('button', { name: 'Refine Silica Ore' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await fireEvent.click(view.getByRole('button', { name: 'Back to Silicon Wafer' }));
  await fireEvent.click(view.getByRole('button', { name: 'Back to Photovoltaic Cell' }));
  expect(view.getByRole('spinbutton')).toHaveValue(3);
  expect(craft).not.toHaveBeenCalled();
  expect(JSON.stringify(useInventoryStore().items)).toBe(before);
  await fireEvent.click(view.getByRole('button', { name: 'Back to Solar array' }));
  expect(view.emitted().back).toHaveLength(1);
  expect(view.queryByRole('dialog')).toBeNull();
});
it('uses the real paid nested crafting authority and keeps all intermediate materials in the same path', async () => {
  const inv = useInventoryStore(),
    player = usePlayerStore().selfPlayerId!;
  await inv.initializeInventory(player);
  await inv.addItem(player, createCraftedItem('silica_ore', 4));
  const view = open('silicon_wafer', 2);
  await fireEvent.click(view.getByRole('button', { name: 'How to make Silicon' }));
  await fireEvent.click(view.getByRole('button', { name: 'Refine Silica Ore' }));
  expect(view.queryByTestId('ingredient-craft-refine_silica_ore')).toBeNull();
  expect(view.getByRole('note')).toHaveTextContent('Refinery');
  expect(useBuildingStore().getResourceCount('Silica Ore')).toBe(4);
  await inv.addItem(player, createCraftedItem('silicon', 2));
  await fireEvent.click(view.getByRole('button', { name: 'Back to Silicon Wafer' }));
  await fireEvent.click(view.getByTestId('ingredient-craft-craft_silicon_wafer'));
  await waitFor(() =>
    expect(view.getByRole('status')).toHaveTextContent('Crafted 2x Silicon Wafer.')
  );
  expect(useBuildingStore().getResourceCount('Silicon')).toBe(0);
  expect(useBuildingStore().getResourceCount('Silicon Wafer')).toBe(2);
});
it('shows industrial routes as information and never provides a manual bypass', async () => {
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe');
  const view = open('oxygen', 3);
  await fireEvent.click(view.getByRole('button', { name: 'Iron Oxide Electrolysis' }));
  expect(view.getByText(/Industrial process only/)).toBeVisible();
  expect(view.queryByTestId(/^ingredient-craft-/)).toBeNull();
  expect(view.getByRole('note')).toHaveTextContent('powered industrial factory bay · 24 kW');
  expect(craft).not.toHaveBeenCalled();
});
it('guides timed assembly and Replicator inputs without offering a portable craft', async () => {
  const b = useBuildingStore();
  b.availableRecipes = b.availableRecipes.filter(
    (r) => r.id !== 'laminate_membrane' && r.id !== 'spin_fiber'
  );
  const craft = vi.spyOn(b, 'craftRecipe');
  const stock = JSON.stringify(useInventoryStore().items);
  const view = open('exchange_membrane', 1);
  expect(view.getByRole('heading', { name: 'Exchange Membrane' })).toBeVisible();
  expect(view.getByRole('note')).toHaveTextContent('Assembly cell');
  expect(view.getByRole('note')).toHaveTextContent('Collect the output from its buffer.');
  expect(view.queryByRole('status')).toBeNull();
  expect(view.queryByTestId(/^ingredient-craft-/)).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'How to make Fiber Roll' }));
  expect(view.getByRole('heading', { name: 'Fiber Roll' })).toBeVisible();
  expect(view.getByRole('note')).toHaveTextContent('Queue this order at Replicator.');
  expect(view.getByRole('note')).not.toHaveTextContent('industrial factory');
  expect(view.queryByTestId(/^ingredient-craft-/)).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Back to Exchange Membrane' }));
  expect(view.getByRole('heading', { name: 'Exchange Membrane' })).toBeVisible();
  expect(view.getByRole('spinbutton', { name: 'Ingredient batches' })).toHaveValue(1);
  expect(craft).not.toHaveBeenCalled();
  expect(JSON.stringify(useInventoryStore().items)).toBe(stock);
});
it('blocks duplicate crafts and navigation until the authoritative save settles', async () => {
  const inv = useInventoryStore(),
    player = usePlayerStore().selfPlayerId!;
  await inv.initializeInventory(player);
  await inv.addItem(player, createCraftedItem('iron', 2));
  let finish!: (result: { success: boolean; message: string }) => void;
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = open('wire', 3);
  const button = view.getByTestId('ingredient-craft-craft_wire');
  await fireEvent.click(button);
  await fireEvent.click(button);
  expect(craft).toHaveBeenCalledTimes(1);
  expect(craft).toHaveBeenCalledWith('craft_wire', 1);
  expect(view.getByRole('button', { name: 'Back to Solar array' })).toBeDisabled();
  expect(view.getByRole('button', { name: 'How to make Iron' })).toBeDisabled();
  expect(view.getByRole('status')).toHaveTextContent('Saving craft…');
  expect(view.emitted().pending).toEqual([[true]]);
  finish({ success: true, message: 'Saved paid craft.' });
  await waitFor(() => expect(view.getByRole('status')).toHaveTextContent('Saved paid craft.'));
  expect(view.emitted().pending).toEqual([[true], [false]]);
});
it('retains resource guards and rejects recipe cycles without growing the path', async () => {
  const b = useBuildingStore();
  // A malformed imported recipe must not recurse forever; recipe prices and authority remain real.
  b.availableRecipes = b.availableRecipes.map((r) =>
    r.id === 'craft_silicon_wafer' ? { ...r, inputs: { 'Silicon Wafer': 1 } } : r
  );
  const view = open('silicon_wafer');
  expect(view.getByTestId('ingredient-craft-craft_silicon_wafer')).toBeDisabled();
  await fireEvent.click(view.getByRole('button', { name: 'How to make Silicon Wafer' }));
  expect(view.getByText(/already in this recipe path/)).toBeVisible();
  expect(view.getByText('Ingredient steps · 1')).toBeVisible();
});
it('resets the path when its hovered ingredient changes without crafting', async () => {
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe');
  const view = open();
  await fireEvent.click(view.getByRole('button', { name: 'How to make Silicon Wafer' }));
  await view.rerender({ item: 'regolith', amount: 7, returnLabel: 'New build' });
  expect(view.getByRole('heading', { name: 'Regolith' })).toBeVisible();
  expect(view.getByText('Ingredient steps · 1')).toBeVisible();
  expect(view.getByText(/Make 7 Regolith/)).toHaveTextContent('Make 7 Regolith · 0 available');
  expect(view.getByRole('button', { name: 'Back to New build' })).toBeVisible();
  expect(craft).not.toHaveBeenCalled();
});
it('opens ingredient steps within Worksite Recipe and restores its selected recipe and batches', async () => {
  useProductionStore().data.worksites = {
    site: {
      building: {
        id: 'site',
        blueprintId: 'solar_array_01',
        placedByPlayerId: 'test',
        position: { x: 0, y: 0, z: 0 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
      fill: 0,
      required: { solar_cell: 2 },
      delivered: {},
    },
  };
  const view = render(WorksiteRecipe, {
    props: { target: { siteId: 'site', item: 'solar_cell', packOnly: true } },
  });
  await fireEvent.update(view.getByRole('spinbutton', { name: 'Craft batches' }), '4');
  const row = view.getByRole('button', { name: 'How to make Silicon Wafer' }).closest('tr')!;
  await fireEvent.click(within(row).getAllByRole('cell')[2]);
  expect(view.getByTestId('resource-recipe-guide')).toBeVisible();
  expect(view.getByRole('spinbutton', { name: 'Ingredient batches' })).toHaveValue(4);
  expect(view.queryByRole('dialog')).toBeNull();
  useProductionStore().data.worksites!.site.delivered.solar_cell = 1;
  await fireEvent.click(view.getByRole('button', { name: 'Back to Photovoltaic Cell' }));
  expect(view.getByRole('spinbutton', { name: 'Craft batches' })).toHaveValue(4);
  expect(view.getByTestId('recipe-card-craft_solar_cell')).toBeVisible();
  expect(view.getByRole('button', { name: 'How to make Silicon Wafer' })).toHaveFocus();
});

it('inherits a disabled crafting context while leaving prerequisite information accessible', async () => {
  vi.spyOn(useBuildingStore(), 'canCraftRecipe').mockReturnValue({ ok: true });
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe');
  const view = render(ResourceRecipeGuide, {
    props: { item: 'wire', amount: 3, returnLabel: 'Unavailable worker', enabled: false },
  });
  const action = view.getByTestId('ingredient-craft-craft_wire');
  expect(action).toBeDisabled();
  await fireEvent.click(action);
  await fireEvent.click(view.getByRole('button', { name: 'How to make Iron' }));
  expect(view.getByRole('heading', { name: 'Iron' })).toBeVisible();
  expect(craft).not.toHaveBeenCalled();
});

it('omits a redundant single recipe choice while retaining ingredient details and batch control', async () => {
  const view = open('wire', 3);
  expect(view.getByRole('heading', { name: 'Wire' })).toBeVisible();
  expect(view.queryByLabelText('Ingredient recipe choices')).toBeNull();
  expect(view.queryByRole('button', { name: 'Craft Wire' })).toBeNull();
  expect(view.getByRole('button', { name: 'How to make Iron' })).toBeVisible();
  expect(view.getByRole('spinbutton', { name: 'Ingredient batches' })).toHaveValue(1);
});

it('preserves edited batches when the selected recipe route is clicked again', async () => {
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe');
  const view = open('silicon', 2);
  const route = view.getByRole('button', { name: 'Refine Silica Ore' });
  await fireEvent.click(route);
  await fireEvent.update(view.getByRole('spinbutton', { name: 'Ingredient batches' }), '7');
  await fireEvent.click(route);
  expect(route).toHaveAttribute('aria-pressed', 'true');
  expect(view.getByRole('spinbutton', { name: 'Ingredient batches' })).toHaveValue(7);
  expect(craft).not.toHaveBeenCalled();
});

it('shows active-batch reservations in the ingredient Have cell without counting them as available', async () => {
  const station = {
    id: 'guide-buffer',
    blueprintId: 'replicator_01',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
    placedByPlayerId: 'test',
  };
  useBuildingStore().placedBuildings = [station];
  const unit = unitFor(useProductionStore().data, station.id);
  Object.assign(unit, { stock: { iron: 2 }, recipeId: 'craft_wire', batches: 1, progress: 5 });
  const view = render(ResourceRecipeGuide, {
    props: { item: 'wire', amount: 3, returnLabel: 'Wire', stationId: station.id },
  });
  const row = view.getByRole('row', { name: /Iron/ });
  expect(within(row).getAllByRole('cell')[1]).toHaveTextContent('0 · 2 in use');
  expect(view.getByTestId('ingredient-craft-craft_wire')).toBeDisabled();
  unitFor(useProductionStore().data, station.id).progress = 0;
  await waitFor(() => {
    expect(within(row).getAllByRole('cell')[1]).toHaveTextContent(/^2$/);
    expect(row.textContent).not.toContain('in use');
  });
});
