import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import { nextTick } from 'vue';
import ColonyResourceSummary from '@/views/gui/ColonyResourceSummary.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { unitFor } from '@/models/machines/Production';

vi.mock('@/stores/machineGlanceStore', () => ({
  useMachineGlanceStore: () => ({ network: { machines: new Map() } }),
}));
const depot = {
  id: 'depot',
  blueprintId: 'storage_depot_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'balance-test',
};
const generator = { ...depot, id: 'generator', blueprintId: 'methane_generator_01' };
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
  useBuildingStore().placedBuildings = [depot, generator];
  unitFor(useProductionStore().data, depot.id).stock = { oxygen: 9, methane: 4, biomass: 3 };
  unitFor(useProductionStore().data, generator.id);
});
afterEach(cleanup);

it('keeps five resource rows, with signed deficit and a real centered zero', () => {
  const ui = render(ColonyResourceSummary);
  expect(ui.container.querySelectorAll('[data-resource]')).toHaveLength(5);
  const oxygen = ui.getByRole('button', { name: /^Oxygen balance/ });
  expect(oxygen).toHaveTextContent('9');
  expect(oxygen).toHaveTextContent('−2');
  expect(oxygen.querySelector('line.flow')).toHaveAttribute('x2', '10');
  expect(
    ui.getByRole('button', { name: /^Food balance/ }).querySelector('circle.zero')
  ).not.toBeNull();
  expect(ui.queryByRole('tooltip')).toBeNull();
});

it('opens live details on focus or tap, consumes Escape and never submits a game command', async () => {
  const ui = render(ColonyResourceSummary);
  const production = useProductionStore(),
    machines = useMachineStore();
  const transact = vi.spyOn(production, 'transact'),
    toggle = vi.spyOn(machines, 'toggleMachineEnabled');
  const oxygen = ui.getByRole('button', { name: /^Oxygen balance/ });
  await fireEvent.focus(oxygen);
  expect(ui.getByRole('tooltip')).toHaveTextContent('9 canisters');
  unitFor(production.data, depot.id).stock.oxygen = 12;
  await nextTick();
  expect(ui.getByRole('tooltip')).toHaveTextContent('12 canisters');
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
  window.dispatchEvent(escape);
  await nextTick();
  expect(escape.defaultPrevented).toBe(true);
  expect(ui.queryByRole('tooltip')).toBeNull();
  await fireEvent.click(oxygen);
  expect(oxygen).toHaveAttribute('aria-expanded', 'true');
  await fireEvent.click(oxygen);
  expect(ui.queryByRole('tooltip')).toBeNull();
  expect(transact).not.toHaveBeenCalled();
  expect(toggle).not.toHaveBeenCalled();
});

it('shows loading instead of a fabricated balanced state, then reveals saved stock', async () => {
  const production = useProductionStore();
  production.ready = false;
  const ui = render(ColonyResourceSummary);
  expect(ui.getByTestId('factory-grid')).toHaveAttribute('aria-busy', 'true');
  expect(ui.getByRole('button', { name: /^Oxygen balance/ })).toHaveTextContent('—');
  expect(ui.getByRole('button', { name: /^Oxygen balance/ })).toHaveAccessibleName(
    'Oxygen balance; loading'
  );
  production.ready = true;
  await nextTick();
  expect(ui.getByTestId('factory-grid')).toHaveAttribute('aria-busy', 'false');
  expect(ui.getByRole('button', { name: /^Oxygen balance/ })).toHaveTextContent('9');
});

it('retains paused energy as stored, but excludes a bank reserved for packing', async () => {
  const bank = { ...depot, id: 'bank', blueprintId: 'powerpack_01' };
  useBuildingStore().placedBuildings.push(bank);
  const production = useProductionStore();
  unitFor(production.data, bank.id).reserveKwh = 2;
  const ui = render(ColonyResourceSummary);
  expect(ui.getByRole('button', { name: /^Power balance/ })).toHaveAccessibleName(/2 stored/);
  useColonyStore().data.disabled.bank = true;
  await nextTick();
  expect(ui.getByRole('button', { name: /^Power balance/ })).toHaveAccessibleName(/2 stored/);
  production.data.recovery = {
    'building:bank': {
      id: 'building:bank',
      buildingId: 'bank',
      blueprintId: 'powerpack_01',
      position: { x: 0, y: 0, z: 0 },
      stock: {},
      phase: 'reserved',
    },
  };
  await nextTick();
  expect(ui.getByRole('button', { name: /^Power balance/ })).toHaveAccessibleName(/0 stored/);
});
