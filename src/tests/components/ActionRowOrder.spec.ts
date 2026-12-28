import '@/stores/terrainStore';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { cleanup, render } from '@testing-library/vue';
import { nextTick } from 'vue';
import CrosshairTooltip from '@/views/gui/CrosshairTooltip.vue';
import { useAppStore } from '@/stores/appStore';
import { usePlayerStore, type WorldAction } from '@/stores/playerStore';
import {
  clearActionFeedback,
  clearResourceFeedback,
  completeResourceAction,
  showActionFeedback,
} from '@/services/ActionFeedback';

const dig: WorldAction & { priority: number } = {
  key: 'F',
  icon: 'collect',
  text: 'Dig +1 regolith',
  displayText: 'Dig',
  resourceItemId: 'regolith',
  resourceDelta: 1,
  priority: 1,
};
beforeEach(() => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  useAppStore().isWorldLoading = false;
  usePlayerStore().interactions = [dig];
  clearActionFeedback();
  clearResourceFeedback();
});
afterEach(() => {
  cleanup();
  clearActionFeedback();
  clearResourceFeedback();
  vi.useRealTimers();
});
function before(a: Element | null, b: Element | null) {
  if (!a || !b) throw Error('Expected action row elements');
  expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
}
it('reads shortcut, action name, then resource icon and keeps the completion badge on that icon', async () => {
  const view = render(CrosshairTooltip, { props: { docked: true } });
  const button = view.getByRole('button', { name: dig.text });
  before(button.querySelector('kbd'), button.querySelector('.action-name'));
  before(button.querySelector('.action-name'), button.querySelector('.resource-item-icon'));
  completeResourceAction(dig, [{ itemId: 'regolith', delta: 3 }]);
  await nextTick();
  expect(button.querySelector('.resource-token .resource-quantity')?.textContent?.trim()).toBe(
    '+3'
  );
  expect(button.querySelector('.resource-quantity')?.getAttribute('data-phase')).toBe('completed');
  expect(button.getAttribute('aria-label')).toBe(dig.text);
});
it('places a generic action icon after its label', () => {
  usePlayerStore().interactions = [{ key: 'E', text: 'Open habitat', icon: 'info', priority: 1 }];
  const view = render(CrosshairTooltip);
  const button = view.getByRole('button', { name: 'Open habitat' });
  before(button.querySelector('kbd'), button.querySelector('.action-name'));
  before(button.querySelector('.action-name'), button.querySelector('.build-icon'));
});
it('omits the leading shortcut on touch until keyboard input is detected', async () => {
  const app = useAppStore();
  app.isMobile = true;
  app.keyboardDetected = false;
  const view = render(CrosshairTooltip);
  const button = view.getByRole('button', { name: dig.text });
  expect(button.querySelector('.action-status')).toBeNull();
  before(button.querySelector('.action-name'), button.querySelector('.resource-item-icon'));
  app.keyboardDetected = true;
  await nextTick();
  before(button.querySelector('kbd'), button.querySelector('.action-name'));
});
it('keeps the running cooldown before the caption and restores the shortcut afterwards', async () => {
  const view = render(CrosshairTooltip);
  const button = view.getByRole('button', { name: dig.text });
  showActionFeedback(dig, 600);
  await nextTick();
  before(button.querySelector('.cooldown-countdown'), button.querySelector('.action-name'));
  expect(button.querySelector('.cooldown-countdown')?.textContent).toBe('0.6s');
  expect(button.querySelector('.action-cooldown-fill')).not.toBeNull();
  vi.advanceTimersByTime(100);
  await nextTick();
  expect(button.querySelector('.cooldown-countdown')?.textContent).toBe('0.5s');
  vi.advanceTimersByTime(500);
  await nextTick();
  before(button.querySelector('kbd'), button.querySelector('.action-name'));
});
