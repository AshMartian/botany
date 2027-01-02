import '@/stores/terrainStore';
import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { fireEvent, render } from '@testing-library/vue';
import ReplicatorQueue from '@/views/gui/ReplicatorQueue.vue';
import { describeQueue } from '@/views/gui/replicatorQueue';
import { useProductionStore } from '@/stores/productionStore';
import { useMachineStore } from '@/stores/machineStore';
import { useColonyStore } from '@/stores/colonyStore';

it('lets players set priority behavior before ordering, routes to automation and shows save errors', async () => {
  setActivePinia(createPinia());
  const store = useProductionStore();
  const save = vi.spyOn(store, 'editOrder').mockResolvedValue(false);
  store.message = 'Queue changed. Try again.';
  const queue = describeQueue(undefined, true, 1, 1);
  const view = render(ReplicatorQueue, { props: { siteId: 'a', queue } });
  const toggle = view.getByRole('button', { name: 'Skip blocked orders' });
  expect(toggle.getAttribute('aria-pressed')).toBe('true');
  await fireEvent.click(toggle);
  expect(save).toHaveBeenCalledWith('a', queue.stamp, -1, { type: 'skipBlocked', enabled: false });
  expect(view.getByRole('alert').textContent).toContain('Queue changed');
  await fireEvent.click(view.getByRole('button', { name: 'Choose a recipe' }));
  expect(view.emitted().switch).toEqual([['automation']]);
});

it('shows automatic Refinery work as read-only and keeps finite order edits available', async () => {
  setActivePinia(createPinia());
  const queue = describeQueue(
    {
      stock: { iron_ore: 2 },
      recipeId: 'refine_iron_ore',
      progress: 1,
      batches: 1,
      automatic: true,
      upcoming: [{ recipeId: 'refine_silica_ore', batches: 2 }],
    },
    true,
    1,
    1,
    true
  );
  const view = render(ReplicatorQueue, { props: { siteId: 'r', queue, refinery: true } });
  expect(view.queryByRole('button', { name: 'Skip blocked orders' })).toBeNull();
  expect(view.queryByRole('button', { name: 'Add order' })).toBeNull();
  expect(view.getByText('One batch at a time')).toBeTruthy();
  expect(view.getByText('Auto')).toBeTruthy();
  expect(view.getAllByRole('button', { name: /Cancel / })).toHaveLength(1);
});

it.each([false, true])('retains standalone power recovery for refinery=%s', async (refinery) => {
  setActivePinia(createPinia());
  useColonyStore().data.disabled.a = true;
  const power = vi.spyOn(useMachineStore(), 'toggleMachineEnabled').mockResolvedValue(true);
  const queue = describeQueue(undefined, false, 1, 1, refinery);
  const view = render(ReplicatorQueue, { props: { siteId: 'a', queue, refinery } });
  await fireEvent.click(view.getByRole('button', { name: 'Power on' }));
  expect(power).toHaveBeenCalledExactlyOnceWith('a');
});
