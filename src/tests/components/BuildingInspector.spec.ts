import '@/stores/terrainStore';
import '@testing-library/jest-dom';
import { beforeEach, afterEach, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import { nextTick } from 'vue';
import BuildingInspector from '@/views/gui/BuildingInspector.vue';
import WorldStation from '@/views/gui/WorldStation.vue';
import MachineMenu from '@/views/gui/MachineMenu.vue';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { requestMachineSection, machineSectionTarget } from '@/views/gui/hubNavigation';
const site = {
  id: 'inspector-b',
  blueprintId: 'replicator_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'test',
};
beforeEach(() => {
  setActivePinia(createPinia());
  useProductionStore().ready = true;
  useBuildingStore().placedBuildings = [site];
  machineSectionTarget.value = null;
});
afterEach(cleanup);
it('reuses one embedded order form, four explicit tabs and one common pause action', () => {
  const view = render(BuildingInspector, { props: { site } });
  expect(view.getAllByRole('tab')).toHaveLength(4);
  expect(view.getAllByRole('button', { name: 'Queue 1 batch' })).toHaveLength(1);
  expect(view.getAllByRole('button', { name: 'Pause building' })).toHaveLength(1);
  expect(view.queryByRole('button', { name: /Full console/ })).toBeNull();
  expect(view.queryByRole('button', { name: 'Move items' })).toBeNull();
  expect(useMachineStore().activeBuildingId).toBeNull();
});
it('retains an unsaved order and selected tab across background snapshots and host remounts', async () => {
  const state = useBuildingInspectorStore().session(site.id),
    p = useProductionStore();
  const first = render(BuildingInspector, { props: { site } });
  await fireEvent.update(first.getByRole('spinbutton', { name: 'Batches' }), '7');
  await fireEvent.click(first.getByRole('tab', { name: 'Connections' }));
  p.data = JSON.parse(JSON.stringify(p.data));
  await nextTick();
  expect(state.order.batches).toBe(7);
  expect(state.tab).toBe('connections');
  first.unmount();
  const second = render(BuildingInspector, { props: { site } });
  expect(second.getByRole('tab', { name: 'Connections' })).toHaveAttribute('aria-selected', 'true');
  await fireEvent.click(second.getByRole('tab', { name: 'Operate' }));
  expect(second.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(7);
});
it('uses roving keyboard tabs and consumes only matching legacy focus requests', async () => {
  const view = render(BuildingInspector, { props: { site } });
  const operate = view.getByRole('tab', { name: 'Operate' });
  await fireEvent.keyDown(operate, { key: 'End' });
  await nextTick();
  expect(view.getByRole('tab', { name: 'Manage' })).toHaveFocus();
  requestMachineSection('elsewhere', 'widget-crafting-station');
  await nextTick();
  expect(machineSectionTarget.value?.buildingId).toBe('elsewhere');
  requestMachineSection(site.id, 'widget-crafting-station');
  await nextTick();
  await nextTick();
  expect(useBuildingInspectorStore().session(site.id).operation).toBe('craft');
  expect(machineSectionTarget.value).toBeNull();
});
it('preserves legacy external WorldStation header and isolates saved order drafts between sites', async () => {
  const second = { ...site, id: 'inspector-b2' };
  useBuildingStore().placedBuildings.push(second);
  const view = render(WorldStation, { props: { site } });
  expect(view.getByRole('button', { name: /Full console/ })).toBeVisible();
  await fireEvent.update(view.getByRole('spinbutton', { name: 'Batches' }), '8');
  await view.rerender({ site: second });
  expect(view.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(1);
  await view.rerender({ site });
  expect(view.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(8);
});

it('mounts one hauler service controller and keeps charging priority stable across ticks', async () => {
  const rover = { ...site, id: 'inspector-rover', blueprintId: 'hauler_01' };
  const p = useProductionStore();
  useBuildingStore().placedBuildings = [rover];
  p.data.units[rover.id] = {
    stock: {},
    batches: 0,
    progress: 0,
    status: 'Charging',
    energyWh: 70,
    service: { padId: 'depot', phase: 'charging' },
  };
  const view = render(BuildingInspector, { props: { site: rover } });
  expect(view.getAllByTestId('service-panel')).toHaveLength(1);
  const service = view.getByTestId('service-panel');
  expect(
    service.compareDocumentPosition(view.getByTestId('station-inspector')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  delete p.data.units[rover.id].service;
  p.data = JSON.parse(JSON.stringify(p.data));
  await nextTick();
  expect(view.getAllByTestId('service-panel')).toHaveLength(1);
  expect(
    service.compareDocumentPosition(view.getByTestId('station-inspector')) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
});

it('follows queue promotion for clean orders and preserves a hand-edited draft', async () => {
  const p = useProductionStore();
  p.data.units[site.id] = { stock: {}, recipeId: 'craft_wire', batches: 2, progress: 0 };
  const view = render(WorldStation, { props: { site } });
  const state = useBuildingInspectorStore().session(site.id);
  p.data.units[site.id] = { stock: {}, recipeId: 'craft_silicon_wafer', batches: 4, progress: 0 };
  await nextTick();
  expect(state.order.recipe).toBe('craft_silicon_wafer');
  expect(state.order.batches).toBe(4);
  await fireEvent.update(view.getByRole('spinbutton', { name: 'Batches' }), '9');
  p.data.units[site.id] = { stock: {}, recipeId: 'craft_wire', batches: 1, progress: 0 };
  await nextTick();
  expect(state.order.recipe).toBe('craft_silicon_wafer');
  expect(state.order.batches).toBe(9);
});

it('routes rover service requests to the single actionable charging panel', async () => {
  const hauler = { ...site, id: 'inspector-d', blueprintId: 'hauler_01' };
  useBuildingStore().placedBuildings.push(hauler);
  requestMachineSection(hauler.id, 'service-panel');
  const view = render(BuildingInspector, { props: { site: hauler } });
  await nextTick();
  await nextTick();
  expect(view.getByRole('tab', { name: 'Operate' })).toHaveAttribute('aria-selected', 'true');
  expect(view.getByTestId('service-panel')).toBeVisible();
  expect(view.getAllByTestId('service-panel')).toHaveLength(1);
  expect(machineSectionTarget.value).toBeNull();
});

it('offers an unplanned dome its room editor in the drone after leaving the field inspector', async () => {
  const dome = { ...site, id: 'dome', blueprintId: 'habitat_dome_01' };
  useBuildingStore().placedBuildings.push(dome);
  const rooms = vi.fn();
  const view = render(BuildingInspector, {
    props: { site: dome, canConfigure: true, onRooms: rooms },
  });
  expect(view.getByRole('button', { name: 'Configure in 3D' })).toBeVisible();
  expect(view.queryByRole('button', { name: 'Arrange rooms' })).toBeNull();
  await view.rerender({ site: dome, spatial: true, canConfigure: false });
  await fireEvent.click(view.getByRole('button', { name: 'Arrange rooms' }));
  expect(rooms).toHaveBeenCalledOnce();
  await view.rerender({ site, spatial: true });
  expect(view.queryByRole('button', { name: 'Arrange rooms' })).toBeNull();
});

it('keeps one icon-only configure action beside Close on every tab without size controls', async () => {
  const configure = vi.fn();
  const ui = render(BuildingInspector, {
    props: { site, canConfigure: true, onConfigure: configure },
  });
  const button = ui.getByRole('button', { name: 'Configure in 3D' });
  expect(button.closest('.inspector-heading')).toBeTruthy();
  expect(button.textContent?.trim()).toBe('');
  expect(
    ui.queryByRole('button', {
      name: /Collapse building inspector|Expand building inspector|Shrink building inspector/,
    })
  ).toBeNull();
  await fireEvent.click(ui.getByRole('tab', { name: 'Inventory' }));
  await fireEvent.click(button);
  expect(configure).toHaveBeenCalledOnce();
  expect(ui.getByRole('tab', { name: 'Inventory' })).toHaveAttribute('aria-selected', 'true');
});

it('opens a replacement quarry from both the on-foot host and the shared 3D inspector', async () => {
  const original = { ...site, id: 'quarry-old', blueprintId: 'excavator_01' };
  const replacement = { ...original, id: 'quarry-new', replacesQuarryId: original.id };
  useBuildingStore().placedBuildings = [original, replacement];
  const machines = useMachineStore();
  machines.openMachine(original.id, original.blueprintId);
  const onFoot = render(MachineMenu);
  await fireEvent.click(onFoot.getByRole('tab', { name: 'Manage' }));
  await fireEvent.click(onFoot.getByTestId('quarry-next'));
  await nextTick();
  expect(machines.activeBuildingId).toBe(replacement.id);
  expect(machines.activeBlueprintId).toBe(replacement.blueprintId);
  await fireEvent.click(onFoot.getByRole('tab', { name: 'Manage' }));
  expect(onFoot.getByTestId('quarry-panel')).toBeVisible();
  onFoot.unmount();

  const world = render(BuildingInspector, { props: { site: original, spatial: true } });
  await fireEvent.click(world.getByRole('tab', { name: 'Manage' }));
  await fireEvent.click(world.getByTestId('quarry-next'));
  expect(world.emitted('console')).toEqual([[replacement.id]]);
});

it('keeps one Drive entry and pinned status above the scrolling quarry proposal', async () => {
  const original = { ...site, id: 'priority-old', blueprintId: 'excavator_01' };
  const replacement = { ...original, id: 'priority-new', replacesQuarryId: original.id };
  useBuildingStore().placedBuildings = [original, replacement];
  const view = render(BuildingInspector, { props: { site: original } });
  expect(view.getByTestId('quarry-panel')).not.toBeVisible();
  await fireEvent.click(view.getByRole('tab', { name: 'Manage' }));
  const quarry = view.getByTestId('quarry-panel');
  const drive = view.getByTestId('drive-terr-c');
  expect(drive.compareDocumentPosition(quarry) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(view.queryByTestId('arm-enter')).toBeNull();
  expect(view.getByTestId('terr-c-status').closest('.inspector-content')).toBeNull();
  expect(view.getByTestId('quarry-next')).toBeVisible();
});

it('uses one header task picker and preserves the draft when changing tasks or cancelling', async () => {
  const ui = render(BuildingInspector, { props: { site } });
  const session = useBuildingInspectorStore().session(site.id);
  const production = useProductionStore();
  const write = vi.spyOn(production, 'configureProcessor');
  await fireEvent.update(ui.getByRole('spinbutton', { name: 'Batches' }), '7');
  const picker = ui.getByRole('combobox', { name: 'Building task' });
  expect(picker.closest('.inspector-heading')).toBeTruthy();
  expect(ui.queryByRole('navigation', { name: 'Replicator tasks' })).toBeNull();
  await fireEvent.click(picker);
  await fireEvent.keyDown(picker, { key: 'Escape' });
  expect(session.operation).toBe('orders');
  await fireEvent.click(picker);
  await fireEvent.click(ui.getByRole('option', { name: 'Craft' }));
  expect(session.operation).toBe('craft');
  await fireEvent.click(picker);
  await fireEvent.click(ui.getByRole('option', { name: 'Orders' }));
  expect(ui.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(7);
  await fireEvent.click(picker);
  await fireEvent.click(ui.getByRole('option', { name: 'Orders' }));
  expect(session.order.batches).toBe(7);
  expect(write).not.toHaveBeenCalled();
});

it('keeps spatial site actions under Manage and retains the production draft', async () => {
  const ui = render(BuildingInspector, {
    props: { site },
    slots: { siteActions: '<button>Move</button>' },
  });
  const writes = vi.spyOn(useProductionStore(), 'configureProcessor');
  await fireEvent.update(ui.getByRole('spinbutton', { name: 'Batches' }), '7');
  expect(ui.queryByRole('button', { name: 'Move' })).toBeNull();
  await fireEvent.click(ui.getByRole('tab', { name: 'Manage' }));
  expect(ui.getByRole('button', { name: 'Move' })).toBeVisible();
  await fireEvent.click(ui.getByRole('tab', { name: 'Operate' }));
  expect(ui.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(7);
  expect(writes).not.toHaveBeenCalled();
});

it('reuses the task picker for restocking without writing or losing an order draft', async () => {
  const ui = render(BuildingInspector, { props: { site } });
  const session = useBuildingInspectorStore().session(site.id);
  const production = useProductionStore();
  const before = JSON.stringify(production.data);
  await fireEvent.update(ui.getByRole('spinbutton', { name: 'Batches' }), '7');
  await fireEvent.click(ui.getByRole('combobox', { name: 'Building task' }));
  await fireEvent.click(ui.getByRole('option', { name: 'Restock' }));
  expect(session.stockMode).toBe(true);
  expect(ui.getByTestId('storage-goal')).toHaveTextContent('Build a Storage Zone');
  expect(ui.queryByRole('button', { name: 'Batch orders' })).toBeNull();
  await fireEvent.click(ui.getByRole('tab', { name: 'Inventory' }));
  await fireEvent.click(ui.getByRole('tab', { name: 'Operate' }));
  const task = ui.getByRole('combobox', { name: 'Building task' });
  expect(task).toHaveAttribute('data-value', 'stock');
  await fireEvent.click(task);
  await fireEvent.keyDown(task, { key: 'Escape' });
  expect(session.stockMode).toBe(true);
  await fireEvent.click(task);
  await fireEvent.click(ui.getByRole('option', { name: 'Restock' }));
  expect(session.stockMode).toBe(true);
  await fireEvent.click(task);
  await fireEvent.click(ui.getByRole('option', { name: 'Orders' }));
  expect(ui.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(7);
  expect(JSON.stringify(production.data)).toBe(before);
});

it.each(['keyboard', 'queue', 'request'])(
  'returns from Restock through explicit %s Orders entry without a write',
  async (entry) => {
    const production = useProductionStore();
    production.data.units[site.id] = {
      stock: {},
      batches: 0,
      progress: 0,
      status: 'Select recipe and batches',
    };
    const ui = render(BuildingInspector, { props: { site } });
    const session = useBuildingInspectorStore().session(site.id);
    const before = JSON.stringify(production.data);
    const writes = vi.spyOn(production, 'transact');
    await fireEvent.update(ui.getByRole('spinbutton', { name: 'Batches' }), '7');
    await fireEvent.click(ui.getByRole('combobox', { name: 'Building task' }));
    await fireEvent.click(ui.getByRole('option', { name: 'Restock' }));
    expect(session.stockMode).toBe(true);
    expect(ui.queryByText('Select recipe and batches')).toBeNull();
    if (entry === 'keyboard') {
      await fireEvent.keyDown(ui.getByRole('combobox', { name: 'Building task' }), {
        key: 'e',
        code: 'KeyE',
      });
      expect(session.stockMode).toBe(true);
      await fireEvent.keyDown(window, { key: 'e', code: 'KeyE' });
    } else if (entry === 'queue') {
      await fireEvent.click(ui.getByRole('combobox', { name: 'Building task' }));
      await fireEvent.click(ui.getByRole('option', { name: 'Queue' }));
      await fireEvent.click(ui.getByRole('button', { name: 'Choose a recipe' }));
    } else {
      requestMachineSection(site.id, 'production-panel');
      await nextTick();
      await nextTick();
    }
    expect(session.stockMode).toBe(false);
    expect(ui.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(7);
    expect(JSON.stringify(production.data)).toBe(before);
    expect(writes).not.toHaveBeenCalled();
  }
);

it('opens Orders only after explicitly accepting a suggested one-batch draft from Restock', async () => {
  const production = useProductionStore();
  const ui = render(BuildingInspector, { props: { site } });
  const session = useBuildingInspectorStore().session(site.id);
  session.order.recipe = 'craft_silicon_wafer';
  const before = JSON.stringify(production.data);
  const writes = vi.spyOn(production, 'transact');
  await fireEvent.update(ui.getByRole('spinbutton', { name: 'Batches' }), '7');
  await fireEvent.click(ui.getByRole('combobox', { name: 'Building task' }));
  await fireEvent.click(ui.getByRole('option', { name: 'Restock' }));
  session.suggestedOrder = 'craft_wire';
  await nextTick();
  expect(session.order.batches).toBe(7);
  expect(session.stockMode).toBe(true);
  await fireEvent.click(ui.getByRole('button', { name: /Draft 1/ }));
  expect(session.stockMode).toBe(false);
  expect(ui.getByRole('spinbutton', { name: 'Batches' })).toHaveValue(1);
  expect(session.order.recipe).toBe('craft_wire');
  expect(JSON.stringify(production.data)).toBe(before);
  expect(writes).not.toHaveBeenCalled();
});

it('sets local shifts in Manage and keeps a separate master switch', async () => {
  const buildings = useBuildingStore();
  const save = vi.spyOn(buildings, 'configureActiveHours').mockImplementation(async (id, hours) => {
    buildings.sitesById.get(id)!.activeHours = hours;
    return true;
  });
  buildings.placedBuildings = [{ ...site }];
  const view = render(BuildingInspector, { props: { site: buildings.placedBuildings[0] } });
  await fireEvent.click(view.getByRole('tab', { name: 'Manage' }));
  const schedule = view.getByRole('switch', { name: 'Schedule active hours' });
  expect(schedule).toHaveAttribute('aria-checked', 'false');
  await fireEvent.click(schedule);
  expect(save).toHaveBeenCalledWith(site.id, { startHour: 6, endHour: 18 });
  await fireEvent.click(view.getByRole('combobox', { name: 'Start' }));
  await fireEvent.click(view.getByRole('option', { name: '20:00' }));
  expect(save).toHaveBeenLastCalledWith(site.id, { startHour: 20, endHour: 18 });
  expect(view.getByText(/Overnight/)).toBeVisible();
  expect(view.getByRole('button', { name: 'Pause building' })).toBeVisible();
  await fireEvent.click(schedule);
  expect(save).toHaveBeenLastCalledWith(site.id, undefined);
  expect(view.queryByRole('combobox', { name: 'Start' })).toBeNull();
  save.mockRestore();
});

it('aims floodlights in Operate and keeps shared nighttime schedules in Manage', async () => {
  const buildings = useBuildingStore();
  const post = { ...site, id: 'pole', blueprintId: 'floodlight_01' };
  buildings.placedBuildings = [post];
  const shift = vi.spyOn(buildings, 'configureActiveHours').mockResolvedValue(true);
  const apply = vi.spyOn(buildings, 'configureFloodlight').mockResolvedValue(true);
  const view = render(BuildingInspector, { props: { site: post } });
  const settings = view.getByRole('group', { name: 'Floodlight settings' });
  expect(settings).toBeVisible();
  expect(view.queryByText('Auto dims in daylight.')).toBeNull();
  expect(view.getByText('Dusk to dawn and in heavy dust')).toBeVisible();
  expect(view.queryByRole('switch', { name: 'Schedule active hours' })).toBeNull();
  await fireEvent.click(view.getByRole('tab', { name: 'Manage' }));
  expect(settings).not.toBeVisible();
  expect(view.queryByRole('group', { name: 'Floodlight settings' })).toBeNull();
  await fireEvent.click(view.getByRole('switch', { name: 'Schedule active hours' }));
  expect(shift).toHaveBeenCalledWith('pole', { startHour: 18, endHour: 6 });
  await fireEvent.click(view.getByRole('tab', { name: 'Operate' }));
  await fireEvent.click(view.getByRole('button', { name: 'Ice blue' }));
  expect(apply).toHaveBeenCalledWith('pole', expect.objectContaining({ color: '#65d6ff' }));
  const slider = view.getByRole('slider', { name: 'Brightness' });
  await fireEvent.input(slider, { target: { value: '45' } });
  expect(apply).toHaveBeenCalledTimes(1);
  await fireEvent.change(slider);
  expect(apply).toHaveBeenLastCalledWith('pole', expect.objectContaining({ strength: 0.45 }));
  shift.mockRestore();
  apply.mockRestore();
});

it('warns before taking beds offline and starts a new housing schedule with 24-hour coverage', async () => {
  const buildings = useBuildingStore();
  const home = { ...site, id: 'home', blueprintId: 'habitat_dome_01' };
  buildings.placedBuildings = [home];
  const save = vi.spyOn(buildings, 'configureActiveHours').mockResolvedValue(true);
  const view = render(BuildingInspector, { props: { site: home } });
  await fireEvent.click(view.getByRole('tab', { name: 'Manage' }));
  expect(view.getByText(/can cause evacuation/)).toBeVisible();
  await fireEvent.click(view.getByRole('switch', { name: 'Schedule active hours' }));
  expect(save).toHaveBeenCalledWith('home', { startHour: 0, endHour: 0 });
  save.mockRestore();
});

it('shows delivery state instead of asking for another food belt', async () => {
  const market = { ...site, blueprintId: 'grocery_01' };
  const source = { ...site, id: 'depot', blueprintId: 'storage_depot_01' };
  useBuildingStore().placedBuildings = [market, source];
  const production = useProductionStore();
  const view = render(BuildingInspector, { props: { site: market } });
  expect(view.getByText('Load food or connect a belt')).toBeVisible();
  production.data.lines = [
    {
      id: 'line',
      kind: 'belt',
      from: source.id,
      to: market.id,
      bends: [],
      item: 'food',
      reserve: 0,
      fast: false,
      sections: 1,
      progress: 0,
      paused: false,
    },
  ];
  await nextTick();
  expect(view.getByText('Waiting for food')).toBeVisible();
  production.data.lines[0].paused = true;
  await nextTick();
  expect(view.getByText('Food belt paused')).toBeVisible();
  Object.assign(production.data.lines[0], { paused: false, auto: true, item: '' });
  await nextTick();
  expect(view.getByText('Waiting for food')).toBeVisible();
});

it.each(['replicator_01', 'refinery_01'])(
  'keeps one shared recovery action for an embedded paused %s queue',
  async (blueprintId) => {
    const target = { ...site, blueprintId };
    useBuildingStore().placedBuildings = [target];
    useColonyStore().data.disabled[target.id] = true;
    useBuildingInspectorStore().chooseOperation(target.id, 'queue');
    const power = vi.spyOn(useMachineStore(), 'toggleMachineEnabled').mockResolvedValue(true);
    const view = render(BuildingInspector, { props: { site: target } });
    expect(view.queryByRole('button', { name: 'Power on' })).toBeNull();
    const recovery = view.getAllByRole('button', { name: 'Resume building' });
    expect(recovery).toHaveLength(1);
    expect(recovery[0]).not.toBeDisabled();
    await fireEvent.click(recovery[0]);
    expect(power).toHaveBeenCalledExactlyOnceWith(target.id);
  }
);
