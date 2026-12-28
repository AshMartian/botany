import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { render, cleanup } from '@testing-library/vue';
import { nextTick } from 'vue';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene } from '@babylonjs/core';
import ActionLabel from '@/views/gui/ActionLabel.vue';
import CrosshairTooltip from '@/views/gui/CrosshairTooltip.vue';
import {
  completeResourceAction,
  clearResourceFeedback,
  resourceFeedback,
  resourceFeedbackKey,
  resourceReceipt,
  type ReportResourceChange,
} from '@/services/ActionFeedback';
import { crosshairService } from '@/services/CrosshairService';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
const action = {
  key: 'F',
  text: 'Mine iron up to 2',
  displayText: 'Mine ≤2',
  icon: 'collect' as const,
  targetId: 'deposit-a',
  resourceItemId: 'iron',
  resourceDelta: 2,
};
beforeEach(() => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  clearResourceFeedback();
});
afterEach(() => {
  cleanup();
  clearResourceFeedback();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it('pulses the committed amount, restarts on every completion, and expires back to its quote', async () => {
  const view = render(ActionLabel, { props: { action } });
  const badge = () => view.container.querySelector('.resource-quantity') as HTMLElement;
  expect(badge().dataset.phase).toBe('preview');
  completeResourceAction(action, [{ itemId: 'iron', delta: 1 }]);
  await nextTick();
  expect(badge().dataset.delta).toBe('1');
  expect(badge().classList.contains('completed')).toBe(true);
  const first = badge();
  completeResourceAction(action, [{ itemId: 'iron', delta: 2 }]);
  await nextTick();
  expect(badge()).not.toBe(first);
  expect(badge().dataset.delta).toBe('2');
  vi.advanceTimersByTime(1000);
  await nextTick();
  expect(badge().dataset.phase).toBe('preview');
  expect(resourceReceipt.action).toBeNull();
});

it('scopes outcomes to the resource and target and uses negative amounts for consumption', async () => {
  const cost = {
    ...action,
    text: 'Raise with 3 regolith',
    displayText: 'Raise',
    resourceIntent: 'Raise',
    resourceItemId: 'regolith',
    resourceDelta: -3,
  };
  const view = render(ActionLabel, { props: { action: cost } });
  completeResourceAction({ ...cost, targetId: 'elsewhere' }, [{ itemId: 'regolith', delta: -1 }]);
  await nextTick();
  expect(view.container.querySelector('[data-phase="completed"]')).toBeNull();
  completeResourceAction(cost, [{ itemId: 'regolith', delta: -2 }]);
  await nextTick();
  expect(view.container.querySelector('.completed.cost')?.getAttribute('data-delta')).toBe('-2');
  completeResourceAction(cost, [
    { itemId: 'regolith', delta: 0 },
    { itemId: 'regolith', delta: NaN },
  ]);
  expect(resourceFeedback.get(resourceFeedbackKey(cost))?.delta).toBe(-2);
});

it('does not replay an old pulse when its action remounts during the receipt lifetime', async () => {
  completeResourceAction(action, [{ itemId: 'iron', delta: 1 }]);
  vi.advanceTimersByTime(700);
  const view = render(ActionLabel, { props: { action } });
  expect(
    (view.container.querySelector('.resource-quantity') as HTMLElement).style.getPropertyValue(
      '--pulse-offset'
    )
  ).toBe('-700ms');
});

it('waits for an explicit completed transaction and drops callbacks from a disposed game', async () => {
  const engine = new NullEngine();
  globalThis.scene = new Scene(engine);
  await crosshairService.init();
  let report: ReportResourceChange | undefined;
  crosshairService.registerInteractionHandler({
    canInteract: () => true,
    getActions: () => [action],
    onInteract: (_hit, _key, notify) => {
      report = notify;
    },
  });
  usePlayerStore().publishInteractions([{ ...action, priority: 1 }]);
  crosshairService.interact('F');
  expect(resourceFeedback.size).toBe(0);
  report?.([{ itemId: 'iron', delta: 1 }]);
  expect(resourceFeedback.get(resourceFeedbackKey(action))?.delta).toBe(1);
  crosshairService.dispose();
  report?.([{ itemId: 'iron', delta: 99 }]);
  expect(resourceFeedback.size).toBe(0);
  engine.dispose();
});

it('keeps a completed pickup visible as a read-only receipt after the target disappears', async () => {
  useAppStore().isMobile = true;
  const view = render(CrosshairTooltip);
  completeResourceAction(action, [{ itemId: 'iron', delta: 1 }]);
  await nextTick();
  expect(view.getByLabelText('Completed resource action').textContent).toContain('Gained');
  expect(view.queryByRole('button')).toBeNull();
  expect(view.container.querySelector('[data-phase="completed"]')?.getAttribute('data-delta')).toBe(
    '1'
  );
  vi.advanceTimersByTime(1000);
  await nextTick();
  expect(view.queryByLabelText('Completed resource action')).toBeNull();
});
