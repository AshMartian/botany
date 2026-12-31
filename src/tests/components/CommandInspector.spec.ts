import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render, waitFor } from '@testing-library/vue';
import { nextTick } from 'vue';
import WorldStation from '@/views/gui/WorldStation.vue';
import ResourceItemIcon from '@/views/gui/ResourceItemIcon.vue';
import InfoTooltip from '@/views/gui/InfoTooltip.vue';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { productionItem } from '@/models/machines/Production';

const site = {
  id: 'inspector',
  blueprintId: 'replicator_01',
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0, w: 1 },
  placedByPlayerId: 'ui',
};
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
});

it.each(['iron_ore', 'iron', 'silicon', 'water_ice', 'frozen_co2', 'wire'])(
  'uses the %s item class icon, including SVG resources',
  (id) => {
    const view = render(ResourceItemIcon, { props: { item: id } });
    expect(view.getByRole('img', { name: productionItem(id).name }).getAttribute('src')).toBe(
      productionItem(id).iconPath
    );
  }
);

it('opens supplementary information by tap/focus and dismisses with Escape without handling the game key', async () => {
  const view = render(InfoTooltip, {
    props: {
      label: 'Cycle information',
      text: 'Twenty powered seconds. Paused progress is retained.',
    },
  });
  const button = view.getByRole('button', { name: 'Cycle information' });
  expect(view.queryByRole('tooltip')).toBeNull();
  await fireEvent.click(button);
  const tooltip = view.getByRole('tooltip');
  expect(tooltip.textContent).toContain('Paused progress');
  expect(button.getAttribute('aria-describedby')).toBe(tooltip.id);
  const escape = new KeyboardEvent('keydown', {
    key: 'Escape',
    code: 'Escape',
    bubbles: true,
    cancelable: true,
  });
  const gameKey = vi.fn();
  window.addEventListener('keydown', gameKey);
  button.dispatchEvent(escape);
  await nextTick();
  expect(view.queryByRole('tooltip')).toBeNull();
  expect(gameKey).not.toHaveBeenCalled();
  window.removeEventListener('keydown', gameKey);
  await fireEvent.focus(button);
  expect(view.getByRole('tooltip')).toBeTruthy();
  await fireEvent.blur(button);
  expect(view.queryByRole('tooltip')).toBeNull();
});

it('uses the centered pause icon for existing standby, preserving progress, order and inventory', async () => {
  const p = useProductionStore(),
    machines = useMachineStore();
  p.ready = true;
  p.data.units[site.id] = {
    stock: { iron_ore: 3, iron: 2 },
    batches: 2,
    progress: 8,
    recipeId: 'refine_iron_ore',
    status: 'Processing',
  };
  const before = JSON.stringify(p.data);
  const toggle = vi.spyOn(machines, 'toggleMachineEnabled');
  const view = render(WorldStation, { props: { site } });
  const pause = view.getByRole('button', { name: /^Pause production$/ });
  expect(pause.textContent?.trim()).toBe('');
  expect(view.getByTestId('station-controls').children[1].contains(pause)).toBe(true);
  expect(view.getByTestId('production-flow').classList.contains('is-running')).toBe(true);
  await fireEvent.click(pause);
  expect(toggle).toHaveBeenCalledWith(site.id);
  await waitFor(() => expect(machines.isMachineEnabled(site.id)).toBe(false));
  expect(JSON.stringify(p.data)).toBe(before);
  expect(view.getByTestId('production-flow').classList.contains('is-running')).toBe(false);
  await fireEvent.click(view.getByRole('button', { name: /^Resume production$/ }));
  await waitFor(() => expect(machines.isMachineEnabled(site.id)).toBe(true));
  expect(JSON.stringify(p.data)).toBe(before);
});

it('shows draft resources separately from the committed cycle and never animates blocked work', async () => {
  const p = useProductionStore();
  p.ready = true;
  p.data.units[site.id] = {
    stock: { iron_ore: 3 },
    batches: 1,
    progress: 8,
    recipeId: 'refine_iron_ore',
    status: 'Output buffer full',
  };
  const view = render(WorldStation, { props: { site } });
  expect(view.getByTestId('production-flow').classList.contains('is-running')).toBe(false);
  expect(view.getByTestId('station-status').textContent).toContain('Output');
  const before = JSON.stringify(p.data);
  await fireEvent.click(view.getByRole('combobox', { name: 'Automatic recipe' }));
  await fireEvent.click(view.getByRole('option', { name: /Melt Water Ice/i }));
  expect(view.getByText('Unsaved order')).toBeTruthy();
  const live = view.getByTestId('production-flow');
  expect(live.textContent).toContain('Iron Ore');
  expect(live.textContent).not.toContain('Water Ice');
  expect(JSON.stringify(p.data)).toBe(before);
});

it('does not mark completed batches as user edits or overwrite an edited batch count on a background tick', async () => {
  const p = useProductionStore();
  p.ready = true;
  p.data.units[site.id] = {
    stock: { iron: 9 },
    batches: 2,
    progress: 8,
    recipeId: 'craft_wire',
    status: 'Processing',
  };
  const view = render(WorldStation, { props: { site } });
  expect(view.queryByText('Unsaved order')).toBeNull();
  p.data.units[site.id].batches = 1;
  p.data.units[site.id].progress = 0;
  await nextTick();
  expect(view.queryByText('Unsaved order')).toBeNull();
  await fireEvent.update(view.getByLabelText('Batches'), '4');
  p.data = JSON.parse(JSON.stringify(p.data));
  await nextTick();
  expect((view.getByLabelText('Batches') as HTMLInputElement).value).toBe('4');
  expect(view.getByText('Unsaved order')).toBeTruthy();
});

it('keeps ingredient and output routing directional and zero batches delegates to the existing stop-order transaction', async () => {
  const p = useProductionStore();
  p.ready = true;
  p.data.units[site.id] = {
    stock: { iron: 3 },
    batches: 2,
    progress: 8,
    recipeId: 'craft_wire',
    status: 'Processing',
  };
  const save = vi.spyOn(p, 'configureProcessor').mockResolvedValue(true);
  const view = render(WorldStation, { props: { site } });
  await fireEvent.click(view.getByRole('button', { name: 'Feed 3 / 2 Iron' }));
  await fireEvent.click(view.getByRole('button', { name: 'Send 3 Wire' }));
  expect(view.emitted().connect).toEqual([
    ['belt', false, 'iron'],
    ['belt', true, 'wire'],
  ]);
  await fireEvent.update(view.getByLabelText('Batches'), '0');
  const stop = view.getByRole('button', { name: 'Stop order' });
  const form = stop.closest('form');
  if (!form) throw Error('Missing stop order form');
  await fireEvent.submit(form);
  expect(save).toHaveBeenCalledWith(site.id, 'craft_wire', 0);
});

it.each([
  'replicator_01',
  'industrial_factory_01',
  'storage_depot_01',
  'hauler_01',
  'power_pylon_01',
  'pipe_joint_01',
])('offers one Full console action in the %s inspector header', async (blueprintId) => {
  const view = render(WorldStation, { props: { site: { ...site, blueprintId } } });
  const open = view.getByRole('button', { name: 'Full console ↗' });
  expect(open.closest('.station-heading')).toBeTruthy();
  await fireEvent.click(open);
  expect(view.emitted().console).toHaveLength(1);
});
