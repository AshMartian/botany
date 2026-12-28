import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import '@testing-library/jest-dom';
import MachineMenu from '@/views/gui/MachineMenu.vue';
import { nextTick } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useBuildingInspectorStore } from '@/stores/buildingInspectorStore';
import { within } from '@testing-library/vue';
import { useProductionStore } from '@/stores/productionStore';

beforeEach(() => {
  localStorage.clear();
});
it('initializes the full machine console and its material provider before a world scene exists', () => {
  const pinia = createPinia();
  setActivePinia(pinia);
  // Closed consoles still run setup during game startup. Missing providers here
  // must fail a fast component check instead of blocking player spawning.
  expect(() => render(MachineMenu, { global: { plugins: [pinia] } })).not.toThrow();
});

it.each([false, true])(
  'prioritizes an active charging visit at70Wh on open (initially open:%s), then keeps the visit stable',
  async (initiallyOpen) => {
    const pinia = createPinia();
    setActivePinia(pinia);
    const buildings = useBuildingStore(),
      machines = useMachineStore(),
      production = useProductionStore();
    buildings.placedBuildings.push({
      id: 'charging-truck',
      blueprintId: 'hauler_01',
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'startup',
    });
    production.ready = true;
    production.data.units['charging-truck'] = {
      stock: {},
      batches: 0,
      progress: 0,
      condition: 100,
      energyWh: 70,
      service: { padId: 'depot', phase: 'charging' },
    };
    if (initiallyOpen) machines.openMachine('charging-truck', 'hauler_01');
    const view = render(MachineMenu, { global: { plugins: [pinia] } });
    if (!initiallyOpen) machines.openMachine('charging-truck', 'hauler_01');
    await nextTick();
    await nextTick();
    const firstPanel = () => {
      const operation = within(view.getByRole('tabpanel', { name: 'Operate' }));
      const service = operation.getByTestId('service-panel');
      const productionPanel = operation.getByTestId('station-inspector');
      expect(service).toBeVisible();
      expect(productionPanel).toBeVisible();
      return service.compareDocumentPosition(productionPanel) & Node.DOCUMENT_POSITION_FOLLOWING
        ? 'service-panel'
        : 'production-panel';
    };
    expect(view.getByRole('tab', { name: 'Operate' })).toHaveAttribute('aria-selected', 'true');
    expect(firstPanel()).toBe('service-panel');
    expect(
      within(view.getByRole('tabpanel', { name: 'Operate' })).getByTestId('service-panel')
        .textContent
    ).toContain('Docked for charging');
    const unit = production.data.units['charging-truck'];
    delete unit.service;
    unit.energyWh = 200;
    await nextTick();
    expect(firstPanel()).toBe('service-panel');
    expect(view.getByRole('tab', { name: 'Operate' })).toHaveAttribute('aria-selected', 'true');
    await fireEvent.click(view.getByRole('tab', { name: 'Manage' }));
    production.data = JSON.parse(JSON.stringify(production.data));
    await nextTick();
    expect(view.getByRole('tab', { name: 'Manage' })).toHaveAttribute('aria-selected', 'true');
    machines.closeMachine();
    await nextTick();
    machines.openMachine('charging-truck', 'hauler_01');
    await nextTick();
    await nextTick();
    expect(view.getByRole('tab', { name: 'Manage' })).toHaveAttribute('aria-selected', 'true');
    expect(view.getAllByTestId('building-inspector')).toHaveLength(1);
    const draft = useBuildingInspectorStore().session('charging-truck').inventory;
    Object.assign(draft, { item: 'iron', quantity: 7, source: 'withdraw' });
    machines.closeMachine();
    await nextTick();
    machines.openMachine('charging-truck', 'hauler_01');
    await nextTick();
    expect(useBuildingInspectorStore().session('charging-truck').inventory).toEqual({
      item: 'iron',
      quantity: 7,
      source: 'withdraw',
    });
    expect(view.getByRole('tab', { name: 'Manage' })).toHaveAttribute('aria-selected', 'true');
  }
);
