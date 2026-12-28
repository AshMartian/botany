import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render, within } from '@testing-library/vue';
import { nextTick } from 'vue';
import AtmosphericPanel from '@/views/gui/AtmosphericPanel.vue';
import WorldStation from '@/views/gui/WorldStation.vue';
import ProductionPanel from '@/views/gui/ProductionPanel.vue';
import { operationLabel } from '@/views/gui/machineSections';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useInventoryStore, planInventoryAddition } from '@/stores/inventoryStore';
import { productionItem } from '@/models/machines/Production';

const site = {
  id: 'air-plant-ui',
  blueprintId: 'sabatier_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'ui-test',
};
beforeEach(() => {
  setActivePinia(createPinia());
  const production = useProductionStore();
  production.ready = true;
  production.data.units[site.id] = {
    stock: { water: 4, methane: 1, oxygen: 2 },
    batches: 0,
    progress: 24,
    status: 'Processing',
    atmosphere: {
      version: 1,
      cycles: 1,
      co2Captured: 1,
      coVented: 0,
      waterConsumed: 2,
      waterRecycled: 2,
      workKwh: 0.3,
    },
  };
  useBuildingStore().placedBuildings = [site];
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
function panel(blueprintId = site.blueprintId) {
  return render(AtmosphericPanel, { props: { id: site.id, blueprintId } });
}
it('explains net water, internal recycling and both coproducts without editable batch controls', () => {
  const view = panel();
  expect(view.getByRole('heading', { name: 'Sabatier Methane Plant' })).toBeVisible();
  expect(view.getByTestId('atmospheric-water-balance')).toHaveTextContent('2 L water consumed net');
  expect(view.getByTestId('atmospheric-water-balance')).toHaveTextContent(
    '2 L is recycled internally'
  );
  expect(view.getByTestId('atmospheric-water-balance')).toHaveTextContent(
    'not extra water to collect'
  );
  expect(view.getByText(/Both outputs must fit together/)).toBeVisible();
  const flow = within(view.getByLabelText('Process per cycle'));
  expect(flow.getByText('1 Methane')).toBeVisible();
  expect(flow.getByText('2 Oxygen')).toBeVisible();
  expect(view.queryByRole('spinbutton')).toBeNull();
  expect(view.getByRole('progressbar')).toHaveAttribute('value', '24');
  expect(view.getByRole('progressbar')).toHaveAttribute('max', '60');
  expect(view.getByText('18 kW · 60 powered seconds / cycle')).toBeVisible();
});
it('shows MOXIE air and oxygen identity, vented CO and no water-loading promise', () => {
  const view = panel('moxie_01');
  expect(view.getByRole('heading', { name: 'MOXIE Oxygen Plant' })).toBeVisible();
  expect(view.getByText('8 kW · 60 powered seconds / cycle')).toBeVisible();
  expect(view.getByText(/CO vented per cycle/)).toBeVisible();
  expect(view.queryByTestId('atmospheric-water-balance')).toBeNull();
  expect(view.queryByText(/load water/)).toBeNull();
  expect(view.container.querySelector('[data-item-id="oxygen"]')).toBeTruthy();
  expect(operationLabel('moxie_01')).toBe('Atmospheric process');
  expect(operationLabel('sabatier_01')).toBe('Atmospheric process');
});
it('preserves stock, progress and ledger when pausing and resuming through the shared control', async () => {
  const production = useProductionStore(),
    machines = useMachineStore();
  vi.spyOn(machines, 'toggleMachineEnabled').mockImplementation((id) => {
    machines.disabledBuildingIds[id] = !machines.disabledBuildingIds[id];
  });
  const before = JSON.stringify(production.data.units[site.id]);
  const view = panel();
  await fireEvent.click(view.getByRole('button', { name: 'Pause process' }));
  expect(view.getByRole('status')).toHaveTextContent('Paused · progress and stock retained');
  await fireEvent.click(view.getByRole('button', { name: 'Resume process' }));
  expect(view.getByRole('status')).toHaveTextContent('Processing');
  expect(JSON.stringify(production.data.units[site.id])).toBe(before);
  expect(machines.toggleMachineEnabled).toHaveBeenCalledTimes(2);
});
it('keeps committed blocked status and ledger truthful across background snapshots and loading', async () => {
  const production = useProductionStore(),
    view = panel();
  production.data.units[site.id].status = 'Output buffer full';
  production.data = JSON.parse(JSON.stringify(production.data));
  await nextTick();
  expect(view.getByRole('status')).toHaveTextContent('Output buffer full');
  await fireEvent.click(view.getByText('Process ledger · 1 completed cycles'));
  expect(view.getByText('0.300 kWh')).toBeVisible();
  expect(view.getByText('Nominal process energy')).toHaveAttribute('title', expect.stringContaining('excludes standby and grid distribution'));
  const ledger = view.container.querySelector('dl');
  expect(ledger).toHaveTextContent('Net water consumed2 L');
  expect(ledger).toHaveTextContent('Water recycled internally2 L');
  production.ready = false;
  await nextTick();
  expect(view.getByRole('status')).toHaveTextContent('Loading saved process');
  expect(view.getByRole('button', { name: 'Pause process' })).toBeDisabled();
});
it('keeps in-world Move items accessible and submits the actual selected water transfer', async () => {
  const inventory = useInventoryStore(),
    production = useProductionStore();
  inventory.items = planInventoryAddition(
    [],
    productionItem('water', 2),
    inventory.maxInventorySize
  ).items;
  const transfer = vi.spyOn(production, 'transfer').mockResolvedValue(true);
  const view = render(WorldStation, { props: { site } });
  expect(view.getByTestId('atmospheric-panel')).toBeVisible();
  expect(view.queryByRole('button', { name: 'Pause process' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Save order' })).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Move items' }));
  expect(view.queryByTestId('atmospheric-panel')).toBeNull();
  expect(view.getByRole('spinbutton', { name: 'Quantity' })).toHaveValue(1);
  await fireEvent.click(view.getByRole('button', { name: 'Load from pack' }));
  expect(transfer).toHaveBeenCalledWith(site.id, 'water', 1, 'deposit', undefined, undefined);
  await fireEvent.click(view.getByRole('button', { name: 'Back to controls' }));
  expect(view.getByTestId('atmospheric-panel')).toBeVisible();
});
it('shows the full console process and preserves generic gas collection without processor orders', async () => {
  const production = useProductionStore(),
    machines = useMachineStore();
  machines.openMachine(site.id, site.blueprintId);
  const transfer = vi.spyOn(production, 'transfer').mockResolvedValue(true);
  const view = render(ProductionPanel);
  expect(view.getByTestId('atmospheric-panel')).toBeVisible();
  expect(view.queryByRole('button', { name: 'Save production order' })).toBeNull();
  await fireEvent.click(view.getByTestId('stock-here-oxygen'));
  await fireEvent.click(view.getByRole('button', { name: 'Collect to inventory' }));
  expect(transfer).toHaveBeenCalledWith(site.id, 'oxygen', 2, 'withdraw', undefined, undefined);
});
