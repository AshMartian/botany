import { fireEvent, render } from '@testing-library/vue';
import { beforeEach, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import BuildHeightControl from '@/views/gui/BuildHeightControl.vue';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
beforeEach(() => setActivePinia(createPinia()));
it('applies immediately, restores the draft on Escape, and retains it on ordinary blur', async () => {
  const h = useBuildHeightStore();
  h.enabled = true;
  h.resolve(10, 0.072);
  const ui = render(BuildHeightControl),
    field = ui.getByRole('spinbutton', { name: 'Build height offset in metres' });
  await fireEvent.focus(field);
  await fireEvent.update(field, '0.6');
  expect(h.target).toBe(10.6);
  await fireEvent.keyDown(field, { key: 'Escape' });
  expect(h.mode).toBe('ground');
  h.resolve(10, 0.072);
  await fireEvent.focus(field);
  await fireEvent.update(field, '0.4');
  await fireEvent.blur(field);
  expect(h.mode).toBe('level');
  expect(h.level).toBe(10.472);
  expect(ui.queryByRole('button', { name: 'Save' })).toBeNull();
});
