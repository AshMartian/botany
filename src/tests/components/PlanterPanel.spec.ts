import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, within } from '@testing-library/vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { newBiosphere } from '@/models/biology/Biosphere';
import { wildPlant } from '@/models/biology/FlowerGenes';
import { FlowerSeed } from '@/models/inventory/items/Biology';
import PlanterPanel from '@/views/gui/PlanterPanel.vue';

beforeEach(() => {
  setActivePinia(createPinia());
});
function setup(shortage = false) {
  const pack = useInventoryStore(),
    production = useProductionStore(),
    buildings = useBuildingStore(),
    machines = useMachineStore();
  buildings.placedBuildings = [
    {
      id: 'tower',
      blueprintId: 'residential_tower_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'player',
    },
  ];
  const genes = wildPlant('iris', 0, 'mushroom');
  const carried = {
    ...new FlowerSeed(1, genes),
    stackId: 'backpack-seed',
    position: { type: 'inventory' as const, index: 0 },
  };
  pack.setItems([carried]);
  production.data.biology = {
    ...newBiosphere(),
    planters: { tower: { 'lobby-1': { genes: wildPlant('iris', 1, 'tree'), growth: 1 } } },
  };
  const manage = vi.spyOn(production, 'managePlants').mockResolvedValue(true);
  vi.spyOn(machines, 'powerGridStats', 'get').mockReturnValue({
    ...machines.powerGridStats,
    efficiency: shortage ? 0 : 1,
  });
  const view = render(PlanterPanel, { props: { id: 'tower' } });
  return { view, manage, pack, production, machines, genes };
}
it('separates planter location from the current plant and selects a carried stack without spending it', async () => {
  const { view, manage, pack, genes } = setup();
  expect(view.getAllByRole('radio')).toHaveLength(2);
  expect(view.getByRole('article', { name: 'Current plant' }).textContent).toContain(
    'Generation 1'
  );
  expect(view.queryByRole('combobox', { name: 'Choose planter' })).toBeNull();
  const grid = view.getByRole('list', { name: 'Seeds in your backpack' });
  const option = within(grid).getByRole('button', { name: new RegExp(genes.name) });
  expect(option.querySelector('img')?.getAttribute('data-item-id')).toBe('flower_seed');
  expect(option.getAttribute('aria-label')).toContain('Gen 1');
  expect(option.querySelector('img')?.getAttribute('src')).toBe(pack.items[0].iconPath);
  await fireEvent.click(option);
  expect(manage).not.toHaveBeenCalled();
  expect(pack.items).toHaveLength(1);
  expect(view.getByText(/Harvest first if you want/)).toBeTruthy();
  await fireEvent.click(view.getByRole('button', { name: 'Replace plant · use 1 seed' }));
  expect(manage).toHaveBeenCalledWith('tower', {
    kind: 'pot',
    slot: 'lobby-1',
    stackId: 'backpack-seed',
  });
});
it('harvests the selected location and explains growth pauses without blocking harvesting in a shortage', async () => {
  const { view, manage } = setup(true);
  await fireEvent.click(view.getByRole('button', { name: 'Harvest 2 seeds to backpack' }));
  expect(manage).toHaveBeenCalledWith('tower', { kind: 'pickPot', slot: 'lobby-1' });
  await view.rerender({ id: 'tower' });
  expect(view.getByText('Growth paused')).toBeTruthy();
  expect(
    view.getByRole('button', { name: 'Harvest 2 seeds to backpack' }).hasAttribute('disabled')
  ).toBe(false);
  await fireEvent.click(view.getByRole('radio', { name: /Lobby · right/ }));
  expect(view.getByText('Original foliage')).toBeTruthy();
  expect(view.queryByRole('button', { name: 'Harvest 2 seeds to backpack' })).toBeNull();
});
it('invalidates a selected packet that leaves the inventory and keeps the choice disabled while saving', async () => {
  const { view, pack } = setup();
  const packet = within(view.getByRole('list', { name: 'Seeds in your backpack' })).getByRole(
    'button'
  );
  await fireEvent.click(packet);
  expect(packet.getAttribute('aria-pressed')).toBe('true');
  pack.setItems([]);
  await view.rerender({ id: 'tower' });
  expect(view.getByText(/No seeds in your backpack/)).toBeTruthy();
  expect(
    view.getByRole('button', { name: 'Replace plant · use 1 seed' }).hasAttribute('disabled')
  ).toBe(true);
});

it('locks planting and the location while an inventory transaction is saving', async () => {
  const { view, manage } = setup();
  let finish: (ok: boolean) => void = () => {
    throw Error('Save not started');
  };
  manage.mockImplementation(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  const packet = within(view.getByRole('list', { name: 'Seeds in your backpack' })).getByRole(
    'button'
  );
  await fireEvent.click(packet);
  expect(packet.getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(view.getByRole('button', { name: 'Replace plant · use 1 seed' }));
  expect(view.getByRole('button', { name: 'Saving…' }).hasAttribute('disabled')).toBe(true);
  expect(packet.hasAttribute('disabled')).toBe(true);
  expect(view.getByRole('group', { name: 'Planter location' }).hasAttribute('disabled')).toBe(true);
  finish(true);
  await view.findByRole('button', { name: 'Replace plant · use 1 seed' });
  expect(packet.hasAttribute('disabled')).toBe(false);
  expect(manage).toHaveBeenCalledOnce();
});
