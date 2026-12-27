import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import ExcavatorWorkPanel from '@/views/gui/ExcavatorWorkPanel.vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useProductionStore } from '@/stores/productionStore';
beforeEach(() => {
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings = [
    {
      id: 'work-c',
      blueprintId: 'excavator_01',
      position: { x: 10, y: 0, z: 20 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'work-ui',
    },
  ];
  useMachineStore().openMachine('work-c', 'excavator_01');
  const production = useProductionStore();
  production.ready = true;
  production.data.units['work-c'] = {
    stock: { regolith: 2 },
    batches: 0,
    progress: 0,
    condition: 100,
  };
});
it('preserves an unsaved heading across simulation snapshots and submits degree-based work orders', async () => {
  const production = useProductionStore();
  const save = vi.spyOn(production, 'configureExcavation').mockResolvedValue(true);
  const view = render(ExcavatorWorkPanel);
  await fireEvent.click(view.getByRole('combobox', { name: 'Excavation pattern' }));
  await fireEvent.click(view.getByRole('option', { name: /Tunnel/ }));
  await fireEvent.update(view.getByLabelText('Heading (degrees)'), '91');
  await fireEvent.update(view.getByRole('slider'), '37');
  production.data = JSON.parse(JSON.stringify(production.data));
  await nextTick();
  expect((view.getByLabelText('Heading (degrees)') as HTMLInputElement).value).toBe('91');
  expect(view.getByRole('slider').getAttribute('aria-valuetext')).toBe('37 degrees downward');
  await fireEvent.submit(
    view.getByTestId('save-excavator-work-order').closest('form') as HTMLFormElement
  );
  expect(save).toHaveBeenCalledWith('work-c', { mode: 'tunnel', yaw: 91, pitch: 37 });
  expect(view.getByRole('status').textContent).toContain('work order saved');
  expect(production.data.units['work-c'].stock).toEqual({ regolith: 2 });
});
it('restores saved orders and blocks writes while machine stock is loading', async () => {
  const production = useProductionStore();
  production.data.units['work-c'].excavationPlan = { mode: 'tunnel', yaw: 270, pitch: 40 };
  production.ready = false;
  const save = vi.spyOn(production, 'configureExcavation').mockResolvedValue(false);
  const view = render(ExcavatorWorkPanel);
  expect((view.getByLabelText('Heading (degrees)') as HTMLInputElement).value).toBe('270');
  expect((view.getByTestId('save-excavator-work-order') as HTMLButtonElement).disabled).toBe(true);
  await fireEvent.submit(
    view.getByTestId('save-excavator-work-order').closest('form') as HTMLFormElement
  );
  expect(save).not.toHaveBeenCalled();
  production.ready = true;
  await nextTick();
  await fireEvent.submit(
    view.getByTestId('save-excavator-work-order').closest('form') as HTMLFormElement
  );
  expect(view.getByRole('status').textContent).toContain('could not be saved');
});

it('offers explicit bounded angle jumps without applying an unsaved work order', async () => {
  const production = useProductionStore(),
    save = vi.spyOn(production, 'configureExcavation').mockResolvedValue(true);
  const view = render(ExcavatorWorkPanel);
  await fireEvent.click(view.getByRole('combobox', { name: 'Excavation pattern' }));
  await fireEvent.click(view.getByRole('option', { name: /Tunnel/ }));
  await fireEvent.click(view.getByRole('button', { name: 'Increase Heading (degrees) by 90' }));
  expect((view.getByLabelText('Heading (degrees)') as HTMLInputElement).value).toBe('90');
  await fireEvent.update(view.getByLabelText('Heading (degrees)'), '350');
  await fireEvent.click(view.getByRole('button', { name: 'Increase Heading (degrees) by 45' }));
  expect((view.getByLabelText('Heading (degrees)') as HTMLInputElement).value).toBe('359');
  expect(save).not.toHaveBeenCalled();
  expect(production.data.units['work-c'].excavationPlan).toBeUndefined();
  expect(
    view
      .getByRole('combobox', { name: 'Collection target' })
      .querySelector('img')
      ?.getAttribute('data-item-id')
  ).toBe('regolith');
});
