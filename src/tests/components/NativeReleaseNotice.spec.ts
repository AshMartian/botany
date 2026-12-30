import '@/stores/terrainStore';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { flushPromises } from '@vue/test-utils';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import ReleaseNotice from '@/views/gui/ReleaseNotice.vue';

const api = vi.hoisted(() => ({
  enabled: vi.fn(),
  check: vi.fn(),
  install: vi.fn(),
  restart: vi.fn(),
}));
vi.mock('@/services/NativeUpdates', () => ({
  nativeRuntime: true,
  nativeUpdateEnabled: api.enabled,
  checkNativeUpdate: api.check,
  installNativeUpdate: api.install,
  restartNativeUpdate: api.restart,
}));
let save: ReturnType<typeof vi.fn>;
beforeEach(() => {
  setActivePinia(createPinia());
  useAppStore().isPlayerSpawned = true;
  api.enabled.mockResolvedValue(true);
  api.check.mockResolvedValue({ version: '0.0.3', installed: false });
  api.install.mockResolvedValue(undefined);
  api.restart.mockResolvedValue(undefined);
  save = vi.fn();
  localStorage.removeItem('terraform-native-resume');
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

it('offers a signed native update automatically, defers while busy, and dismisses without installing', async () => {
  const view = render(ReleaseNotice, { props: { savePosition: save } });
  await flushPromises();
  expect(view.getByRole('button', { name: 'Update' })).toBeVisible();
  expect(api.install).not.toHaveBeenCalled();
  expect(api.restart).not.toHaveBeenCalled();
  usePerformanceStore().recording = true;
  await flushPromises();
  expect(view.queryByRole('button', { name: 'Update' })).toBeNull();
  usePerformanceStore().recording = false;
  await flushPromises();
  await fireEvent.click(view.getByRole('button', { name: 'Dismiss update' }));
  window.dispatchEvent(new Event('focus'));
  await flushPromises();
  expect(view.queryByRole('button', { name: 'Update' })).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it('saves before downloading and again before restarting; duplicate clicks cannot install twice', async () => {
  let finish!: () => void;
  api.install.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const view = render(ReleaseNotice, { props: { savePosition: save } });
  await flushPromises();
  await fireEvent.click(view.getByRole('button', { name: 'Update' }));
  await flushPromises();
  expect(save).toHaveBeenCalledTimes(1);
  expect(api.install).toHaveBeenCalledOnce();
  expect(view.getByRole('status')).toHaveTextContent('Downloading update');
  expect(view.getByRole('button', { name: 'Dismiss update' })).toBeDisabled();
  expect(view.getByRole('button', { name: 'Updating…' })).toBeDisabled();
  finish();
  await flushPromises();
  expect(save).toHaveBeenCalledTimes(2);
  expect(api.restart).toHaveBeenCalledOnce();
  expect(localStorage.getItem('terraform-native-resume')).toBe('1');
});

it('leaves the old session running on a failed download and preserves a restartable install on save failure', async () => {
  api.install.mockRejectedValueOnce(new Error('bad signature'));
  const view = render(ReleaseNotice, { props: { savePosition: save } });
  await flushPromises();
  await fireEvent.click(view.getByRole('button', { name: 'Update' }));
  await flushPromises();
  expect(view.getByRole('status')).toHaveTextContent('Update failed');
  expect(api.restart).not.toHaveBeenCalled();
  save.mockClear();
  save
    .mockImplementationOnce(() => {})
    .mockImplementationOnce(() => {
      throw Error('quota');
    });
  await fireEvent.click(view.getByRole('button', { name: 'Update' }));
  await flushPromises();
  expect(view.getByRole('status')).toHaveTextContent('Save failed');
  expect(view.getByRole('button', { name: 'Restart' })).toBeEnabled();
  expect(api.restart).not.toHaveBeenCalled();
  expect(localStorage.getItem('terraform-native-resume')).toBeNull();
  api.check.mockResolvedValue({ version: '0.0.3', installed: true });
  await fireEvent.click(view.getByRole('button', { name: 'Restart' }));
  await flushPromises();
  expect(api.install).toHaveBeenCalledTimes(2);
  expect(api.restart).toHaveBeenCalledOnce();
});

it('keeps the downloaded update pending if the player opens a menu while it downloads', async () => {
  let finish!: () => void;
  api.install.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const view = render(ReleaseNotice, { props: { savePosition: save } });
  await flushPromises();
  await fireEvent.click(view.getByRole('button', { name: 'Update' }));
  await flushPromises();
  useAppStore().menuOpen = true;
  finish();
  await flushPromises();
  expect(api.restart).not.toHaveBeenCalled();
  useAppStore().menuOpen = false;
  await flushPromises();
  expect(view.getByRole('button', { name: 'Restart' })).toBeEnabled();
});

it('does not poll or offer self-updates in store builds', async () => {
  api.enabled.mockResolvedValue(false);
  const view = render(ReleaseNotice, { props: { savePosition: save } });
  await flushPromises();
  expect(api.check).not.toHaveBeenCalled();
  expect(view.queryByRole('button', { name: 'Update' })).toBeNull();
});

it('does not restart after leaving the mission during a download', async () => {
  let finish!: () => void;
  api.install.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const view = render(ReleaseNotice, { props: { savePosition: save } });
  await flushPromises();
  await fireEvent.click(view.getByRole('button', { name: 'Update' }));
  await flushPromises();
  view.unmount();
  finish();
  await flushPromises();
  expect(save).toHaveBeenCalledTimes(1);
  expect(api.restart).not.toHaveBeenCalled();
  expect(localStorage.getItem('terraform-native-resume')).toBeNull();
});
