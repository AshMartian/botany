import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { productionItem, unitFor } from '@/models/machines/Production';
import { worksiteTarget } from '@/views/gui/hubNavigation';
import WorksiteRecipe from '@/views/gui/WorksiteRecipe.vue';
import WorksiteMaterials from '@/views/gui/WorksiteMaterials.vue';

const position = { x: 0, y: 0, z: 0 };
beforeEach(() => {
  setActivePinia(createPinia());
  worksiteTarget.value = null;
  const state = useProductionStore().data;
  state.worksites = {
    site: {
      building: {
        id: 'site',
        blueprintId: 'solar_array_01',
        placedByPlayerId: 'test',
        position,
        globalPosition: position,
        rotation: { x: 0, y: 0, z: 0, w: 1 },
      },
      fill: 0,
      required: { wire: 12, solar_cell: 2, regolith: 4, iron: 1 },
      delivered: { wire: 2 },
    },
  };
  useMaterialStore().useStorage = false;
  useInventoryStore().items.push({
    ...productionItem('wire', 1),
    stackId: 'w',
    position: { type: 'inventory', index: 0 },
  });
});
function open(item: string, packOnly = true) {
  return render(WorksiteRecipe, { props: { target: { siteId: 'site', item, packOnly } } });
}

it('opens from the shortage only, preserving the site and source of supply', async () => {
  const view = render(WorksiteMaterials, {
    props: {
      siteId: 'site',
      packOnly: true,
      rows: [
        { item: 'wire', need: 10, pack: 1, send: 1, depot: 0 },
        { item: 'iron', need: 1, pack: 3, send: 1, depot: 0 },
      ],
    },
  });
  expect(view.getAllByRole('button')).toHaveLength(1);
  await fireEvent.click(view.getByRole('button', { name: /Wire.*missing 9/ }));
  expect(worksiteTarget.value).toEqual({ siteId: 'site', item: 'wire', packOnly: true });
  expect(useBuildingStore().isBuildModeActive).toBe(true);
});

it('subtracts receipts, pack, depot and inbound freight, rounds up to whole batches and reacts to arrivals', async () => {
  const state = useProductionStore().data;
  vi.spyOn(useMaterialStore(), 'sources').mockReturnValue([
    { id: 'depot', blueprintId: 'storage_depot_01', position },
  ]);
  unitFor(state, 'depot').stock.wire = 2;
  Object.assign(unitFor(state, 'hauler'), {
    destinationId: 'site',
    cargo: { itemId: 'wire', quantity: 3 },
  });
  const view = open('wire', false);
  const input = view.getByRole('spinbutton') as HTMLInputElement;
  expect(input.value).toBe('2');
  expect(view.getByText('2 extra in pack')).toBeTruthy();
  state.units.depot.stock.wire = 3;
  await nextTick();
  expect(input.value).toBe('1');
  if (state.worksites) delete state.worksites.site;
  await nextTick();
  expect(view.queryByRole('spinbutton')).toBeNull();
  expect(view.getByRole('status').textContent).toContain('no longer needs');
});

it('shows exact ingredient deficits and updates them without spending anything', async () => {
  const craft = vi.spyOn(useBuildingStore(), 'craftRecipe');
  const view = open('solar_cell');
  const rows = () =>
    Array.from(view.container.querySelectorAll('tbody tr'), (row) =>
      Array.from(row.children, (node) => node.textContent)
    );
  expect(rows()).toEqual([
    ['Silicon Wafer', '4', '0', '4'],
    ['Wire', '4', '1', '3'],
  ]);
  await fireEvent.click(view.getByLabelText('Decrease Craft batches by 1'));
  expect(rows()).toEqual([
    ['Silicon Wafer', '2', '0', '2'],
    ['Wire', '2', '1', '1'],
  ]);
  expect(view.getByTestId('craft-button-craft_solar_cell').hasAttribute('disabled')).toBe(true);
  expect(craft).not.toHaveBeenCalled();
});

it('provides gathering guidance when no recipe exists', () => {
  const view = open('regolith');
  expect(view.getByText(/Hand-craft a Survey Shovel from 2 loose Iron/)).toBeTruthy();
  expect(view.queryByRole('spinbutton')).toBeNull();
});
