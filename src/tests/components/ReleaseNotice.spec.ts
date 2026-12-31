import { gameSaves } from '@/services/GameSaves';
import { saveRecord } from '@/services/GameRecords';
import { failRecord } from '../persistence/gameStorage';
import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, fireEvent, render } from '@testing-library/vue';
import { flushPromises } from '@vue/test-utils';
import { nextTick } from 'vue';
import ReleaseNotice from '@/views/gui/ReleaseNotice.vue';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePerformanceStore } from '@/stores/performanceStore';

let revision = 'current';
const savePosition = vi.fn();
const check = vi.fn(async () => ({ ok: true, json: async () => ({ revision }) }));
beforeEach(() => {
  setActivePinia(createPinia());
  useAppStore().isPlayerSpawned = true;
  revision = 'current';
  vi.stubEnv('VUE_APP_RELEASE', revision);
  vi.stubGlobal('fetch', check);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it('checks for new releases without navigating, defers while busy and dismisses just one revision', async () => {
  const view = render(ReleaseNotice, { props: { savePosition } });
  const offered = () => !!view.queryByRole('button', { name: 'Update' });
  await flushPromises();
  expect(offered()).toBe(false);
  expect(check).toHaveBeenCalledWith(
    './build-info.json',
    expect.objectContaining({ cache: 'no-store' })
  );
  useAppStore().menuOpen = true;
  revision = 'next';
  window.dispatchEvent(new Event('focus'));
  await flushPromises();
  expect(offered()).toBe(false);
  useAppStore().menuOpen = false;
  useBuildingStore().isPlacing = true;
  await nextTick();
  expect(offered()).toBe(false);
  useBuildingStore().isPlacing = false;
  usePerformanceStore().recording = true;
  await nextTick();
  expect(offered()).toBe(false);
  usePerformanceStore().recording = false;
  await nextTick();
  expect(offered()).toBe(true);
  await fireEvent.click(view.getByRole('button', { name: 'Dismiss update' }));
  window.dispatchEvent(new Event('focus'));
  await flushPromises();
  expect(offered()).toBe(false);
  revision = 'later';
  window.dispatchEvent(new Event('online'));
  await flushPromises();
  expect(offered()).toBe(true);
  expect(savePosition).not.toHaveBeenCalled();
  view.unmount();
  check.mockClear();
  window.dispatchEvent(new Event('focus'));
  expect(check).not.toHaveBeenCalled();
});

it('leaves the running game intact if the release goes offline or the checkpoint fails', async () => {
  revision = 'next';
  const view = render(ReleaseNotice, { props: { savePosition } });
  const update = await view.findByRole('button', { name: 'Update' });
  check.mockRejectedValueOnce(new Error('offline'));
  await fireEvent.click(update);
  await flushPromises();
  expect(view.getByRole('status').textContent).toBe('Check connection');
  expect(savePosition).not.toHaveBeenCalled();
  savePosition.mockImplementationOnce(() => {
    throw new Error('storage full');
  });
  await fireEvent.click(update);
  await flushPromises();
  expect(view.getByRole('status').textContent).toBe('Save failed');
  expect(savePosition).toHaveBeenCalledOnce();
});

it('holds Update through pending actions and leaves the player an escape after a failed drain', async () => {
  revision = 'next';
  const view = render(ReleaseNotice, { props: { savePosition } });
  const update = await view.findByRole('button', { name: 'Update' });
  const client = gameSaves();
  const finish = client.trackAction();
  const flush = vi.spyOn(client, 'flush');
  try {
    await fireEvent.click(update);
    await vi.waitFor(() => expect(flush).toHaveBeenCalled());
    expect(view.getByRole('status').textContent).toBe('Saving…');
    expect(update.hasAttribute('disabled')).toBe(true);
    const failure = failRecord('terraform-performance-v1');
    try {
      await expect(saveRecord('terraform-performance-v1', 'balanced')).rejects.toThrow('Full');
    } finally {
      failure.mockRestore();
    }
    expect(view.getByRole('status').textContent).toBe('Saving…');
  } finally {
    finish();
    flush.mockRestore();
  }
  await view.findByText('Save failed');
  expect(update.hasAttribute('disabled')).toBe(false);
  await fireEvent.click(view.getByRole('button', { name: 'Dismiss update' }));
  expect(view.queryByRole('group', { name: 'Game update' })).toBeNull();
});

it.each(['menu', 'visibility', 'dismiss'])(
  'cancels a held Update when interrupted by %s',
  async (reason) => {
    revision = 'next';
    const view = render(ReleaseNotice, { props: { savePosition } });
    const update = await view.findByRole('button', { name: 'Update' });
    const finish = gameSaves().trackAction();
    const flush = vi.spyOn(gameSaves(), 'flush');
    try {
      await fireEvent.click(update);
      await vi.waitFor(() => expect(flush).toHaveBeenCalled());
      if (reason === 'menu') {
        useAppStore().menuOpen = true;
        useAppStore().menuOpen = false;
      } else if (reason === 'visibility') {
        const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
        document.dispatchEvent(new Event('visibilitychange'));
        hidden.mockRestore();
      } else await fireEvent.click(view.getByRole('button', { name: 'Dismiss update' }));
    } finally {
      finish();
      flush.mockRestore();
    }
    await vi.waitFor(() => expect(view.queryByText('Saving…')).toBeNull());
    expect(view.queryByText('Update ready') !== null).toBe(reason !== 'dismiss');
  }
);
