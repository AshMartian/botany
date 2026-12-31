import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, cleanup, fireEvent } from '@testing-library/vue';
import { nextTick } from 'vue';
import BuildingProductionStatus from '@/views/gui/BuildingProductionStatus.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useTransitStore } from '@/stores/transitStore';
import { groundDeposit, unitFor } from '@/models/machines/Production';
const base = {
  id: 'status-site',
  blueprintId: 'excavator_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'ui',
};
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
it('preserves an existing legacy finite cell instead of renewing its capacity', () => {
  const p = useProductionStore(),
    budget = groundDeposit(base, p.data.groundSpent, p.data.groundCapacity);
  p.data.groundSpent[budget.key] = 7;
  const view = render(BuildingProductionStatus, { props: { site: base } });
  expect(view.getByTestId('building-extraction-status')).toHaveTextContent(
    '113 / 120 regolith remaining'
  );
});
it('keeps the depot maintenance target, real progress and kit costs accessible', () => {
  const p = useProductionStore(),
    u = unitFor(p.data, base.id);
  u.maintenanceTarget = 'rover-needing-repair';
  u.maintenanceProgress = 9;
  const view = render(BuildingProductionStatus, {
    props: { site: { ...base, blueprintId: 'rover_pad_01' } },
  });
  expect(view.getByTestId('building-depot-status')).toHaveTextContent(
    'rover-needing-repair · 9.0 / 20 powered seconds'
  );
  expect(view.getByTestId('building-depot-status')).toHaveTextContent(
    'One Maintenance Kit repairs 25 condition'
  );
});
it('dispatches all retained flight actions against the explicit selected factory only', async () => {
  const transit = useTransitStore(),
    gas = vi.spyOn(transit, 'refuelGas').mockResolvedValue(true),
    fuel = vi.spyOn(transit, 'refuel').mockResolvedValue(true),
    toggle = vi.spyOn(transit, 'toggle').mockResolvedValue(true);
  const view = render(BuildingProductionStatus, {
    props: { site: { ...base, blueprintId: 'industrial_factory_01' } },
  });
  await fireEvent.click(view.getByText(/District drones/));
  await fireEvent.click(view.getByRole('button', { name: 'Produce methalox' }));
  await fireEvent.click(view.getByRole('button', { name: /Use stored gases/ }));
  await fireEvent.click(view.getByRole('button', { name: 'Enable flights' }));
  expect(fuel).toHaveBeenCalledWith(base.id);
  expect(gas).toHaveBeenCalledWith(base.id);
  expect(toggle).toHaveBeenCalledWith(base.id);
});

it('uses the actual five-second cycle for ore and regolith without changing work', async () => {
  const p = useProductionStore(),
    u = unitFor(p.data, base.id);
  u.progress = 2;
  const view = render(BuildingProductionStatus, { props: { site: base } });
  expect(view.getByTestId('building-extraction-status')).toHaveTextContent(
    '2.0 / 5 powered seconds'
  );
  p.data.units[base.id].oreDepositId = 'saved-ore-target';
  await nextTick();
  expect(view.getByTestId('building-extraction-status')).toHaveTextContent(
    '2.0 / 5 powered seconds'
  );
  expect(u.progress).toBe(2);
});

it('shows powered travel, stroke and loaded return without counting ore as inventory', async () => {
  const p = useProductionStore();
  unitFor(p.data, base.id);
  const u = p.data.units[base.id];
  u.oreDepositId = 'ore';
  u.drill = { phase: 'outbound', travel: 0.5 };
  const view = render(BuildingProductionStatus, { props: { site: base } });
  expect(view.getByTestId('drill-travel')).toHaveTextContent('To shaft · 1.0 / 2 powered seconds');
  u.drill = { phase: 'boring', travel: 1 };
  await nextTick();
  expect(view.getByTestId('building-extraction-status')).toHaveTextContent(
    'Drill stroke · 0.0 / 5'
  );
  u.drill = { phase: 'return', travel: 0.5, item: 'silica_ore' };
  await nextTick();
  expect(view.getByTestId('drill-travel')).toHaveTextContent(
    'To station · 1.0 / 2 powered seconds · 1 aboard'
  );
  expect(u.stock).toEqual({});
});
