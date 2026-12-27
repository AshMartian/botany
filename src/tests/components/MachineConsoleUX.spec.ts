import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, within } from '@testing-library/vue';
import { nextTick } from 'vue';
import ProductionPanel from '@/views/gui/ProductionPanel.vue';
import RecipeRoutes from '@/views/gui/RecipeRoutes.vue';
import MachineMenu from '@/views/gui/MachineMenu.vue';
import ServicePanel from '@/views/gui/ServicePanel.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { productionItem } from '@/models/machines/Production';
const site = {
  id: 'console-ux',
  blueprintId: 'replicator_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'console-test',
};
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  useBuildingStore().placedBuildings.push(site);
  const p = useProductionStore();
  p.ready = true;
  p.data.units[site.id] = {
    recipeId: 'refine_iron',
    stock: { regolith: 6, iron: 2 },
    progress: 9,
    batches: 2,
    status: 'Processing',
  };
  useMachineStore().openMachine(site.id, site.blueprintId);
});
function required<T>(value: T | null | undefined): T {
  if (value === null || value === undefined) throw new Error('Required fixture element missing');
  return value;
}
async function choose(view: ReturnType<typeof render>, value: string) {
  await fireEvent.click(view.getByRole('combobox', { name: 'Automatic recipe' }));
  await fireEvent.click(
    required(view.getAllByRole('option').find((el) => el.getAttribute('data-value') === value))
  );
}
it('shows committed progress while edits affect only draft routing until explicit save', async () => {
  const p = useProductionStore();
  const before = JSON.stringify(p.data);
  const view = render(ProductionPanel);
  expect(view.getByTestId('production-flow').textContent).toContain('Refine Iron');
  expect(
    view.getByRole('progressbar', { name: 'Powered cycle progress' }).getAttribute('aria-valuenow')
  ).toBe('9');
  await choose(view, 'craft_wire');
  await fireEvent.update(view.getByLabelText('Batches'), '4');
  expect(view.getByTestId('production-flow').textContent).toContain('Refine Iron');
  expect(view.getByTestId('recipe-routes').textContent).toContain('Draft routing');
  expect(JSON.stringify(p.data)).toBe(before);
  const save = vi.spyOn(p, 'configureProcessor').mockResolvedValue(true);
  await fireEvent.submit(
    required(view.getByRole('button', { name: 'Save batch order' }).closest('form'))
  );
  expect(save).toHaveBeenCalledWith(site.id, 'craft_wire', 4);
});
it('uses the same class-defined resource images in each aligned route row and preserves direction', async () => {
  const stock = { regolith: 3 };
  const view = render(RecipeRoutes, {
    props: { recipeId: 'refine_iron', stock, loads: { regolith: 2 } },
  });
  const rows = view.container.querySelectorAll('.route-row');
  expect(rows).toHaveLength(2);
  for (const row of rows) {
    const image = required(row.querySelector('img'));
    expect(image.getAttribute('src')).toBe(
      productionItem(required(row.getAttribute('data-resource'))).iconPath
    );
    expect(row.querySelectorAll('button').length).toBeGreaterThan(0);
  }
  await fireEvent.click(view.getByRole('button', { name: 'Feed 3 / 3 Regolith' }));
  await fireEvent.click(view.getByRole('button', { name: 'Send 1 Iron' }));
  await fireEvent.click(view.getByRole('button', { name: 'Load 2 Regolith' }));
  expect(view.emitted().route).toEqual([
    ['regolith', true],
    ['iron', false],
  ]);
  expect(view.emitted().load).toEqual([['regolith', 2]]);
  expect(stock).toEqual({ regolith: 3 });
  await view.rerender({ disabled: true });
  expect(
    (view.getByRole('button', { name: 'Load 2 Regolith' }) as HTMLButtonElement).disabled
  ).toBe(true);
});
it('routes through the existing world editor without configuring a processor or moving stock', async () => {
  const b = useBuildingStore(),
    p = useProductionStore();
  const route = vi.spyOn(b, 'enterWorldBuild').mockImplementation(() => undefined),
    save = vi.spyOn(p, 'configureProcessor');
  const before = JSON.stringify(p.data);
  const view = render(ProductionPanel);
  await fireEvent.click(view.getByRole('button', { name: 'Feed 6 / 3 Regolith' }));
  await fireEvent.click(view.getByRole('button', { name: 'Send 1 Iron' }));
  expect(route.mock.calls.map((c) => c[1])).toEqual([
    expect.objectContaining({ from: '', to: site.id, item: 'regolith' }),
    expect.objectContaining({ from: site.id, to: '', item: 'iron' }),
  ]);
  expect(save).not.toHaveBeenCalled();
  expect(JSON.stringify(p.data)).toBe(before);
});
it('retains local submission guards while background transactions are active and preserves zero-batch stop', async () => {
  const p = useProductionStore();
  p.pending = 1;
  let finish!: (v: boolean) => void;
  const save = vi.spyOn(p, 'configureProcessor').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = render(ProductionPanel);
  await fireEvent.update(view.getByLabelText('Batches'), '0');
  const button = view.getByRole('button', { name: 'Save batch order' }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  await fireEvent.submit(required(button.closest('form')));
  await fireEvent.submit(required(button.closest('form')));
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(site.id, 'refine_iron', 0);
  finish(true);
  await nextTick();
});
it('stops motion in standby and keeps supplementary production prose behind a local tooltip', async () => {
  const view = render(ProductionPanel);
  expect(view.getByTestId('production-flow').classList.contains('is-running')).toBe(true);
  useMachineStore().toggleMachineEnabled(site.id);
  await nextTick();
  expect(view.getByTestId('production-flow').classList.contains('is-running')).toBe(false);
  expect(view.queryByText(/Payment and output commit together/)).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Production order information' }));
  expect(view.getByRole('tooltip').textContent).toContain('Payment and output commit together');
});
it('dismisses full-console information before closing the console and uses item-class crafting images', async () => {
  const view = render(MachineMenu);
  await nextTick();
  expect(view.queryByRole('tooltip')).toBeNull();
  const button = view.getByRole('button', { name: 'Machine information' });
  await fireEvent.focus(button);
  expect(view.getByRole('tooltip')).toBeTruthy();
  await fireEvent.keyDown(button, { key: 'Escape', code: 'Escape' });
  expect(view.queryByRole('tooltip')).toBeNull();
  expect(useMachineStore().isOpen).toBe(true);
  expect(
    view.container.querySelectorAll('[data-testid^="machine-recipe-"] img[data-item-id]').length
  ).toBeGreaterThan(0);
  for (const image of view.container.querySelectorAll(
    '[data-testid^="machine-recipe-"] img[data-item-id]'
  ))
    expect(image.getAttribute('src')).toBe(
      productionItem(required(image.getAttribute('data-item-id'))).iconPath
    );
});
it('keeps repair actions and costs intact while using the Maintenance Kit item icon', async () => {
  const p = useProductionStore();
  p.data.units[site.id].condition = 70;
  const repair = vi.spyOn(p, 'repair').mockResolvedValue(true);
  const view = render(ServicePanel);
  const button = view.getByRole('button', { name: 'Repair +25 · 1 Maintenance Kit' });
  expect(button.querySelector('img')?.getAttribute('src')).toBe(
    productionItem('maintenance_kit').iconPath
  );
  await fireEvent.click(button);
  expect(repair).toHaveBeenCalledWith(site.id);
  expect(
    within(view.getByTestId('service-panel'))
      .getByRole('progressbar', { name: 'Machine condition' })
      .getAttribute('value')
  ).toBe('70');
});
