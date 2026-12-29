import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import { Tool } from '@/models/inventory/Tool';
import { useInventoryStore } from '@/stores/inventoryStore';
import ToolSettingsOverlay from '@/views/gui/ToolSettingsOverlay.vue';
import ExcavationPanel from '@/views/gui/ExcavationPanel.vue';
import ColonyPanel from '@/views/gui/ColonyPanel.vue';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useExcavationToolStore } from '@/stores/excavationToolStore';

beforeEach(() => setActivePinia(createPinia()));
it('shows a crafting hint before ownership and only enables a selected, ready auger', async () => {
  const view = render(ExcavationPanel),
    tool = useExcavationToolStore();
  expect(view.getByText(/level 3.*8 iron, 3 wire and 8 regolith/)).toBeTruthy();
  expect(view.queryByRole('switch')).toBeNull();
  useInventoryStore().items = [
    {
      ...new Tool('auger').serialize(),
      position: { type: 'hotbar', index: 0 },
      stackId: 'test-auger',
    },
  ];
  expect(tool.enabled).toBe(false);
  tool.ready = true;
  expect(tool.enabled).toBe(true);
  useInventoryStore().setActiveHotbarSlot(1);
  expect(tool.enabled).toBe(false);
});
it('switches settings with the selected slot and hides controls behind a dialog', async () => {
  const inv = useInventoryStore();
  inv.items = ['shovel', 'pickaxe'].map((id, index) => ({
    ...new Tool(id as 'shovel' | 'pickaxe').serialize(),
    position: { type: 'hotbar' as const, index },
    stackId: id,
  }));
  const view = render(ToolSettingsOverlay);
  await fireEvent.click(view.getByRole('button', { name: 'Smooth' }));
  expect(inv.shovelMode).toBe('Smooth');
  inv.setActiveHotbarSlot(1);
  await nextTick();
  await fireEvent.click(view.getByRole('button', { name: 'Ore only' }));
  expect(useExcavationToolStore().oreOnly).toBe(true);
  inv.toggleInventory();
  await nextTick();
  expect(view.queryByRole('complementary')).toBeNull();
});
it('updates the shared radius through a labelled slider and bounds direct values', async () => {
  useInventoryStore().items = [
    {
      ...new Tool('auger').serialize(),
      position: { type: 'hotbar', index: 0 },
      stackId: 'test-auger',
    },
  ];
  const view = render(ToolSettingsOverlay),
    tool = useExcavationToolStore();
  expect(tool.radius).toBe(0.75);
  await fireEvent.update(view.getByRole('slider'), '2.25');
  expect(tool.radius).toBe(2.25);
  expect(view.getByRole('slider').getAttribute('aria-valuetext')).toBe('2.25 m');
  tool.setRadius(100);
  expect(tool.radius).toBe(2.5);
  tool.setRadius(-2);
  expect(tool.radius).toBe(0.75);
  tool.setRadius(Number.NaN);
  expect(tool.radius).toBe(0.75);
});

it.each([false, true])(
  'shows old mine cells only as an inert legacy survey (existingrecord:%s)',
  (hasRecord) => {
    const machine = useMachineStore(),
      colony = useColonyStore();
    machine.openMachine('old-pad', 'terrain_pad_01');
    if (hasRecord) colony.data.mines['old-pad'] = { cells: ['0,0', '1,0'], x: 1, z: 0 };
    const view = render(ColonyPanel);
    expect(view.queryByText(/Excavate permanent basement/)).toBeNull();
    expect(view.queryByText(/Depth 5 m/)).toBeNull();
    expect(view.queryByText(/kJ/)).toBeNull();
    expect(view.queryAllByRole('button')).toHaveLength(0);
    expect(view.getByTestId('colony-ops').textContent).toContain('craft a Field Auger');
    if (hasRecord) {
      expect(view.getByTestId('legacy-survey-record').textContent).toContain(
        'do not represent physical tunnels'
      );
      expect(colony.data.mines['old-pad'].cells).toEqual(['0,0', '1,0']);
    } else expect(view.queryByTestId('legacy-survey-record')).toBeNull();
  }
);
