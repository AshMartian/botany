import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, within } from '@testing-library/vue';
import { nextTick } from 'vue';
import ProductionPanel from '@/views/gui/ProductionPanel.vue';
import RecipeRoutes from '@/views/gui/RecipeRoutes.vue';
import { planInventoryAddition, useInventoryStore } from '@/stores/inventoryStore';
import WorldStation from '@/views/gui/WorldStation.vue';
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
    recipeId: 'refine_iron_ore',
    stock: { iron_ore: 6, iron: 2 },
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
  expect(view.getByTestId('production-flow').textContent).toContain('Smelt Iron Ore');
  expect(
    view.getByRole('progressbar', { name: 'Powered cycle progress' }).getAttribute('aria-valuenow')
  ).toBe('9');
  await choose(view, 'craft_wire');
  await fireEvent.update(view.getByLabelText('Batches'), '4');
  expect(view.getByTestId('production-flow').textContent).toContain('Smelt Iron Ore');
  expect(view.getByTestId('recipe-routes').textContent).toContain('Draft routing');
  expect(JSON.stringify(p.data)).toBe(before);
  const save = vi.spyOn(p, 'configureProcessor').mockResolvedValue(true);
  await fireEvent.submit(
    required(view.getByRole('button', { name: 'Save batch order' }).closest('form'))
  );
  expect(save).toHaveBeenCalledWith(site.id, 'craft_wire', 4);
});
it('uses the same class-defined resource images in each aligned route row and preserves direction', async () => {
  const stock = { iron_ore: 3 };
  const view = render(RecipeRoutes, {
    props: { recipeId: 'refine_iron_ore', stock, loads: { iron_ore: 2 } },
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
  await fireEvent.click(view.getByRole('button', { name: 'Feed 3 / 2 Iron Ore' }));
  await fireEvent.click(view.getByRole('button', { name: 'Send 1 Iron' }));
  await fireEvent.click(view.getByRole('button', { name: 'Load 2 Iron Ore' }));
  expect(view.emitted().route).toEqual([
    ['iron_ore', true],
    ['iron', false],
  ]);
  expect(view.emitted().load).toEqual([['iron_ore', 2]]);
  expect(stock).toEqual({ iron_ore: 3 });
  await view.rerender({ disabled: true });
  expect(
    (view.getByRole('button', { name: 'Load 2 Iron Ore' }) as HTMLButtonElement).disabled
  ).toBe(true);
});
it('routes through the existing world editor without configuring a processor or moving stock', async () => {
  const b = useBuildingStore(),
    p = useProductionStore();
  const route = vi.spyOn(b, 'enterWorldBuild').mockImplementation(() => undefined),
    save = vi.spyOn(p, 'configureProcessor');
  const before = JSON.stringify(p.data);
  const view = render(ProductionPanel);
  await fireEvent.click(view.getByRole('button', { name: 'Feed 6 / 2 Iron Ore' }));
  await fireEvent.click(view.getByRole('button', { name: 'Send 1 Iron' }));
  expect(route.mock.calls.map((c) => c[1])).toEqual([
    expect.objectContaining({ from: '', to: site.id, item: 'iron_ore' }),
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
  expect(save).toHaveBeenCalledWith(site.id, 'refine_iron_ore', 0);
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
  await fireEvent.click(view.getByRole('tab', { name: 'Craft' }));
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

it('starts with the first complete carried recipe, with manual loading before automation', async () => {
  const p = useProductionStore(),
    pack = useInventoryStore();
  delete p.data.units[site.id];
  for (const [item, q] of [
    ['regolith', 6],
    ['iron_ore', 1],
    ['silica_ore', 2],
  ] as const)
    pack.items = planInventoryAddition(
      pack.items,
      productionItem(item, q),
      pack.maxInventorySize
    ).items;
  const view = render(ProductionPanel);
  const picker = view.getByRole('combobox', { name: 'Automatic recipe' });
  expect(picker.getAttribute('data-value')).toBe('refine_silica_ore');
  expect(view.getByLabelText('Resource').getAttribute('data-value')).toBe('silica_ore');
  expect((view.getByLabelText('Quantity') as HTMLInputElement).value).toBe('2');
  const load = view.getByRole('button', { name: 'Load from inventory' });
  expect(load.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const transfer = vi.spyOn(p, 'transfer').mockResolvedValue(true);
  await fireEvent.click(load);
  expect(transfer).toHaveBeenCalledWith(site.id, 'silica_ore', 2, 'deposit');
  expect(p.data.units[site.id]).toBeUndefined();
});

it('remembers explicit choices across views per unit, and yields to a new live order', async () => {
  const p = useProductionStore(),
    b = useBuildingStore(),
    machine = useMachineStore();
  const other = { ...site, id: 'other-unit' };
  b.placedBuildings.push(other);
  const view = render(ProductionPanel);
  await choose(view, 'craft_wire');
  machine.openMachine(other.id, other.blueprintId);
  await nextTick();
  expect(view.getByLabelText('Automatic recipe').getAttribute('data-value')).toBe(
    'refine_iron_ore'
  );
  await choose(view, 'mix_concrete');
  view.unmount();
  const station = render(WorldStation, { props: { site } });
  expect(station.getByLabelText('Automatic recipe').getAttribute('data-value')).toBe('craft_wire');
  expect(station.getByTestId('production-flow').textContent).toContain('Smelt Iron Ore');
  station.unmount();
  p.data.units[site.id].recipeId = 'refine_silica_ore';
  machine.openMachine(site.id, site.blueprintId);
  const reopened = render(ProductionPanel);
  expect(reopened.getByLabelText('Automatic recipe').getAttribute('data-value')).toBe(
    'refine_silica_ore'
  );
});

it('uses scoped shortcuts, preserves the automation draft and keeps new orders separate from live work', async () => {
  const p = useProductionStore();
  const add = vi.spyOn(p, 'configureProcessor').mockResolvedValue(true);
  const view = render(MachineMenu);
  const key = (key: string) => fireEvent.keyDown(window, { key });
  await fireEvent.update(view.getByLabelText('Batches'), '7');
  await fireEvent.keyDown(view.getByLabelText('Batches'), { key: 'f' });
  expect(view.getByRole('tab', { name: 'Automation' }).getAttribute('aria-selected')).toBe('true');
  await key('f');
  expect(view.getByRole('tab', { name: 'Craft' }).getAttribute('aria-selected')).toBe('true');
  await key('r');
  await fireEvent.update(view.getByLabelText('Bulk cycles'), '8');
  await fireEvent.click(view.getByRole('button', { name: 'Queue Refine Silica Ore ×8' }));
  expect(add).toHaveBeenCalledWith(site.id, 'refine_silica_ore', 8, 'append');
  await key('e');
  expect((view.getByLabelText('Batches') as HTMLInputElement).value).toBe('7');
  expect(view.getByTestId('replicator-queue').title).toContain('Smelt Iron Ore');
  await fireEvent.keyDown(view.getByLabelText('Batches'), { key: 'q' });
  expect(view.getByRole('tab', { name: 'Automation' }).getAttribute('aria-selected')).toBe('true');
  await key('q');
  expect(view.getByRole('tab', { name: 'Queue' }).getAttribute('aria-selected')).toBe('true');
  expect(view.getByLabelText('Production orders').textContent).toContain('Smelt Iron Ore');
  expect(view.getByTestId('replicator-queue').textContent).toContain('ETA 31s');
  await key('e');
  expect((view.getByLabelText('Batches') as HTMLInputElement).value).toBe('7');
  expect(p.data.units[site.id].progress).toBe(9);
});

it('uses the configured machine keys for the same actions as the tabs', async () => {
  const { useMachineControlsStore } = await import('@/stores/machineControlsStore');
  const controls = useMachineControlsStore();
  controls.assign('key', 'F', 'J');
  const view = render(MachineMenu);
  const craft = view.getByRole('tab', { name: 'Craft' });
  expect(craft.getAttribute('aria-keyshortcuts')).toBe('J');
  await fireEvent.keyDown(window, { key: 'f' });
  expect(craft.getAttribute('aria-selected')).toBe('false');
  await fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
  expect(craft.getAttribute('aria-selected')).toBe('false');
  await fireEvent.keyDown(window, { key: 'j' });
  expect(craft.getAttribute('aria-selected')).toBe('true');
  await fireEvent.keyDown(craft, { key: 'ArrowRight' });
  expect(view.getByRole('tab', { name: 'Automation' }).getAttribute('aria-selected')).toBe('true');
});

it('gives every catalog structure a primary task and a single safe management surface', async () => {
  const { BuildRegistry } = await import('@/models/building/BuildRegistry');
  const catalog = BuildRegistry.getAllBlueprints();
  expect(catalog.length).toBeGreaterThanOrEqual(25);
  const view = render(MachineMenu);
  const machines = useMachineStore();
  for (const blueprint of catalog) {
    const id = 'audit-' + blueprint.id;
    useBuildingStore().placedBuildings.push({ ...site, id, blueprintId: blueprint.id });
    machines.openMachine(id, blueprint.id);
    await nextTick();
    expect(
      view
        .getByTestId('machine-menu-overlay')
        .querySelector('#machine-automation')
        ?.getAttribute('aria-selected'),
      blueprint.id
    ).toBe('true');
    expect(view.queryByTestId('machine-action-dismantle'), blueprint.id).toBeNull();
    await fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    expect(view.getByLabelText('Building name'), blueprint.id).toBeTruthy();
    expect(view.queryAllByTestId('status-power-toggle'), blueprint.id).toHaveLength(1);
    expect(view.queryByTestId('machine-action-toggle-power'), blueprint.id).toBeNull();
    expect(view.getByTestId('machine-action-dismantle'), blueprint.id).toBeTruthy();
    await fireEvent.keyDown(window, { key: 'e', code: 'KeyE' });
    expect(view.queryByTestId('machine-action-dismantle'), blueprint.id).toBeNull();
  }
}, 20000);

it('blocks a retired order without forecasting water that it can no longer make', async () => {
  const { describeQueue } = await import('@/views/gui/replicatorQueue');
  const queue = describeQueue(
    {
      recipeId: 'extract_water',
      stock: { regolith: 3 },
      progress: 0,
      batches: 1,
      upcoming: [{ recipeId: 'mix_concrete', batches: 1 }],
    },
    true,
    1,
    1
  );
  expect(queue.rows[0].state).toBe('Blocked');
  expect(queue.rows[0].issue).toBe('Recipe unavailable');
  expect(queue.rows[1].issue).toContain('Water');
});
