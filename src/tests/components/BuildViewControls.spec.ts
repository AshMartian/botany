import { beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, fireEvent, cleanup } from '@testing-library/vue';
import { nextTick } from 'vue';
import BuildViewControls from '@/views/gui/BuildViewControls.vue';
import { useBuildViewStore } from '@/stores/buildViewStore';
const saved = vi.hoisted(() => ({ value: undefined as unknown, save: vi.fn() }));
vi.mock('@/services/GameRecords', () => ({
  savedRecord: () => saved.value,
  saveRecord: saved.save,
}));
beforeEach(() => {
  cleanup();
  setActivePinia(createPinia());
  saved.value = undefined;
  saved.save.mockReset();
});
it('applies once, ignores reselection/cancel and restores the persisted choice', async () => {
  saved.save.mockImplementation(async (_key, value) => {
    saved.value = value;
  });
  const ui = render(BuildViewControls, { props: { altitude: 24 } });
  const trigger = ui.getByRole('combobox');
  expect(trigger.getAttribute('data-value')).toBe('guides');
  await fireEvent.click(trigger);
  await fireEvent.keyDown(trigger, { key: 'Escape' });
  expect(saved.save).not.toHaveBeenCalled();
  await fireEvent.click(trigger);
  await fireEvent.click(ui.getByRole('option', { name: /Guides/ }));
  expect(saved.save).not.toHaveBeenCalled();
  await fireEvent.click(trigger);
  await fireEvent.click(ui.getByRole('option', { name: /Snap 3 m/ }));
  await nextTick();
  expect(saved.save).toHaveBeenCalledExactlyOnceWith('terraform-build-grid-v1', 'snap');
  expect(trigger.getAttribute('data-value')).toBe('snap');
  setActivePinia(createPinia());
  expect(useBuildViewStore().grid).toBe('snap');
});
it('retains the old choice when persistence fails and allows one retry', async () => {
  const store = useBuildViewStore();
  saved.save.mockRejectedValueOnce(Error('disk unavailable')).mockResolvedValueOnce(undefined);
  await store.choose('off');
  expect(store.grid).toBe('guides');
  expect(store.error).toContain('Could not save');
  expect(store.saving).toBe(false);
  await store.choose('off');
  expect(store.grid).toBe('off');
  expect(store.error).toBe('');
  expect(saved.save).toHaveBeenCalledTimes(2);
});
it('shows pending feedback and rejects a second write until the first completes', async () => {
  let finish!: () => void;
  saved.save.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const ui = render(BuildViewControls, { props: { altitude: 24 } });
  const trigger = ui.getByRole('combobox');
  await fireEvent.click(trigger);
  await fireEvent.click(ui.getByRole('option', { name: /Snap 3 m/ }));
  expect(trigger.getAttribute('aria-busy')).toBe('true');
  expect(ui.getByRole('status').textContent).toContain('Saving grid');
  expect(trigger.getAttribute('data-value')).toBe('guides');
  await useBuildViewStore().choose('off');
  expect(saved.save).toHaveBeenCalledTimes(1);
  finish();
  await nextTick();
  await nextTick();
  expect(trigger.getAttribute('data-value')).toBe('snap');
  expect(trigger.getAttribute('aria-busy')).toBeNull();
});
