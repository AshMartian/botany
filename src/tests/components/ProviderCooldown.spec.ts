import '@/stores/terrainStore';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { render, cleanup } from '@testing-library/vue';
import { nextTick } from 'vue';
import { NullEngine, Scene } from '@babylonjs/core';
import { usePlayerStore, type WorldAction } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useAppStore } from '@/stores/appStore';
import { Tool } from '@/models/inventory/Tool';
import crosshair from '@/services/CrosshairService';
import {
  observeActionCooldowns,
  clearActionFeedback,
  completeResourceAction,
  clearResourceFeedback,
} from '@/services/ActionFeedback';
import CrosshairTooltip from '@/views/gui/CrosshairTooltip.vue';
let engine: NullEngine;
const bore: WorldAction = { key: 'F', text: 'Bore terrain', displayText: 'Bore', icon: 'auger' };
beforeEach(async () => {
  vi.useFakeTimers();
  setActivePinia(createPinia());
  engine = new NullEngine();
  globalThis.scene = new Scene(engine);
  useAppStore().isMobile = true;
  useAppStore().keyboardDetected = true;
  useAppStore().isWorldLoading = false;
  await crosshair.init();
});
afterEach(() => {
  cleanup();
  crosshair.dispose();
  clearActionFeedback();
  clearResourceFeedback();
  globalThis.scene.dispose();
  engine.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const publish = (actions: WorldAction[]) => {
  observeActionCooldowns(actions);
  usePlayerStore().publishInteractions(actions.map((a) => ({ ...a, priority: 25 })));
};
it('disables the provider action and shows its real clock beyond the ordinary input debounce', async () => {
  const action = {
    ...bore,
    disabled: true,
    cooldown: { readyAt: Date.now() + 5000, durationMs: 5000 },
  };
  publish([action, { key: 'E', text: 'Inspect', icon: 'info' }]);
  const view = render(CrosshairTooltip);
  const button = view.getByRole('button', { name: 'Bore terrain' }) as HTMLButtonElement;
  expect(button.disabled).toBe(true);
  expect(button.querySelector('.cooldown-countdown')?.textContent).toBe('5.0s');
  expect(button.querySelector('.action-cooldown-fill')).toBeTruthy();
  expect(
    view.getByRole('button', { name: 'Inspect' }).querySelector('.cooldown-countdown')
  ).toBeNull();
  vi.advanceTimersByTime(600);
  await nextTick();
  expect(button.querySelector('.cooldown-countdown')?.textContent).toBe('4.4s');
  expect(crosshair.interact('F')).toBe(false);
  vi.advanceTimersByTime(4400);
  publish([{ ...bore }]);
  await nextTick();
  expect(button.disabled).toBe(false);
  expect(button.querySelector('.cooldown-countdown')).toBeNull();
});
it('retains a held action while its provider is busy/cooling and repeats only after the real deadline', () => {
  const pack = useInventoryStore();
  pack.items.push({
    ...new Tool('auger').serialize(),
    stackId: 'auger',
    position: { type: 'hotbar', index: 0 },
  });
  pack.activeHotbarSlot = 0;
  let readyAt = 0,
    calls = 0,
    pending = false;
  const offer = (): WorldAction => ({
    ...bore,
    disabled: pending || readyAt > Date.now(),
    cooldown: pending
      ? { readyAt: 0, durationMs: 0, pending: true }
      : { readyAt, durationMs: 5000 },
  });
  crosshair.registerInteractionHandler({
    canInteract: () => true,
    getActions: () => [offer()],
    onInteract: () => {
      calls++;
      pending = true;
      publish([offer()]);
    },
  });
  publish([offer()]);
  crosshair.beginHold('held', 'F');
  expect(calls).toBe(1);
  vi.advanceTimersByTime(500);
  expect(calls).toBe(1);
  const repeat = () => (crosshair as unknown as { repeatHeldActions(): void }).repeatHeldActions();
  repeat();
  pending = false;
  readyAt = Date.now() + 5000;
  publish([offer()]);
  vi.advanceTimersByTime(4900);
  repeat();
  expect(calls).toBe(1);
  vi.advanceTimersByTime(100);
  publish([offer()]);
  repeat();
  expect(calls).toBe(2);
  crosshair.endHold('held');
  vi.advanceTimersByTime(5000);
  publish([offer()]);
  repeat();
  expect(calls).toBe(2);
});
it('shows the actual ore gain inline on an unquoted Bore row and restores the auger icon afterwards', async () => {
  publish([bore]);
  const view = render(CrosshairTooltip);
  completeResourceAction(bore, [{ itemId: 'iron_ore', delta: 1 }]);
  await nextTick();
  expect(view.container.querySelector('.completed-resource-action')).toBeNull();
  expect(view.container.querySelector('[data-item-id="iron_ore"]')).toBeTruthy();
  expect(view.container.querySelector('[data-phase="completed"]')?.getAttribute('data-delta')).toBe(
    '1'
  );
  vi.advanceTimersByTime(1000);
  await nextTick();
  expect(view.container.querySelector('[data-item-id="iron_ore"]')).toBeNull();
  expect(
    view.getByRole('button', { name: 'Bore terrain' }).querySelector('.action-cooldown-fill')
  ).toBeNull();
});
