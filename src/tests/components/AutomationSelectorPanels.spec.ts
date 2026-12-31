import { flushPromises } from '@vue/test-utils';
import { gameSaves } from '@/services/GameSaves';
import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import WorldManager from '@/models/terrain/WorldManager';
import FactoryBelts from '@/views/gui/FactoryBelts.vue';
import TradePanel from '@/views/gui/TradePanel.vue';
import MachineMenu from '@/views/gui/MachineMenu.vue';
import { useMaterialStore } from '@/stores/materialStore';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';
import { productionItem } from '@/models/machines/Production';
import type { FactoryBay } from '@/models/machines/FactoryBays';
const site = (id: string, blueprintId: string, x: number) => ({
  id,
  blueprintId,
  position: { x, y: 0, z: 0 },
  globalPosition: { x: 9216 + x, y: 0, z: 4608 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'selector-ui',
});
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  vi.spyOn(WorldManager, 'getSpatialOrigin').mockReturnValue({ x: 9216, z: 4608, chart: 'raster' });
});
afterEach(() => vi.restoreAllMocks());
async function choose(view: ReturnType<typeof render>, label: string, value: string | number) {
  await fireEvent.click(
    view.getByRole('combobox', {
      name: new RegExp('^' + label + '$'),
    })
  );
  const option = view
    .getAllByRole('option')
    .find((o) => o.getAttribute('data-value') === String(value));
  if (!option) throw Error('Missing ' + label + ' option ' + value);
  await fireEvent.click(option);
}
it('factory belt pickers retain numeric ports and actual resource icons, and connect only on explicit action', async () => {
  vi.spyOn(useMaterialStore(), 'canFund').mockReturnValue(true);
  const bays: FactoryBay[] = [
    { kind: 'mill', recipeId: 'refine_iron', batches: 1, progress: 0 },
    { kind: 'press', recipeId: 'craft_wire', batches: 1, progress: 0 },
  ];
  const view = render(FactoryBelts, { props: { bays, belts: [], pending: false, running: [] } });
  await choose(view, 'From', 0);
  await choose(view, 'To', 1);
  const icon = view.getByRole('combobox', { name: 'Cargo' }).querySelector('img');
  expect(icon?.getAttribute('data-item-id')).toBe('iron');
  expect(icon?.getAttribute('src')).toBe(productionItem('iron').iconPath);
  expect(view.emitted().connect).toBeUndefined();
  await fireEvent.click(view.getByTestId('factory-connect'));
  expect(view.emitted().connect).toEqual([[0, 1, 'iron']]);
  await view.rerender({ pending: true });
  expect((view.getByTestId('factory-belt-from') as HTMLButtonElement).disabled).toBe(true);
  expect((view.getByTestId('factory-belt-to') as HTMLButtonElement).disabled).toBe(true);
  expect((view.getByTestId('factory-belt-item') as HTMLButtonElement).disabled).toBe(true);
});
function prepareTrade() {
  const buildings = useBuildingStore(),
    production = useProductionStore(),
    colony = useColonyStore();
  buildings.placedBuildings = [
    site('pad', 'landing_pad_01', 0),
    site('edge', 'storage_depot_01', 80),
    site('near', 'storage_depot_01', -79),
    site('far', 'storage_depot_01', 80.01),
    site('processor', 'replicator_01', 10),
  ];
  colony.data.names = { edge: 'Boundary source', near: 'Nearby destination', far: 'Too far' };
  colony.data.disabled.edge = true; // Backend trade contract ignores storage enable state.
  production.ready = true;
  production.data.units.edge = { stock: { iron: 3 }, batches: 0, progress: 0 };
  production.data.units.near = { stock: { regolith: 238 }, batches: 0, progress: 0 };
  useMachineStore().openMachine('pad', 'landing_pad_01');
  return production;
}
it('trade choices match the exact80m boundary and keep funded manifest amounts fixed', async () => {
  const p = prepareTrade(),
    configure = vi.spyOn(p, 'configureTrade').mockResolvedValue(true);
  p.pending = 1; // An unrelated simulation write must not disable stable configuration controls.
  const view = render(TradePanel);
  await fireEvent.click(view.getByRole('combobox', { name: 'Export Storage Zone' }));
  expect(view.getByRole('option', { name: /Boundary source/ })).toBeTruthy();
  expect(view.queryByRole('option', { name: /Too far/ })).toBeNull();
  expect(view.queryByRole('option', { name: /processor/ })).toBeNull();
  await fireEvent.click(view.getByRole('option', { name: /Boundary source/ }));
  await choose(view, 'Import Storage Zone', 'near');
  await choose(view, 'Barter offer', 'regolith');
  expect(
    view.getByRole('combobox', { name: 'Barter offer' }).querySelector('img')?.getAttribute('src')
  ).toBe(productionItem('regolith').iconPath);
  await fireEvent.click(view.getByLabelText('Repeat while exports are available'));
  expect(view.getByTestId('trade-offer-summary').textContent).toContain(
    'Export 2 Iron → Import 4 Regolith'
  );
  expect(view.queryByRole('spinbutton')).toBeNull();
  await fireEvent.click(view.getByRole('button', { name: /^Save paid trade$/ }));
  expect(configure).toHaveBeenCalledWith('pad', 'regolith', 'edge', 'near', true);
});
it('retains a saved remote trade selection as unavailable without making it a valid destination', async () => {
  const p = prepareTrade();
  p.data.trades = {
    pad: {
      offerId: 'silicon',
      sourceId: 'far',
      destinationId: 'near',
      enabled: true,
      repeat: false,
      phase: 'waiting',
      elapsed: 0,
      completed: 0,
      status: 'Waiting for funded exports',
    },
  };
  const view = render(TradePanel);
  expect(view.getByRole('combobox', { name: 'Export Storage Zone' }).textContent).toContain(
    'beyond 80 m'
  );
  expect(
    (view.getByRole('button', { name: 'Save paid trade' }) as HTMLButtonElement).disabled
  ).toBe(true);
  await fireEvent.click(view.getByRole('combobox', { name: 'Export Storage Zone' }));
  const unavailable = view.getByRole('option', { name: /Too far/ });
  expect(unavailable.getAttribute('aria-disabled')).toBe('true');
  await fireEvent.click(unavailable);
  expect(p.data.trades.pad.sourceId).toBe('far');
});
it('trade pending state lasts for its own save and prevents duplicate writes independently of simulation busy', async () => {
  const p = prepareTrade();
  let finish!: (ok: boolean) => void;
  const configure = vi.spyOn(p, 'configureTrade').mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      })
  );
  const view = render(TradePanel);
  await choose(view, 'Export Storage Zone', 'edge');
  await choose(view, 'Import Storage Zone', 'near');
  await fireEvent.click(view.getByRole('button', { name: 'Save paid trade' }));
  p.pending = 0;
  await nextTick();
  expect((view.getByRole('combobox', { name: 'Barter offer' }) as HTMLButtonElement).disabled).toBe(
    true
  );
  await fireEvent.submit(
    view.getByRole('button', { name: 'Saving paid trade…' }).closest('form') as HTMLFormElement
  );
  expect(configure).toHaveBeenCalledTimes(1);
  finish(true);
  await nextTick();
  await nextTick();
  expect((view.getByRole('combobox', { name: 'Barter offer' }) as HTMLButtonElement).disabled).toBe(
    false
  );
});
it('water inlet commits only chosen sources and preserves automatic routing when Escape cancels', async () => {
  const buildings = useBuildingStore(),
    colony = useColonyStore(),
    machines = useMachineStore();
  buildings.placedBuildings = [site('farm', 'hydroponics_01', 0), site('tank', 'water_tank_01', 6)];
  colony.data.names.tank = 'Cistern';
  useProductionStore().ready = true;
  machines.openMachine('farm', 'hydroponics_01');
  const save = vi.spyOn(colony, 'setSite');
  const view = render(MachineMenu, {
    global: { stubs: { ProductionPanel: true, UtilityPanel: true, ColonyPanel: true } },
  });
  await fireEvent.click(view.getByRole('tab', { name: 'Connections' }));
  const control = view.getByRole('combobox', { name: 'Water inlet' });
  await fireEvent.click(control);
  await fireEvent.keyDown(control, { key: 'Escape' });
  expect(save).not.toHaveBeenCalled();
  expect(colony.data.inlets.farm).toBeUndefined();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const blocker = gameSaves().withCommand('inventory', () => gate);
  try {
    await choose(view, 'Water inlet', 'tank');
    expect(control.textContent).toContain('Cistern');
    expect(control.textContent).toContain('Saving…');
    expect(colony.data.inlets.farm).toBeUndefined();
  } finally {
    release();
    await blocker;
  }
  await gameSaves().flush();
  await flushPromises();
  expect(colony.data.inlets.farm).toBe('tank');
  expect(save).toHaveBeenCalledTimes(1);
  await choose(view, 'Water inlet', '');
  await gameSaves().flush();
  await flushPromises();
  expect(colony.data.inlets.farm).toBeUndefined();
  expect(save).toHaveBeenCalledTimes(2);
});

it('keeps unavailable saved inlets explicit without changing the saved routing choice', async () => {
  const buildings = useBuildingStore(),
    colony = useColonyStore();
  buildings.placedBuildings = [site('farm', 'hydroponics_01', 0)];
  colony.data.inlets.farm = 'old-pipe';
  useMachineStore().openMachine('farm', 'hydroponics_01');
  const save = vi.spyOn(colony, 'setSite');
  const view = render(MachineMenu, {
    global: { stubs: { ProductionPanel: true, UtilityPanel: true, ColonyPanel: true } },
  });
  await fireEvent.click(view.getByRole('tab', { name: 'Connections' }));
  expect(view.getByRole('combobox', { name: 'Water inlet' }).textContent).toContain(
    'Saved inlet unavailable'
  );
  expect(colony.data.inlets.farm).toBe('old-pipe');
  expect(save).not.toHaveBeenCalled();
});
