import { savedRecord } from '@/services/GameRecords';
import '@/stores/terrainStore';
import { AutomationRegistry, type AutomationConveyorPort } from '@/models/machines/AutomationSDK';
import { StorageAutomation } from '@/models/machines/MachineAutomation';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { Vector3 } from '@babylonjs/core';
import WorldFlow from '@/views/gui/WorldFlow.vue';
import MachineControls from '@/views/gui/MachineControls.vue';
import SitePlanner from '@/views/gui/SitePlanner.vue';
import WorldManager from '@/models/terrain/WorldManager';
import { productionItem } from '@/models/machines/Production';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineControlsStore } from '@/stores/machineControlsStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { useSitePlanStore } from '@/stores/sitePlanStore';

const site = (id: string, blueprintId: string, x: number) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  globalPosition: { x, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'utility-picker',
});
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        return undefined;
      }
      disconnect() {
        return undefined;
      }
    }
  );
  vi.spyOn(WorldManager, 'getGlobalPlayerPosition').mockReturnValue(Vector3.Zero());
  vi.spyOn(WorldManager, 'getSpatialOrigin').mockReturnValue({ x: 0, z: 0, chart: 'raster' });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
async function choose(view: ReturnType<typeof render>, label: string, value: string) {
  await fireEvent.click(view.getByRole('combobox', { name: label }));
  const option = view.getAllByRole('option').find((o) => o.getAttribute('data-value') === value);
  if (!option) throw Error('Missing ' + label + ' option ' + value);
  await fireEvent.click(option);
}
it('opens flow choices without changing authority and frames a station only after keyboard selection', async () => {
  const source = site('source', 'storage_depot_01', 0),
    target = site('target', 'replicator_01', 8),
    production = useProductionStore(),
    colony = useColonyStore();
  production.ready = true;
  production.data.units.source = { stock: { iron: 3 }, batches: 0, progress: 0 };
  colony.data.names = { source: 'Source Zone', target: 'Workshop' };
  vi.spyOn(useMachineGlanceStore(), 'network', 'get').mockReturnValue({
    machines: new Map([
      ['source', { state: 'ready', label: 'Stored', detail: '3 Iron' }],
      ['target', { state: 'blocked', label: 'Waiting for input', detail: 'Deliver material' }],
    ]),
    lines: new Map(),
    water: () => 0,
  });
  const before = JSON.stringify({ production: production.data, colony: colony.data });
  const view = render(WorldFlow, {
    props: { sites: [source, target], selected: '', revision: 0, project: () => ({}) },
  });
  await fireEvent.click(view.getByTestId('world-flow'));
  const control = view.getByRole('combobox', { name: 'Find machine or route' });
  await fireEvent.keyDown(control, { key: 'ArrowDown' });
  expect(view.getByRole('option', { name: /Workshop/ }).querySelector('.build-icon')).toBeTruthy();
  await fireEvent.keyDown(control, { key: 'Escape' });
  expect(view.emitted().frame).toBeUndefined();
  await fireEvent.keyDown(control, { key: 'ArrowDown' });
  await fireEvent.keyDown(control, { key: 'End' });
  await fireEvent.keyDown(control, { key: 'Enter' });
  expect(control.getAttribute('data-value')).toBe('target');
  expect(view.emitted().frame).toEqual([[target.position, 27]]);
  expect(JSON.stringify({ production: production.data, colony: colony.data })).toBe(before);
});
it('changes a controller binding only after selection, preserving shortcut swaps and game-key isolation', async () => {
  const controls = useMachineControlsStore(),
    assign = vi.spyOn(controls, 'assign'),
    view = render(MachineControls),
    control = view.getByRole('combobox', { name: 'Quick action key' }),
    before = JSON.stringify(controls.bindings),
    gameKey = vi.fn();
  window.addEventListener('keydown', gameKey);
  try {
    await fireEvent.keyDown(control, { key: 'ArrowDown' });
    await fireEvent.keyDown(control, { key: 'Escape' });
    expect(assign).not.toHaveBeenCalled();
    expect(savedRecord('terraform.machine-controls.v1')).toBeUndefined();
    expect(JSON.stringify(controls.bindings)).toBe(before);
    await fireEvent.keyDown(control, { key: 'ArrowDown' });
    const search = view.getByRole('searchbox', { name: 'Search Keyboard' });
    await fireEvent.update(search, 'F');
    await fireEvent.keyDown(search, { key: 'End' });
    await fireEvent.keyDown(search, { key: 'Enter' });
    expect(assign).toHaveBeenCalledExactlyOnceWith('key', 'E', 'F');
    expect(controls.bindings.key).toMatchObject({ E: 'F', F: 'E' });
    expect(gameKey).not.toHaveBeenCalled();
    const triggers = view.getAllByRole('combobox');
    expect(
      triggers.map((el) => el.querySelector('.input-binding-hint')?.getAttribute('data-button'))
    ).toEqual(['E', 'RT', 'F', 'X', 'Q', 'Y']);
    expect(view.container.textContent?.match(/Saving…/g) ?? []).toHaveLength(1);
    expect(document.activeElement).toBe(control);
    // The shared picker stays busy until the shortcut swap commits.
    await vi.waitFor(() => expect(controls.saving).toBe(0));
    expect(savedRecord('terraform.machine-controls.v1').key).toMatchObject({ E: 'F', F: 'E' });
    await choose(view, 'Toggle standby gamepad', 'RB');
    expect(controls.bindings.pad.Power).toBe('RB');
    const mapped = view.getByRole('combobox', { name: 'Toggle standby gamepad' });
    expect(mapped.querySelector('.input-binding-hint')?.getAttribute('data-button')).toBe('RB');
    expect(mapped.getAttribute('aria-description')).toBe('RB');
  } finally {
    window.removeEventListener('keydown', gameKey);
  }
});
it('keeps endpoint/cargo/rate choices as a draft, bounds reserve and commits their exact typed values explicitly', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    plan = useSitePlanStore(),
    materials = useMaterialStore();
  buildings.placedBuildings = [
    site('source', 'storage_depot_01', 0),
    site('target', 'replicator_01', 8),
  ];
  production.ready = true;
  plan.focusId = 'source';
  plan.belt = { item: 'regolith', inbound: false };
  vi.spyOn(materials, 'center').mockReturnValue({ x: 0, y: 0, z: 0 });
  vi.spyOn(materials, 'canFund').mockReturnValue(true);
  vi.spyOn(materials, 'count').mockReturnValue(100);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  const commit = vi.spyOn(plan, 'commitConveyor').mockResolvedValue(false),
    before = JSON.stringify(production.data),
    view = render(SitePlanner);
  await fireEvent.click(view.getByRole('button', { name: 'Belt settings' }));
  for (const label of ['A · From', 'B · To', 'Cargo', 'Rate']) {
    const control = view.getByRole('combobox', { name: label });
    await fireEvent.click(control);
    await fireEvent.keyDown(control, { key: 'Escape' });
  }
  expect(commit).not.toHaveBeenCalled();
  await choose(view, 'B · To', 'target');
  await choose(view, 'Cargo', 'iron');
  const cargo = view.getByRole('combobox', { name: 'Cargo' });
  expect(cargo.querySelector('img')?.getAttribute('src')).toBe(productionItem('iron').iconPath);
  const rate = view.getByRole('combobox', { name: 'Rate' });
  await fireEvent.keyDown(rate, { key: 'ArrowDown' });
  await fireEvent.keyDown(rate, { key: 'End' });
  await fireEvent.keyDown(rate, { key: 'Enter' });
  for (let i = 0; i < 3; i++)
    await fireEvent.click(view.getByRole('button', { name: 'Increase Keep at A by 100' }));
  expect((view.getByLabelText('Keep at A') as HTMLInputElement).value).toBe('240');
  expect(commit).not.toHaveBeenCalled();
  expect(JSON.stringify(production.data)).toBe(before);
  await fireEvent.click(view.getByRole('button', { name: 'Connect ports' }));
  expect(commit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      from: { site: 'source', port: 'buffer' },
      to: { site: 'target', port: 'buffer' },
      expected: undefined,
      item: 'iron',
      auto: false,
      fast: true,
      reserve: 240,
    })
  );
});

it('changing the source clears old bends and the matching destination without saving the route', async () => {
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    plan = useSitePlanStore(),
    materials = useMaterialStore();
  buildings.placedBuildings = [
    site('source', 'storage_depot_01', 0),
    site('target', 'replicator_01', 8),
  ];
  production.ready = true;
  plan.incoming = {
    editId: '',
    draft: {
      kind: 'belt',
      from: 'source',
      to: 'target',
      item: 'iron',
      bends: [{ x: 3, z: 3 }],
      reserve: 0,
      fast: false,
    },
  };
  vi.spyOn(materials, 'center').mockReturnValue({ x: 0, y: 0, z: 0 });
  vi.spyOn(materials, 'canFund').mockReturnValue(true);
  vi.spyOn(materials, 'count').mockReturnValue(100);
  vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
  const commit = vi.spyOn(plan, 'commitConveyor').mockResolvedValue(false),
    view = render(SitePlanner);
  await choose(view, 'A · From', 'target');
  expect(view.getByRole('combobox', { name: 'B · To' }).getAttribute('data-value')).toBe('');
  expect((view.getByRole('button', { name: 'Undo bend' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  expect(commit).not.toHaveBeenCalled();
  await choose(view, 'B · To', 'source');
  await fireEvent.click(view.getByRole('button', { name: 'Connect ports' }));
  expect(commit).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      from: { site: 'target', port: 'buffer' },
      to: { site: 'source', port: 'buffer' },
      expected: undefined,
      item: 'iron',
      bends: [],
    })
  );
});

it('keeps same A and B sockets, height and quote on selection and Escape', async () => {
  const tower = 'test-planner-tower';
  class Tower extends StorageAutomation {
    conveyorPorts(): AutomationConveyorPort[] {
      return ['floor', 'roof'].map((id, i) => ({
        id,
        label: id,
        direction: 'bidirectional',
        offset: { x: 0, y: 0.29 + i, z: 0 },
      }));
    }
  }
  AutomationRegistry.register(tower, new Tower());
  try {
    const buildings = useBuildingStore(),
      production = useProductionStore(),
      plan = useSitePlanStore(),
      materials = useMaterialStore();
    buildings.placedBuildings = [
      site('source', tower, 0),
      site('target', tower, 8),
      site('alternate', tower, 12),
    ];
    production.ready = true;
    plan.incoming = {
      editId: '',
      draft: {
        kind: 'belt',
        from: 'source',
        to: 'target',
        fromPort: 'roof',
        toPort: 'roof',
        auto: true,
        item: 'iron',
        bends: [{ x: 4, y: 0.5, z: 1 }],
        reserve: 0,
        fast: false,
      },
    };
    vi.spyOn(materials, 'center').mockReturnValue({ x: 0, y: 0, z: 0 });
    vi.spyOn(materials, 'canFund').mockReturnValue(true);
    vi.spyOn(materials, 'count').mockReturnValue(100);
    vi.stubGlobal('terrainManager', { sampleHeightAtEngine: () => ({ y: 0 }) });
    const commit = vi.spyOn(plan, 'commitConveyor').mockResolvedValue(false),
      before = JSON.stringify(production.data),
      view = render(SitePlanner);
    const invoice = view.getByTestId('line-materials').textContent;
    for (const [label, value] of [
      ['A · From', 'source'],
      ['B · To', 'target'],
    ]) {
      const control = view.getByLabelText(label);
      await fireEvent.click(control);
      await fireEvent.keyDown(control, { key: 'Escape' });
      await choose(view, label, value);
      expect(view.getByLabelText('Source port').getAttribute('data-value')).toBe('roof');
      expect(view.getByLabelText('Destination port').getAttribute('data-value')).toBe('roof');
      expect(view.getByTestId('line-materials').textContent).toEqual(invoice);
    }
    expect(commit).not.toHaveBeenCalled();
    expect(JSON.stringify(production.data)).toEqual(before);
    await fireEvent.click(view.getByRole('button', { name: 'Connect ports' }));
    expect(commit).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        from: { site: 'source', port: 'roof' },
        to: { site: 'target', port: 'roof' },
        bends: [{ x: 4, y: 0.5, z: 1 }],
      })
    );
    await choose(view, 'B · To', 'alternate');
    expect(view.getByLabelText('Destination port').getAttribute('data-value')).toBe('floor');
    expect(view.getByLabelText('Source port').getAttribute('data-value')).toBe('roof');
    await choose(view, 'B · To', 'target');
    await choose(view, 'A · From', 'alternate');
    expect(view.getByLabelText('Source port').getAttribute('data-value')).toBe('floor');
    await fireEvent.click(view.getByRole('button', { name: 'Connect ports' }));
    expect(commit).toHaveBeenLastCalledWith(
      expect.objectContaining({
        from: { site: 'alternate', port: 'floor' },
        to: { site: 'target', port: 'floor' },
        bends: [],
      })
    );
  } finally {
    AutomationRegistry.unregister(tower);
  }
});
