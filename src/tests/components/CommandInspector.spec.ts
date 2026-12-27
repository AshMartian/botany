import '@/stores/terrainStore';
import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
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
  setActivePinia(createPinia());
});

it.each(['regolith', 'iron', 'silicon', 'water_ice', 'frozen_co2', 'wire'])(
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
    stock: { regolith: 3, iron: 2 },
    batches: 2,
    progress: 8,
    recipeId: 'refine_iron',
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
  expect(machines.isMachineEnabled(site.id)).toBe(false);
  expect(JSON.stringify(p.data)).toBe(before);
  expect(view.getByTestId('production-flow').classList.contains('is-running')).toBe(false);
  await fireEvent.click(view.getByRole('button', { name: /^Resume production$/ }));
  expect(machines.isMachineEnabled(site.id)).toBe(true);
  expect(JSON.stringify(p.data)).toBe(before);
});

it('shows draft resources separately from the committed cycle and never animates blocked work', async () => {
  const p = useProductionStore();
  p.ready = true;
  p.data.units[site.id] = {
    stock: { regolith: 3 },
    batches: 1,
    progress: 8,
    recipeId: 'refine_iron',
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
  expect(live.textContent).toContain('Regolith');
  expect(live.textContent).not.toContain('Water Ice');
  expect(JSON.stringify(p.data)).toBe(before);
});

it('does not mark completed batches as user edits or overwrite an edited batch count on a background tick', async () => {
  const p = useProductionStore();
  p.ready = true;
  p.data.units[site.id] = {
    stock: { regolith: 9 },
    batches: 2,
    progress: 8,
    recipeId: 'refine_iron',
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
    stock: { regolith: 3 },
    batches: 2,
    progress: 8,
    recipeId: 'refine_iron',
    status: 'Processing',
  };
  const save = vi.spyOn(p, 'configureProcessor').mockResolvedValue(true);
  const view = render(WorldStation, { props: { site } });
  await fireEvent.click(view.getByRole('button', { name: 'Feed 3 / 3 Regolith' }));
  await fireEvent.click(view.getByRole('button', { name: 'Send 1 Iron' }));
  expect(view.emitted().connect).toEqual([
    ['belt', false, 'regolith'],
    ['belt', true, 'iron'],
  ]);
  await fireEvent.update(view.getByLabelText('Batches'), '0');
  const stop = view.getByRole('button', { name: 'Stop order' });
  await fireEvent.submit(stop.closest('form')!);
  expect(save).toHaveBeenCalledWith(site.id, 'refine_iron', 0);
});
