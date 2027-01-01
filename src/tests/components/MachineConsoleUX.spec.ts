import { freshStorage, failRecord } from '../persistence/gameStorage';
import { pioneerLandingReservations } from '@/models/starship/LandingPads';
import { useColonyStore } from '@/stores/colonyStore';
import { flushPromises } from '@vue/test-utils';
import ColonyPanel from '@/views/gui/ColonyPanel.vue';
import ProcessorOrders from '@/views/gui/ProcessorOrders.vue';
import { gameSaves } from '@/services/GameSaves';
import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, within } from '@testing-library/vue';
import { nextTick } from 'vue';
import ProductionPanel from '@/views/gui/ProductionPanel.vue';
import RecipeRoutes from '@/views/gui/RecipeRoutes.vue';
import { planInventoryAddition, useInventoryStore } from '@/stores/inventoryStore';
import WorldStation from '@/views/gui/WorldStation.vue';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import MachineMenu from '@/views/gui/MachineMenu.vue';
import ServicePanel from '@/views/gui/ServicePanel.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { productionItem } from '@/models/machines/Production';
freshStorage();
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
async function chooseTask(view: ReturnType<typeof render>, label: string) {
  await fireEvent.click(view.getByRole('combobox', { name: 'Building task' }));
  await fireEvent.click(
    within(view.getByRole('listbox', { name: 'Building task' })).getByRole('option', {
      name: label,
    })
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
  await choose(view, 'craft_wire');
  await fireEvent.click(view.getByRole('button', { name: 'Feed 2 / 2 Iron' }));
  await fireEvent.click(view.getByRole('button', { name: 'Send 3 Wire' }));
  expect(route.mock.calls.map((c) => c[1])).toEqual([
    expect.objectContaining({ from: '', to: site.id, item: 'iron' }),
    expect.objectContaining({ from: site.id, to: '', item: 'wire' }),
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
  await choose(view, 'craft_wire');
  await fireEvent.update(view.getByLabelText('Batches'), '0');
  const button = view.getByRole('button', { name: 'Save batch order' }) as HTMLButtonElement;
  expect(button.disabled).toBe(false);
  await fireEvent.submit(required(button.closest('form')));
  await fireEvent.submit(required(button.closest('form')));
  expect(save).toHaveBeenCalledTimes(1);
  expect(save).toHaveBeenCalledWith(site.id, 'craft_wire', 0);
  finish(true);
  await nextTick();
});
it('stops motion in standby and keeps supplementary production prose behind a local tooltip', async () => {
  const view = render(ProductionPanel);
  expect(view.getByTestId('production-flow').classList.contains('is-running')).toBe(true);
  await useMachineStore().toggleMachineEnabled(site.id);
  await nextTick();
  expect(view.getByTestId('production-flow').classList.contains('is-running')).toBe(false);
  expect(view.queryByText(/Payment and output commit together/)).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Production order information' }));
  expect(view.getByRole('tooltip').textContent).toContain('Payment and output commit together');
});
it('dismisses inspector information before closing and uses item-class manual crafting images', async () => {
  const view = render(MachineMenu);
  await nextTick();
  expect(view.getAllByTestId('building-inspector')).toHaveLength(1);
  const button = view.getByRole('button', { name: 'Routing information' });
  await fireEvent.focus(button);
  expect(view.getByRole('tooltip')).toBeTruthy();
  await fireEvent.keyDown(button, { key: 'Escape', code: 'Escape' });
  expect(view.queryByRole('tooltip')).toBeNull();
  expect(useMachineStore().isOpen).toBe(true);
  await chooseTask(view, 'Craft');
  const images = view
    .getByRole('region', { name: 'Craft catalog' })
    .querySelectorAll('img[data-item-id]');
  expect(images.length).toBeGreaterThan(0);
  for (const image of images)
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
    ['silicon', 2],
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
  expect(picker.getAttribute('data-value')).toBe('craft_silicon_wafer');
  expect(view.getByLabelText('Resource').getAttribute('data-value')).toBe('silicon');
  expect((view.getByLabelText('Quantity') as HTMLInputElement).value).toBe('2');
  const load = view.getByRole('button', { name: 'Load from inventory' });
  expect(load.compareDocumentPosition(picker) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const transfer = vi.spyOn(p, 'transfer').mockResolvedValue(true);
  await fireEvent.click(load);
  expect(transfer).toHaveBeenCalledWith(site.id, 'silicon', 2, 'deposit');
  expect(p.data.units[site.id]).toBeUndefined();
});

it('remembers explicit choices across views per unit, and yields to a new live order', async () => {
  const p = useProductionStore(),
    b = useBuildingStore(),
    machine = useMachineStore();
  const other = { ...site, id: 'other-unit' };
  b.placedBuildings.push(other);
  const view = render(ProductionPanel);
  await choose(view, 'craft_rotor_blade');
  machine.openMachine(other.id, other.blueprintId);
  await nextTick();
  expect(view.getByLabelText('Automatic recipe').getAttribute('data-value')).toBe('craft_wire');
  await choose(view, 'mix_concrete');
  await gameSaves().flush();
  view.unmount();
  const station = render(WorldStation, { props: { site } });
  expect(station.getByLabelText('Automatic recipe').getAttribute('data-value')).toBe(
    'craft_rotor_blade'
  );
  expect(station.getByTestId('production-flow').textContent).toContain('Smelt Iron Ore');
  station.unmount();
  p.data.units[site.id].recipeId = 'craft_silicon_wafer';
  machine.openMachine(site.id, site.blueprintId);
  const reopened = render(ProductionPanel);
  expect(reopened.getByLabelText('Automatic recipe').getAttribute('data-value')).toBe(
    'craft_silicon_wafer'
  );
});

it('preserves the automatic draft while switching manual work and live queue through the same inspector', async () => {
  const p = useProductionStore();
  const save = vi.spyOn(p, 'configureProcessor');
  const view = render(MachineMenu);
  await fireEvent.update(view.getByRole('spinbutton', { name: 'Batches' }), '7');
  await fireEvent.keyDown(view.getByRole('spinbutton', { name: 'Batches' }), { key: 'f' });
  expect(view.getByRole('combobox', { name: 'Building task' }).getAttribute('data-value')).toBe(
    'orders'
  );
  await fireEvent.keyDown(window, { key: 'f' });
  expect(view.getByRole('region', { name: 'Craft catalog' })).toBeTruthy();
  expect(save).not.toHaveBeenCalled();
  await chooseTask(view, 'Queue');
  expect(view.getByLabelText('Production orders').textContent).toContain('Smelt Iron Ore');
  await fireEvent.keyDown(window, { key: 'e' });
  expect((view.getByRole('spinbutton', { name: 'Batches' }) as HTMLInputElement).value).toBe('7');
  expect(p.data.units[site.id].progress).toBe(9);
  expect(save).not.toHaveBeenCalled();
});

it('uses configured machine keys and accessible arrow navigation on the canonical building tabs', async () => {
  const { useMachineControlsStore } = await import('@/stores/machineControlsStore');
  await useMachineControlsStore().assign('key', 'F', 'J');
  const view = render(MachineMenu);
  const task = view.getByRole('combobox', { name: 'Building task' });
  const shortcuts = task.getAttribute('aria-keyshortcuts')?.split(' ');
  expect(shortcuts).toContain('J');
  expect(shortcuts).not.toContain('F');
  expect(task.getAttribute('data-value')).toBe('orders');
  await fireEvent.keyDown(window, { key: 'f' });
  expect(task.getAttribute('data-value')).toBe('orders');
  await fireEvent.keyDown(window, { key: 'j', ctrlKey: true });
  expect(task.getAttribute('data-value')).toBe('orders');
  await fireEvent.keyDown(window, { key: 'j' });
  expect(task.getAttribute('data-value')).toBe('craft');
  expect(view.getByRole('region', { name: 'Craft catalog' })).toBeTruthy();
  const operate = view.getByRole('tab', { name: 'Operate' });
  await fireEvent.keyDown(operate, { key: 'ArrowRight' });
  expect(view.getByRole('tab', { name: 'Inventory' }).getAttribute('aria-selected')).toBe('true');
  expect(view.getAllByTestId('building-inspector')).toHaveLength(1);
});

// Exercise every inspector from the same initial machine. A growing catalog
// should not accumulate every earlier building and its reactive grid in one test.
const catalog = BuildRegistry.getAllBlueprints();
it('includes the full structure catalog in inspector coverage', () => {
  expect(catalog.length).toBeGreaterThanOrEqual(25);
  expect(catalog.some((bp) => bp.id === 'floodlight_01')).toBe(true);
});

it.each(catalog.map(({ id }) => id))(
  'gives %s a primary task and a single safe management surface',
  async (blueprintId) => {
    const view = render(MachineMenu);
    const machines = useMachineStore();
    const id = 'audit-' + blueprintId;
    useBuildingStore().placedBuildings.push({ ...site, id, blueprintId });
    machines.openMachine(id, blueprintId);
    await nextTick();
    expect(
      view.getByRole('tab', { name: 'Operate' }).getAttribute('aria-selected'),
      blueprintId
    ).toBe('true');
    expect(view.getAllByTestId('building-inspector')).toHaveLength(1);
    expect(view.queryByRole('button', { name: 'Confirm dismantling' }), blueprintId).toBeNull();
    await fireEvent.keyDown(window, { key: 'm', code: 'KeyM' });
    expect(view.getByLabelText('Building name'), blueprintId).toBeTruthy();
    expect(
      view.getAllByRole('button', { name: /^(Pause|Resume) building$/ }),
      blueprintId
    ).toHaveLength(1);
    expect(view.queryByTestId('machine-action-toggle-power'), blueprintId).toBeNull();
    await fireEvent.click(view.getByText('Recover and dismantle'));
    expect(view.getByTestId('salvage-preview').textContent, blueprintId).toContain(
      'No parts to recover'
    );
    expect(view.getByRole('button', { name: 'Dismantle' }), blueprintId).toBeTruthy();
    expect(within(view.getByLabelText('Building management')).getByRole('button', { name: 'Pack to move' }), blueprintId).toBeTruthy();
    await fireEvent.keyDown(window, { key: 'e', code: 'KeyE' });
    expect(view.queryByRole('button', { name: 'Confirm dismantling' }), blueprintId).toBeNull();
  }
);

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


it('keeps pack and dismantle confirmations exclusive and cancels back to both choices', async () => {
  const { default: BuildingManagePanel } = await import('@/views/gui/BuildingManagePanel.vue');
  const { useRecoveryStore } = await import('@/stores/recoveryStore');
  const p = useProductionStore();
  p.data.units[site.id] = { stock: {}, progress: 0, batches: 0 };
  const b = useBuildingStore();
  b.placedBuildings[0] = { ...site, paidMaterials: { Iron: 4, Wire: 2 } };
  const recovery = useRecoveryStore();
  const perform = vi.spyOn(recovery, 'recover').mockResolvedValue(false);
  const view = render(BuildingManagePanel, { props: { site: b.placedBuildings[0] } });
  await fireEvent.click(view.getByText('Recover and dismantle'));
  expect(view.getByTestId('salvage-preview').textContent).toContain('2 Iron');
  await fireEvent.click(view.getByRole('button', { name: 'Pack to move' }));
  expect(view.getByRole('button', { name: 'Pack kit' })).toBeTruthy();
  expect(view.queryByTestId('salvage-preview')).toBeNull();
  expect(view.queryByTestId('salvage-quote')).toBeNull();
  expect(view.queryByRole('button', { name: /Confirm dismantl/i })).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  expect(view.getByRole('button', { name: 'Pack to move' })).toBeTruthy();
  expect(view.getByRole('button', { name: 'Dismantle' })).toBeTruthy();
  expect(view.getByTestId('salvage-preview').textContent).toContain('2 Iron');
  expect(perform).not.toHaveBeenCalled();
  await fireEvent.click(view.getByRole('button', { name: 'Dismantle' }));
  expect(view.getByRole('button', { name: 'Confirm dismantle' })).toBeTruthy();
  expect(view.getByTestId('salvage-preview').textContent).toContain('2 Iron');
  expect(view.queryByRole('button', { name: 'Pack kit' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Pack to move' })).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: 'Cancel' }));
  expect(view.getByRole('button', { name: 'Pack to move' })).toBeTruthy();
  expect(view.getByRole('button', { name: 'Dismantle' })).toBeTruthy();
  expect(perform).not.toHaveBeenCalled();
  await fireEvent.click(view.getByRole('button', { name: 'Dismantle' }));
  await fireEvent.click(view.getByRole('button', { name: 'Confirm dismantle' }));
  expect(perform).toHaveBeenCalledWith(site.id, 'salvage');
  await fireEvent.click(await view.findByRole('button', { name: 'Pack to move' }));
  await fireEvent.click(view.getByRole('button', { name: 'Pack kit' }));
  expect(perform).toHaveBeenCalledWith(site.id, 'pack');
});

it('shows the recorded crafted kit recovery quote on the management surface', async () => {
  const { default: BuildingManagePanel } = await import('@/views/gui/BuildingManagePanel.vue');
  const wind = { ...site, blueprintId: 'wind_turbine_01', paidMaterials: { 'Wind Turbine Kit': 1 } };
  useBuildingStore().placedBuildings[0] = wind;
  const view = render(BuildingManagePanel, { props: { site: wind } });
  await fireEvent.click(view.getByText('Recover and dismantle'));
  expect(view.getByTestId('salvage-preview').textContent).toContain('1 Rotor Blade');
  expect(view.getByTestId('salvage-preview').textContent).toContain('1 Wire');
  expect(view.queryByTestId('salvage-quote')).toBeNull();
});

it('preserves fast paint reversals and consecutive bay choices while writes are pending', async () => {
  const machines = useMachineStore(),
    colony = useColonyStore();
  machines.openMachine('terr_a', 'terr_a');
  await colony.edit((d) => {
    d.paint = '#f1a33b';
  });
  const view = render(ColonyPanel, {
    global: {
      stubs: { AtmospherePanel: true, ResidentRoster: true, CrewRigs: true, HabitatPlan: true },
    },
  });
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocked = gameSaves().withCommand('inventory', () => gate);
  try {
    await fireEvent.click(view.getByRole('button', { name: 'Pearl' }));
    await fireEvent.click(view.getByRole('button', { name: 'Ochre' }));
    machines.openMachine('home', 'habitat_dome_01');
    await nextTick();
    await fireEvent.update(view.getByLabelText(/Bay 1/), '1');
    await fireEvent.update(view.getByLabelText(/Bay 3/), '3');
  } finally {
    release();
    await blocked;
  }
  await gameSaves().flush();
  expect(colony.data.paint).toBe('#f1a33b');
  expect(colony.data.layouts.home).toBe('1032');
});

it.each(['panel', 'station', 'orders'])(
  'restores the picker and reports a failed recipe preference in %s',
  async (pane) => {
    const view =
      pane === 'panel'
        ? render(ProductionPanel)
        : pane === 'station'
          ? render(WorldStation, { props: { site } })
          : render(ProcessorOrders, { props: { site } });
    const picker = () => view.getByRole('combobox', { name: 'Automatic recipe' });
    const original = picker().getAttribute('data-value');
    const quota = failRecord(
      'replicator:recipe:' + JSON.stringify([useInventoryStore().currentPlayerId, site.id])
    );
    try {
      await choose(view, 'craft_rotor_blade');
      expect(await view.findByText(/Recipe choice not saved/)).toBeTruthy();
      expect(picker().getAttribute('data-value')).toBe(original);
    } finally {
      quota.mockRestore();
    }
  }
);

it('keeps power failure feedback scoped to the original machine', async () => {
  const machine = useMachineStore();
  const fail = failRecord();
  await machine.executeAction('toggle-power');
  expect(machine.lastActionMessage).toMatch(/not saved/);
  fail.mockRestore();
  const pending = machine.executeAction('toggle-power');
  machine.openMachine('other', 'replicator_01');
  await pending;
  await flushPromises();
  expect(machine.lastActionMessage).toBeNull();
});

it.each(['panel', 'station', 'orders'])(
  'leaves unchanged %s recipe and quantity untouched before a delayed preference',
  async (pane) => {
    const view =
      pane === 'panel'
        ? render(ProductionPanel)
        : pane === 'station'
          ? render(WorldStation, { props: { site } })
          : render(ProcessorOrders, { props: { site } });
    const picker = () => view.getByRole('combobox', { name: 'Automatic recipe' });
    const original = picker().getAttribute('data-value')!;
    const before = useProductionStore().data.units[site.id];
    const edits = Array.from(
      view.container.querySelectorAll<HTMLInputElement>('input[type=number]')
    );
    for (const element of edits) if (!element.disabled) await fireEvent.update(element, '4');
    const values = edits.map((el) => el.value);
    const saves = vi.spyOn(await import('@/services/GameRecords'), 'saveRecord');
    try {
      await fireEvent.click(picker());
      await fireEvent.keyDown(picker(), { key: 'ArrowDown' });
      await fireEvent.keyDown(picker(), { key: 'Escape' });
      await choose(view, original);
      expect(saves).not.toHaveBeenCalled();
      expect(edits.map((el) => el.value)).toEqual(values);
      const { inventorySchema } = await import('@/services/GameSaves');
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const blocker = gameSaves()
        .database(inventorySchema)
        .transaction(() => gate);
      try {
        await choose(view, 'craft_rotor_blade');
        expect(picker().textContent).toContain('Saving…');
        expect(picker().querySelector('b')?.textContent).toMatch(/rotor/i);
        expect(saves).toHaveBeenCalledTimes(1);
        expect(useProductionStore().data.units[site.id]).toBe(before);
      } finally {
        release();
        await blocker;
        await gameSaves().flush();
      }
    } finally {
      saves.mockRestore();
    }
  }
);

it('distinguishes Pioneer occupancy from starter aid reserved elsewhere and notices release', async () => {
  const pad = { id: 'aid-pad', x: 0, y: 0, z: 0, available: true };
  const owner = 'pioneer-panel-test';
  useMachineStore().openMachine(pad.id, 'landing_pad_01');
  const colony = useColonyStore();
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    expect(pioneerLandingReservations.acquire(pad, owner, Date.now())).toBeTruthy();
    const view = render(ColonyPanel, { global: { stubs: { AtmospherePanel: true } } });
    const iron = view.getByRole('button', { name: 'iron' }) as HTMLButtonElement;
    expect(iron.disabled).toBe(true);
    expect(view.getByText(/Pioneer is using this landing pad/)).toBeTruthy();
    expect(view.queryByText(/reserved at another landing pad/)).toBeNull();
    pioneerLandingReservations.release(owner);
    vi.advanceTimersByTime(501);
    await nextTick();
    expect(iron.disabled).toBe(false);
    expect(view.queryByText(/Pioneer is using this landing pad/)).toBeNull();
    Object.assign(colony.data, { aidState: 'reserved', aidPadId: 'elsewhere' });
    await nextTick();
    expect(iron.disabled).toBe(true);
    expect(view.getByText(/reserved at another landing pad/)).toBeTruthy();
    view.unmount();
  } finally {
    pioneerLandingReservations.release(owner);
    vi.useRealTimers();
  }
});
