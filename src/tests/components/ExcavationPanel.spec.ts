import '@/stores/terrainStore';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import ExcavationPanel from '@/views/gui/ExcavationPanel.vue';
import ColonyPanel from '@/views/gui/ColonyPanel.vue';
import { useColonyStore } from '@/stores/colonyStore';
import { useMachineStore } from '@/stores/machineStore';
import { useExcavationToolStore } from '@/stores/excavationToolStore';

beforeEach(() => setActivePinia(createPinia()));
it('keeps the auger unavailable until the scene service is ready, then explains the normal input path', async () => {
  const view = render(ExcavationPanel);
  const tool = useExcavationToolStore();
  const control = view.getByRole('switch', { name: '3D auger mode' }) as HTMLButtonElement;
  expect(control.disabled).toBe(true);
  expect(control.getAttribute('aria-checked')).toBe('false');
  expect(view.getByTestId('excavation-status').textContent).toContain('Preparing');
  tool.setEnabled(true);
  expect(tool.enabled).toBe(false);
  tool.ready = true;
  await nextTick();
  await fireEvent.click(control);
  expect(tool.enabled).toBe(true);
  expect(control.getAttribute('aria-checked')).toBe('true');
  expect(view.getByTestId('excavation-status').textContent).toContain('Close this console');
  expect(view.getByTestId('excavation-panel').textContent).toContain('press F');
  expect(view.getByTestId('excavation-panel').textContent).toContain('walls or ceiling');
  tool.status = 'Foundation support protected. Aim farther from the pier.';
  await nextTick();
  expect(view.getByTestId('excavation-status').textContent).toBe(tool.status);
});
it('updates the shared radius through a labelled slider and bounds direct values', async () => {
  const view = render(ExcavationPanel),
    tool = useExcavationToolStore();
  expect(tool.radius).toBe(1.5);
  await fireEvent.update(view.getByRole('slider'), '2.25');
  expect(tool.radius).toBe(2.25);
  expect(view.getByRole('slider').getAttribute('aria-valuetext')).toBe('2.25 metres radius');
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
    expect(view.getByTestId('colony-ops').textContent).toContain('3D excavation controls above');
    if (hasRecord) {
      expect(view.getByTestId('legacy-survey-record').textContent).toContain(
        'do not represent physical tunnels'
      );
      expect(colony.data.mines['old-pad'].cells).toEqual(['0,0', '1,0']);
    } else expect(view.queryByTestId('legacy-survey-record')).toBeNull();
  }
);
