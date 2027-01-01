import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/vue';
import { createPinia, setActivePinia } from 'pinia';
import { savedRecord, saveRecord } from '@/services/GameRecords';
import { DRONE_LAYERS_KEY, useDroneLayersStore } from '@/stores/droneLayersStore';
import DroneLayers from '@/views/gui/DroneLayers.vue';

vi.mock('@/services/GameRecords', () => ({ savedRecord: vi.fn(), saveRecord: vi.fn() }));
beforeEach(() => {
  setActivePinia(createPinia());
  vi.resetAllMocks();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('opens above the eye in one action, switches immediately and restores focus on Escape', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  render(DroneLayers);
  const eye = screen.getByRole('button', { name: 'Map layers' });
  await fireEvent.mouseEnter(eye);
  expect(screen.getByRole('tooltip').textContent).toBe('Map layers');
  await fireEvent.click(eye);
  expect(screen.queryByRole('tooltip')).toBeNull();
  expect(screen.getAllByRole('switch')).toHaveLength(4);
  const water = screen.getByRole('switch', { name: 'Water' });
  expect(document.activeElement).toBe(water);
  await fireEvent.click(water);
  expect(water.getAttribute('aria-checked')).toBe('false');
  expect(saveRecord).toHaveBeenCalledWith(DRONE_LAYERS_KEY, ['water']);
  await fireEvent.keyDown(water, { key: 'ArrowUp' });
  const orders = screen.getByRole('switch', { name: 'Build orders' });
  expect(document.activeElement).toBe(orders);
  await fireEvent.click(orders);
  expect(saveRecord).toHaveBeenLastCalledWith(DRONE_LAYERS_KEY, ['water', 'orders']);
  await fireEvent.keyDown(orders, { key: 'Escape' });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(document.activeElement).toBe(eye);
  expect(eye.getAttribute('aria-expanded')).toBe('false');
});

it('loads only known overrides and restores the last successful choice on a failed save', async () => {
  vi.mocked(savedRecord).mockReturnValue(['deposits', 'excavations', 'future']);
  const layers = useDroneLayersStore();
  expect(layers).toMatchObject({ water: true, deposits: false, excavations: true, orders: false });
  await layers.setLayer('orders', true);
  vi.mocked(saveRecord).mockRejectedValueOnce(new Error('disk full'));
  await layers.setLayer('excavations', false);
  expect(layers).toMatchObject({ orders: true, excavations: true, failed: true });
});

it('keeps an unavailable water preference intact and shows late errors outside a clipped dock', async () => {
  const { container } = render(DroneLayers, { props: { waterUnavailable: true } });
  const eye = screen.getByRole('button', { name: 'Map layers' });
  await fireEvent.click(eye);
  const water = screen.getByRole('switch', { name: 'Water unavailable' });
  expect(water.hasAttribute('disabled')).toBe(true);
  expect(useDroneLayersStore().water).toBe(true);
  const deposits = screen.getByRole('switch', { name: 'Ore deposits' });
  vi.mocked(saveRecord).mockRejectedValueOnce(new Error('disk full'));
  await fireEvent.click(deposits);
  expect((await screen.findByRole('alert')).closest('[role=dialog]')).toBeTruthy();
  await fireEvent.keyDown(deposits, { key: 'Escape' });
  const warning = await screen.findByRole('alert');
  expect(warning.parentElement).toBe(document.body);
  expect(container.contains(warning)).toBe(false);
  expect(warning.style.bottom).not.toBe('');
});
