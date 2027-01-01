import 'fake-indexeddb/auto';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useMachineStore } from '@/stores/machineStore';
import { productionItem, unitFor } from '@/models/machines/Production';
import BuildingInventoryPanel from '@/views/gui/BuildingInventoryPanel.vue';
import BuildingCraftPanel from '@/views/gui/BuildingCraftPanel.vue';
import { seedProduction } from '@/tests/persistence/gameStorage';
let serial = 0;
function site(blueprintId = 'replicator_01'): PlacedBuildingData {
  return {
    id: blueprintId,
    blueprintId,
    placedByPlayerId: 'test',
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0, w: 1 },
  };
}
beforeEach(async () => {
  setActivePinia(createPinia());
  const player = 'inspector-materials-' + ++serial;
  usePlayerStore().setPlayerId(player);
  await useInventoryStore().initializeInventory(player);
  useProductionStore().ready = true;
  useMaterialStore().useStorage = false;
});
async function carry(item: string, quantity: number) {
  await useInventoryStore().addItem(
    usePlayerStore().selfPlayerId ?? 'missing-player',
    productionItem(item, quantity)
  );
}

it.each(['replicator_01', 'storage_depot_01', 'rover_pad_01', 'moxie_01'])(
  'uses one transfer body and a one-item retained draft for %s',
  (blueprintId) => {
    const target = site(blueprintId);
    const view = render(BuildingInventoryPanel, { props: { site: target } });
    expect(view.getAllByTestId('storage-transfer')).toHaveLength(1);
    expect(view.queryByRole('spinbutton', { name: 'Quantity' })).toBeNull();
    expect(
      view.getByText(blueprintId === 'storage_depot_01' ? 'In storage' : 'In buffer')
    ).toBeTruthy();
    expect(view.queryByRole('button', { name: /^(Store|Take) / })).toBeNull();
  }
);
it('keeps transfer selection and source across arrivals and closing/reopening', async () => {
  const target = site();
  const draft = useBuildingInspectorStore().session(target.id).inventory;
  Object.assign(draft, { item: 'iron', quantity: 7, source: 'withdraw' });
  unitFor(useProductionStore().data, target.id).stock.iron = 20;
  const first = render(BuildingInventoryPanel, { props: { site: target } });
  unitFor(useProductionStore().data, target.id).stock.iron = 23;
  await nextTick();
  expect(draft).toEqual({ item: 'iron', quantity: 7, source: 'withdraw' });
  first.unmount();
  const second = render(BuildingInventoryPanel, { props: { site: target } });
  expect(second.queryByRole('spinbutton', { name: 'Quantity' })).toBeNull();
  expect(second.getByTestId('stock-here-iron').getAttribute('aria-pressed')).toBe('true');
});
it('does not offer invalid inventories or arbitrary Service Depot deposits', async () => {
  const invalid = render(BuildingInventoryPanel, { props: { site: site('solar_array_01') } });
  expect(invalid.queryByTestId('storage-transfer')).toBeNull();
  invalid.unmount();
  await carry('iron', 4);
  const view = render(BuildingInventoryPanel, { props: { site: site('rover_pad_01') } });
  expect(view.queryByTestId('stock-pack-iron')).toBeNull();
  expect(view.queryByRole('button', { name: /^(Store|Take) / })).toBeNull();
});
it('exposes cargo as withdraw-only and delegates recovery safeguards to the actual transfer authority', async () => {
  const target = site('hauler_01'),
    p = useProductionStore();
  unitFor(p.data, target.id).cargo = { itemId: 'iron', quantity: 4, remaining: 0 };
  const draft = useBuildingInspectorStore().session(target.id).inventory;
  Object.assign(draft, { item: 'iron', quantity: 1, source: 'withdraw' });
  const transfer = vi.spyOn(p, 'transfer').mockImplementation(async () => {
    p.message = 'Recover cargo after the truck exits the road.';
    return false;
  });
  const view = render(BuildingInventoryPanel, { props: { site: target } });
  expect(view.getByText('Cargo · 4 items')).toBeTruthy();
  await fireEvent.click(view.getByTestId('stock-here-iron'), { ctrlKey: true });
  await waitFor(() => expect(transfer).toHaveBeenCalledWith(target.id, 'iron', 1, 'withdraw'));
  expect(view.getByRole('status').textContent).toContain('exits the road');
  expect(p.data.units[target.id].cargo?.quantity).toBe(4);
});
it('binds the liquid tank explicitly without changing the globally active machine', () => {
  const machines = useMachineStore();
  machines.activeBuildingId = 'elsewhere';
  const view = render(BuildingInventoryPanel, {
    props: { site: site('water_tank_01') },
    global: {
      stubs: {
        UtilityPanel: { props: ['siteId'], template: '<p data-testid="tank">{{siteId}}</p>' },
      },
    },
  });
  expect(view.getByTestId('tank').textContent).toBe('water_tank_01');
  expect(machines.activeBuildingId).toBe('elsewhere');
});
it('crafts a paid manual batch into the pack using the existing inventory transaction', async () => {
  const target = site();
  useBuildingStore().placedBuildings = [target];
  await carry('iron', 2);
  const view = render(BuildingCraftPanel, { props: { site: target } });
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  expect((await view.findByRole('dialog', { name: 'Craft Wire' })).textContent).toContain(
    '2 total'
  );
  await fireEvent.click(view.getByTestId('craft-button-craft_wire'));
  await waitFor(() =>
    expect(useInventoryStore().items.find((i) => i.id === 'wire')?.quantity).toBe(3)
  );
  expect(useInventoryStore().items.find((i) => i.id === 'iron')?.quantity ?? 0).toBe(0);
});
it('retains the manual recipe and batches through stock commits and host reopening without autosaving', async () => {
  const target = site(),
    draft = useBuildingInspectorStore().session(target.id).craft;
  Object.assign(draft, { recipe: 'craft_wire', batches: 2 });
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe');
  const first = render(BuildingCraftPanel, { props: { site: target } });
  await carry('iron', 5);
  await nextTick();
  first.unmount();
  const second = render(BuildingCraftPanel, { props: { site: target } });
  expect((second.getByRole('spinbutton', { name: 'Batches' }) as HTMLInputElement).value).toBe('2');
  expect(draft.recipe).toBe('craft_wire');
  expect(craft).not.toHaveBeenCalled();
});
it('guards pending manual requests and exposes no manual crafting on other machines', async () => {
  const target = site();
  useBuildingStore().placedBuildings = [target];
  await carry('iron', 4);
  let finish: (value: { success: boolean; message: string }) => void = () => {
    throw new Error('Craft request not started');
  };
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = render(BuildingCraftPanel, { props: { site: target } });
  await fireEvent.click(view.getByTestId('craft-button-craft_wire'));
  expect((view.getByRole('button', { name: 'Saving craft…' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(craft).toHaveBeenCalledTimes(1);
  finish({ success: true, message: 'Saved' });
  await nextTick();
  view.unmount();
  const other = render(BuildingCraftPanel, { props: { site: site('industrial_factory_01') } });
  expect(other.queryByTestId('craft-button-craft_wire')).toBeNull();
});

it('uses the existing pack-space guard before charging manual recipe inputs', async () => {
  const target = site();
  useBuildingStore().placedBuildings = [target];
  useInventoryStore().maxInventorySize = 1;
  await carry('iron', 4);
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe');
  const view = render(BuildingCraftPanel, { props: { site: target } });
  expect((view.getByTestId('craft-button-craft_wire') as HTMLButtonElement).disabled).toBe(true);
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  expect((await view.findByRole('dialog', { name: 'Craft Wire' })).textContent).toContain(
    'Inventory is full.'
  );
  expect(craft).not.toHaveBeenCalled();
  expect(useInventoryStore().items[0].quantity).toBe(4);
});

it('quotes and crafts from the inspected Replicator buffer through the actual Craft panel', async () => {
  const target = site();
  useBuildingStore().placedBuildings = [target];
  unitFor(useProductionStore().data, target.id).stock = { iron: 2 };
  await seedProduction();
  const view = render(BuildingCraftPanel, { props: { site: target } });
  expect((view.getByTestId('craft-button-craft_wire') as HTMLButtonElement).disabled).toBe(false);
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  expect((await view.findByRole('dialog', { name: 'Craft Wire' })).textContent).toContain(
    '2 available'
  );
  await fireEvent.click(view.getByTestId('craft-button-craft_wire'));
  await waitFor(() => {
    expect(useInventoryStore().items.find((i) => i.id === 'wire')?.quantity).toBe(3);
    expect(unitFor(useProductionStore().data, target.id).stock.iron).toBe(0);
    expect(view.getByRole('status').textContent).toContain('Crafted 3x');
  });
});

it('includes the inspected buffer when making an ingredient in the recipe guide', async () => {
  const target = site();
  useBuildingStore().placedBuildings = [target];
  unitFor(useProductionStore().data, target.id).stock = { iron: 2 };
  await seedProduction();
  const view = render(BuildingCraftPanel, { props: { site: target } });
  await fireEvent.click(view.getByRole('button', { name: 'Craft Photovoltaic Cell details' }));
  await view.findByRole('dialog', { name: 'Craft Photovoltaic Cell' });
  await fireEvent.click(await view.findByRole('button', { name: 'How to make Wire' }));
  const guide = await view.findByTestId('resource-recipe-guide');
  expect(
    [...guide.querySelectorAll('tbody tr:first-child td')].map((cell) => cell.textContent)
  ).toEqual(['2', '2', 'Ready']);
  await fireEvent.click(view.getByTestId('ingredient-craft-craft_wire'));
  await waitFor(() => {
    expect(useInventoryStore().items.find((i) => i.id === 'wire')?.quantity).toBe(3);
    expect(unitFor(useProductionStore().data, target.id).stock.iron).toBe(0);
    expect(guide.textContent).toContain('Crafted 3x');
  });
});

it('explains the last buffer inputs held by a running batch in Craft details', async () => {
  const target = site();
  useBuildingStore().placedBuildings = [target];
  Object.assign(unitFor(useProductionStore().data, target.id), {
    stock: { iron: 2 },
    recipeId: 'craft_wire',
    batches: 1,
    progress: 5,
  });
  const view = render(BuildingCraftPanel, { props: { site: target } });
  await fireEvent.click(view.getByRole('button', { name: 'Craft Wire details' }));
  const details = await view.findByRole('dialog', { name: 'Craft Wire' });
  expect(details.textContent).toMatch(/0 available\s*· 2 in use/);
  expect((view.getByTestId('craft-button-craft_wire') as HTMLButtonElement).disabled).toBe(true);
  unitFor(useProductionStore().data, target.id).progress = 0;
  await waitFor(() => {
    expect(details.textContent).toContain('2 available');
    expect(details.textContent).not.toContain('in use');
  });
});
