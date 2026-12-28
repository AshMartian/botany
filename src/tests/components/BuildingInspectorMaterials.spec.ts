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
    expect((view.getByRole('spinbutton', { name: 'Quantity' }) as HTMLInputElement).value).toBe(
      '1'
    );
    expect(
      view.getByText(blueprintId === 'storage_depot_01' ? 'In storage' : 'In buffer')
    ).toBeTruthy();
    expect(view.getByRole('button', { name: 'Increase Quantity by 5' })).toBeTruthy();
    expect(view.getByRole('button', { name: 'Increase Quantity by 100' })).toBeTruthy();
  }
);
it('keeps transfer selection, source and quantity across arrivals and closing/reopening', async () => {
  const target = site();
  const draft = useBuildingInspectorStore().session(target.id).inventory;
  Object.assign(draft, { item: 'iron', quantity: 7, source: 'withdraw' });
  unitFor(useProductionStore().data, target.id).stock.iron = 20;
  const first = render(BuildingInventoryPanel, { props: { site: target } });
  await fireEvent.update(first.getByRole('spinbutton', { name: 'Quantity' }), '9');
  unitFor(useProductionStore().data, target.id).stock.iron = 23;
  await nextTick();
  expect(draft).toEqual({ item: 'iron', quantity: 9, source: 'withdraw' });
  first.unmount();
  const second = render(BuildingInventoryPanel, { props: { site: target } });
  expect((second.getByRole('spinbutton', { name: 'Quantity' }) as HTMLInputElement).value).toBe(
    '9'
  );
  expect(second.getByTestId('stock-here-iron').getAttribute('aria-pressed')).toBe('true');
});
it('does not offer invalid inventories or arbitrary Service Depot deposits', async () => {
  const invalid = render(BuildingInventoryPanel, { props: { site: site('solar_array_01') } });
  expect(invalid.queryByTestId('storage-transfer')).toBeNull();
  invalid.unmount();
  await carry('iron', 4);
  const view = render(BuildingInventoryPanel, { props: { site: site('rover_pad_01') } });
  expect(view.queryByTestId('stock-pack-iron')).toBeNull();
  expect((view.getByRole('button', { name: 'Load from pack' }) as HTMLButtonElement).disabled).toBe(
    true
  );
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
  expect((view.getByRole('button', { name: 'Load from pack' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  await fireEvent.click(view.getByRole('button', { name: 'Take to pack' }));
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
