import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, cleanup, waitFor } from '@testing-library/vue';
import { h, ref, nextTick } from 'vue';
import CraftCatalog from '@/views/gui/CraftCatalog.vue';
import { useMaterialStore } from '@/stores/materialStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { productionItem } from '@/models/machines/Production';
const bsite = {
  id: 'craft-b',
  blueprintId: 'replicator_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'test',
};
beforeEach(() => {
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings = [bsite];
  const inv = useInventoryStore();
  inv.items = planInventoryAddition([], productionItem('iron', 10), inv.maxInventorySize).items;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('uses ordered paid recipes, hides optional kits and excludes nonmanual/retired recipes', async () => {
  const view = render(CraftCatalog);
  expect(view.queryByTestId('recipe-card-extract_water')).toBeNull();
  for (const id of [
    'refine_iron_ore',
    'refine_silica_ore',
    'refine_iron',
    'refine_silicon',
    'recover_aluminium',
    'spin_fiber',
    'laminate_membrane',
  ])
    expect(view.queryByTestId('recipe-card-' + id)).toBeNull();
  expect(view.queryByTestId('recipe-card-electrolyze_iron_oxide')).toBeNull();
  expect(view.queryByTestId('recipe-card-craft_replicator_kit')).toBeNull();
  const b = useBuildingStore();
  const kit = b.availableRecipes.find((r) => r.tags.includes('Kit'));
  if (!kit) throw Error('Actual optional kit missing');
  expect(view.queryByRole('button', { name: /portable kits/i })).toBeNull();
  await fireEvent.update(view.getByRole('searchbox', { name: 'Search recipes' }), kit.name);
  expect(view.getByTestId('recipe-card-' + kit.id)).toBeVisible();
});
it('shows details on tile selection without crafting and uses one authoritative paid action', async () => {
  const store = useBuildingStore();
  let finish!: (value: { success: boolean; message: string }) => void;
  const craft = vi.spyOn(store, 'craftRecipe').mockImplementation(
    () =>
      new Promise((r) => {
        finish = r;
      })
  );
  const view = render(CraftCatalog, { props: { batches: 2 } });
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  expect(craft).not.toHaveBeenCalled();
  expect(await view.findByRole('dialog', { name: 'Craft Wire' })).toHaveTextContent('4 total');
  expect(view.getByTestId('recipe-card-craft_wire').querySelector('.caption')).toHaveTextContent(
    'Wire'
  );
  const action = view.getByTestId('craft-button-craft_wire');
  await fireEvent.pointerDown(action);
  await fireEvent.click(action);
  expect(view.getByRole('dialog', { name: 'Craft Wire' })).toBeVisible();
  await fireEvent.click(action);
  expect(craft).toHaveBeenCalledTimes(1);
  expect(craft).toHaveBeenCalledWith('craft_wire', 2);
  expect(action).toBeDisabled();
  expect(view.getByTestId('craft-feedback-toast')).toHaveTextContent('Saving craft…');
  finish({ success: true, message: 'Crafted 6 Wire.' });
  await waitFor(() =>
    expect(view.getByTestId('craft-feedback-toast')).toHaveTextContent('Crafted 6 Wire.')
  );
  expect(view.getByRole('dialog', { name: 'Craft Wire' })).toBeVisible();
});
it('clears old craft feedback when selecting another recipe or leaving during a save', async () => {
  const store = useBuildingStore();
  const craft = vi
    .spyOn(store, 'craftRecipe')
    .mockResolvedValue({ success: true, message: 'Crafted 3 Wire.' });
  const view = render(CraftCatalog);
  await fireEvent.click(view.getByTestId('craft-button-craft_wire'));
  await waitFor(() =>
    expect(view.getByTestId('craft-feedback-toast')).toHaveTextContent('Crafted 3 Wire.')
  );
  await fireEvent.click(view.getByRole('button', { name: 'Craft Silicon Wafer details' }));
  await waitFor(() => expect(view.queryByTestId('craft-feedback-toast')).toBeNull());
  let finish!: (value: { success: boolean; message: string }) => void;
  craft.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  await fireEvent.click(view.getByTestId('craft-button-craft_wire'));
  await view.rerender({ enabled: false });
  expect(view.getByTestId('craft-feedback-toast')).toHaveTextContent('Saving craft…');
  finish({ success: true, message: 'Crafted 3 Wire.' });
  await waitFor(() => expect(view.queryByTestId('craft-feedback-toast')).toBeNull());
  await view.rerender({ enabled: true });
  expect(view.queryByTestId('craft-feedback-toast')).toBeNull();
  expect(craft).toHaveBeenCalledTimes(2);
});
it('retains controlled recipe, batches and search across background renders and exposes reveal for hidden kits', async () => {
  const selected = ref('craft_wire'),
    batches = ref(3),
    search = ref('wire');
  const panel = ref<InstanceType<typeof CraftCatalog>>();
  const view = render({
    setup: () => () =>
      h(CraftCatalog, {
        ref: panel,
        selected: selected.value,
        batches: batches.value,
        search: search.value,
        'onUpdate:selected': (v: string) => {
          selected.value = v;
        },
        'onUpdate:batches': (v: number) => {
          batches.value = v;
        },
        'onUpdate:search': (v: string) => {
          search.value = v;
        },
      }),
  });
  await fireEvent.click(view.getByRole('button', { name: 'Increase Batches by 5' }));
  expect(batches.value).toBe(8);
  useBuildingStore().availableRecipes = [...useBuildingStore().availableRecipes];
  await nextTick();
  expect(selected.value).toBe('craft_wire');
  expect(view.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(8);
  const kit = useBuildingStore().availableRecipes.find((r) => r.tags.includes('Kit'));
  if (!kit || !panel.value) throw Error('Fixture kit/controller unavailable');
  await panel.value.reveal(kit.id);
  expect(search.value).toBe('');
  expect(selected.value).toBe(kit.id);
  expect(view.getByTestId('recipe-card-' + kit.id)).toBeVisible();
});
it('keeps actual resource and enabled guards and never crafts merely by tapping a tile', async () => {
  const store = useBuildingStore(),
    inv = useInventoryStore();
  inv.items = [];
  const craft = vi
    .spyOn(store, 'craftRecipe')
    .mockResolvedValue({ success: true, message: 'Unexpected' });
  const view = render(CraftCatalog, { props: { enabled: false } });
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  expect(view.getByTestId('craft-button-craft_wire')).toBeDisabled();
  await fireEvent.click(view.getByTestId('craft-button-craft_wire'));
  expect(craft).not.toHaveBeenCalled();
});

it('keeps level and real full-pack guards visible without changing recipe costs', async () => {
  const inv = useInventoryStore();
  inv.maxInventorySize = 1;
  const view = render(CraftCatalog);
  expect(view.getByTestId('craft-button-craft_wire')).toBeDisabled();
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  expect(await view.findByRole('dialog', { name: 'Craft Wire' })).toHaveTextContent(
    'Inventory is full.'
  );
  await fireEvent.click(view.getByRole('button', { name: 'Close Craft Wire' }));
  const scout = useBuildingStore().availableRecipes.find((r) => r.id === 'craft_survey_scout');
  if (!scout) throw Error('Actual scout recipe missing');
  await fireEvent.click(view.getByRole('button', { name: scout.name + ' details' }));
  expect(await view.findByRole('dialog', { name: scout.name })).toHaveTextContent(
    'Requires colony level 2.'
  );
  expect(view.getByTestId('craft-button-' + scout.id)).toBeDisabled();
});

it('opens prerequisites inside the same catalog dialog and returns to the parent batch context', async () => {
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe');
  const view = render(CraftCatalog, { props: { batches: 4 } });
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  await fireEvent.click(await view.findByRole('button', { name: 'How to make Iron' }));
  expect(view.getAllByRole('dialog')).toHaveLength(1);
  expect(view.getByRole('heading', { name: 'Iron' })).toBeVisible();
  await fireEvent.click(view.getByRole('button', { name: 'Back to Craft Wire' }));
  expect(view.getByRole('button', { name: 'How to make Iron' })).toHaveFocus();
  expect(view.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(4);
  expect(view.getByRole('dialog', { name: 'Craft Wire' })).toHaveTextContent('8 total');
  expect(craft).not.toHaveBeenCalled();
});

it('suspends a hidden owner during nested saving and releases its portal only after settlement', async () => {
  const store = useBuildingStore();
  vi.spyOn(store, 'canCraftRecipe').mockReturnValue({ ok: true });
  let finish!: (value: { success: boolean; message: string }) => void;
  const craft = vi.spyOn(store, 'craftRecipe').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = render(CraftCatalog);
  await fireEvent.click(view.getByRole('button', { name: 'Craft Photovoltaic Cell details' }));
  await fireEvent.click(await view.findByRole('button', { name: 'How to make Wire' }));
  await fireEvent.click(view.getByTestId(/^ingredient-craft-/));
  await view.rerender({ enabled: false });
  await nextTick();
  expect(view.getByTestId('resource-recipe-guide')).toBeInTheDocument();
  expect(view.queryByRole('dialog')).toBeNull();
  const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
  window.dispatchEvent(event);
  expect(event.defaultPrevented).toBe(false);
  finish({ success: true, message: 'Saved.' });
  await waitFor(() => expect(view.queryByTestId('resource-recipe-guide')).toBeNull());
  await view.rerender({ enabled: true });
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  expect(await view.findByRole('dialog', { name: 'Craft Wire' })).toBeVisible();
  expect(view.getByTestId('craft-button-craft_wire')).toBeEnabled();
  expect(craft).toHaveBeenCalledTimes(1);
});

it('always includes nearby storage in active crafting without exposing source or kit toggles', async () => {
  const materials = useMaterialStore();
  materials.useStorage = false;
  const view = render(CraftCatalog);
  expect(materials.useStorage).toBe(true);
  expect(view.queryByRole('checkbox', { name: /storage/i })).toBeNull();
  expect(view.queryByRole('button', { name: /portable kits/i })).toBeNull();
  materials.useStorage = false;
  expect(materials.useStorage).toBe(true);
  await view.rerender({ enabled: false });
  materials.useStorage = false;
  expect(materials.useStorage).toBe(false);
  await view.rerender({ enabled: true });
  expect(materials.useStorage).toBe(true);
});

it('retains the inspected recipe after the last affordable batch and returns focus safely when filtering removes it', async () => {
  const inventory = useInventoryStore(),
    store = useBuildingStore();
  inventory.items = planInventoryAddition(
    [],
    productionItem('iron', 2),
    inventory.maxInventorySize
  ).items;
  let finish!: (value: { success: boolean; message: string }) => void;
  vi.spyOn(store, 'craftRecipe').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = render(CraftCatalog);
  await fireEvent.click(view.getByRole('button', { name: 'Recipe filters' }));
  await fireEvent.click(view.getByRole('checkbox', { name: 'In budget' }));
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  await view.findByRole('dialog', { name: 'Craft Wire' });
  const action = view.getByTestId('craft-button-craft_wire');
  await fireEvent.pointerDown(action);
  await fireEvent.click(action);
  expect(view.getByRole('searchbox')).toBeDisabled();
  expect(view.getByRole('button', { name: 'Recipe filters' })).toBeDisabled();
  inventory.items = planInventoryAddition(
    [],
    productionItem('wire', 3),
    inventory.maxInventorySize
  ).items;
  finish({ success: true, message: 'Saved last batch.' });
  await waitFor(() =>
    expect(view.getByTestId('craft-feedback-toast')).toHaveTextContent('Saved last batch.')
  );
  expect(view.getByTestId('recipe-card-craft_wire')).toHaveClass('unavailable');
  expect(view.getByRole('dialog', { name: 'Craft Wire' })).toBeVisible();
  await fireEvent.keyDown(view.getByRole('dialog'), { key: 'Escape' });
  await nextTick();
  expect(view.queryByTestId('recipe-card-craft_wire')).toBeNull();
  expect(view.getByRole('searchbox')).toHaveFocus();
});

it.each(['hub', 'craft-b'])(
  'quotes and executes affordable whole batches, then resets to one in %s',
  async (owner) => {
    const inv = useInventoryStore();
    inv.items = planInventoryAddition([], productionItem('iron', 13), inv.maxInventorySize).items;
    const craft = vi
      .spyOn(useBuildingStore(), 'craftRecipe')
      .mockResolvedValue({ success: true, message: 'Crafted 18x Wire.' });
    const view = render(CraftCatalog, { props: { owner } });
    const input = view.getByRole('spinbutton', { name: 'Batches' });
    await fireEvent.update(input, '10');
    const button = view.getByTestId('craft-button-craft_wire');
    expect(button).toHaveTextContent('Craft ×6');
    expect(button).toHaveAttribute('title', '6 of 10 batches → 18 Wire');
    await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
    expect(await view.findByRole('dialog', { name: 'Craft Wire' })).toHaveTextContent(
      '6 of 10 batches → 18 Wire'
    );
    expect(view.getByRole('dialog', { name: 'Craft Wire' })).toHaveTextContent(
      '12 now · 20 requested'
    );
    expect(craft).not.toHaveBeenCalled();
    await fireEvent.click(button);
    expect(craft).toHaveBeenCalledWith('craft_wire', 6);
    const reset = view.getByRole('button', { name: 'Reset Batches to 1' });
    expect(input.parentElement?.firstElementChild).toBe(reset);
    await fireEvent.click(reset);
    expect(input).toHaveValue(1);
    expect(button).toHaveAttribute('title', '1 batch → 3 Wire');
    await fireEvent.click(button);
    expect(craft).toHaveBeenLastCalledWith('craft_wire', 1);
  }
);

it('checks freed output slots and updates the exact payable quantity as stock changes', async () => {
  const inv = useInventoryStore();
  inv.maxInventorySize = 1;
  const view = render(CraftCatalog, { props: { batches: 10 } });
  const button = view.getByTestId('craft-button-craft_wire');
  // One batch cannot fit. Exactly five consume the entire input stack, freeing its slot.
  expect(button).toHaveTextContent('Craft ×5');
  expect(button).toBeEnabled();
  inv.items = planInventoryAddition([], productionItem('iron', 11), 1).items;
  await nextTick();
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute('title', 'Inventory is full.');
  inv.items = [];
  await nextTick();
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute('title', 'Insufficient resources.');
});
