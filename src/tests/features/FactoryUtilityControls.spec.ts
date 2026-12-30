import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import FactoryBays from '@/views/gui/FactoryBays.vue';
import UtilityPanel from '@/views/gui/UtilityPanel.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useUtilityStore } from '@/stores/utilityStore';
import { productionItem, unitFor } from '@/models/machines/Production';
import { emptyBays } from '@/models/machines/FactoryBays';
const factory = {
  id: 'factory-controls',
  blueprintId: 'industrial_factory_01',
  factoryLayout: 1 as const,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'controls',
};
const tank = { ...factory, id: 'tank-controls', blueprintId: 'water_tank_01' };
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
});
afterEach(() => vi.restoreAllMocks());
function setupFactory(installed = true) {
  useBuildingStore().placedBuildings = [factory];
  const unit = unitFor(useProductionStore().data, factory.id);
  unit.bays = emptyBays();
  if (installed) unit.bays[0] = { kind: 'mill', batches: 0, progress: 0 };
  return render(FactoryBays, { props: { siteId: factory.id } });
}
function setupWater() {
  useBuildingStore().placedBuildings = [tank];
  useMachineStore().openMachine(tank.id, tank.blueprintId);
  return render(UtilityPanel);
}
it('clamps batch shortcuts at the order limit, preserves drafts across ticks and submits the shown amount', async () => {
  const p = useProductionStore();
  const order = vi.spyOn(p, 'orderBay').mockResolvedValue(true);
  const view = setupFactory();
  const input = view.getByTestId('factory-batches') as HTMLInputElement;
  await fireEvent.click(view.getByRole('button', { name: 'Increase Batches by 5' }));
  await fireEvent.click(view.getByRole('button', { name: 'Increase Batches by 10' }));
  expect(input.value).toBe('16');
  p.data = JSON.parse(JSON.stringify(p.data));
  await nextTick();
  expect(input.value).toBe('16');
  await fireEvent.click(view.getByRole('button', { name: 'Increase Batches by 100' }));
  expect(input.value).toBe('100');
  expect(view.getByTestId('factory-order-summary').textContent).toContain('200 Iron Ore');
  await fireEvent.click(view.getByTestId('factory-order'));
  expect(order).toHaveBeenCalledWith(factory.id, 0, 'refine_iron_ore', 100);
  await waitFor(() =>
    expect(view.getByTestId('factory-order').hasAttribute('disabled')).toBe(false)
  );
  await fireEvent.input(input, { target: { value: '1.5' } });
  expect(view.getByTestId('factory-order').hasAttribute('disabled')).toBe(true);
  expect(order).toHaveBeenCalledTimes(1);
});
it('shows illustrated starter outputs and lets the player plan a line before funding it', async () => {
  const view = setupFactory(false);
  await fireEvent.click(view.getByTestId('factory-starter-select'));
  const option = view.getByRole('option', { name: /^Wire from ore/ });
  expect(option.querySelector('img')).toBeTruthy();
  expect(option.textContent).toContain('Iron Ore');
  await fireEvent.click(option);
  expect(view.getByTestId('factory-starter-select').getAttribute('data-value')).toBe('ore');
  expect(view.getByTestId('install-line').hasAttribute('disabled')).toBe(true);
});
it('distinguishes bottles, committed liquid and reserved refill space before either transfer', async () => {
  const p = useProductionStore(),
    c = useColonyStore(),
    inv = useInventoryStore();
  inv.items = planInventoryAddition([], productionItem('water', 8), inv.maxInventorySize).items;
  c.data.stored[tank.id] = 90;
  p.data.waterCredits = {
    pending: { id: 'pending', tankId: tank.id, litres: 4, status: 'pending' },
  };
  const transfer = vi.spyOn(useUtilityStore(), 'transfer').mockResolvedValue(true);
  const view = setupWater();
  expect((view.getByLabelText('Available tank water') as HTMLProgressElement).value).toBe(90);
  await fireEvent.click(view.getByRole('button', { name: 'Increase Litres by 5' }));
  expect((view.getByTestId('water-litres') as HTMLInputElement).value).toBe('6');
  expect(view.getByTestId('water-fill').hasAttribute('disabled')).toBe(true);
  expect(view.getByText(/Only 2.00 L of refill space/)).toBeTruthy();
  await fireEvent.click(view.getByTestId('water-bottle'));
  expect(transfer).toHaveBeenCalledWith(tank.id, 'bottle', 6);
  c.data.waterReceipts.pending = true;
  c.data.stored[tank.id] = 4;
  await nextTick();
  expect(view.getByTestId('water-fill').hasAttribute('disabled')).toBe(false);
  expect(view.getByTestId('water-bottle').hasAttribute('disabled')).toBe(true);
  await fireEvent.click(view.getByTestId('water-fill'));
  expect(transfer).toHaveBeenLastCalledWith(tank.id, 'fill', 6);
});
it('rejects invalid and unavailable amounts without hiding recoverable custody', async () => {
  const p = useProductionStore(),
    c = useColonyStore();
  p.data.waterCredits = { held: { id: 'held', tankId: 'removed', litres: 3, status: 'pending' } };
  c.data.waterOutbox.out = { tankId: tank.id, litres: 2 };
  const u = useUtilityStore();
  const retry = vi.spyOn(u, 'reconcile').mockResolvedValue();
  const refund = vi.spyOn(u, 'refund').mockResolvedValue(true);
  const view = setupWater();
  expect(view.getByText(/Need 1 Water bottles/)).toBeTruthy();
  await fireEvent.update(view.getByTestId('water-litres'), '0');
  expect(view.getByTestId('water-fill').hasAttribute('disabled')).toBe(true);
  expect(view.getByTestId('water-bottle').hasAttribute('disabled')).toBe(true);
  expect(view.getByText(/held for a missing tank/)).toBeTruthy();
  expect(view.getAllByRole('button', { name: /Retry all transfers/ })).toHaveLength(1);
  await fireEvent.click(view.getByTestId('water-retry'));
  expect(retry).toHaveBeenCalledTimes(1);
  await fireEvent.click(view.getByRole('button', { name: /Return bottles/ }));
  expect(refund).toHaveBeenCalledWith('held');
  expect(p.data.waterCredits.held.status).toBe('pending');
  expect(c.data.waterOutbox.out.litres).toBe(2);
});
it('selects only whole litres, focuses the matching action and leaves fractional liquid in the gauge', async () => {
  const inventory = useInventoryStore(),
    utility = useUtilityStore(),
    colony = useColonyStore();
  inventory.items = planInventoryAddition(
    [],
    productionItem('water', 3),
    inventory.maxInventorySize
  ).items;
  colony.data.stored[tank.id] = 2.75;
  const transfer = vi.spyOn(utility, 'transfer').mockResolvedValue(true);
  const view = setupWater();
  const pack = view.getByTestId('stock-pack-water'),
    here = view.getByTestId('stock-here-water');
  expect(here.getAttribute('aria-label')).toContain('2');
  expect(view.getByText('In tank · L')).toBeTruthy();
  await fireEvent.click(pack);
  expect(document.activeElement).toBe(view.getByTestId('water-fill'));
  await fireEvent.click(here);
  expect(document.activeElement).toBe(view.getByTestId('water-bottle'));
  expect(pack.getAttribute('aria-pressed')).toBe('false');
  expect(here.getAttribute('aria-pressed')).toBe('true');
  await fireEvent.update(view.getByTestId('water-litres'), '3');
  await fireEvent.click(here);
  expect(document.activeElement).toBe(view.getByTestId('water-litres'));
  expect(view.getByText(/Only 2.75 L is available/)).toBeTruthy();
  colony.data.stored[tank.id] = 0.75;
  utility.busy = true;
  await nextTick();
  expect(view.queryByTestId('stock-here-water')).toBeNull();
  expect(view.getByLabelText('Available tank water').getAttribute('value')).toBe('0.75');
  expect(pack.hasAttribute('disabled')).toBe(true);
  expect(transfer).not.toHaveBeenCalled();
});
