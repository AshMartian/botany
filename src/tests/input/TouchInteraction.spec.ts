import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene } from '@babylonjs/core';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import crosshairService from '@/services/CrosshairService';

let engine: NullEngine;
let collected = 0;
describe('touch interactions share gameplay validation', () => {
  beforeEach(async () => {
    setActivePinia(createPinia());
    engine = new NullEngine();
    globalThis.scene = new Scene(engine);
    collected = 0;
    await crosshairService.init();
    crosshairService.registerInteractionHandler({
      canInteract: () => true,
      getInteractionText: () => ['Collect sample', 'F', 1],
      onInteract: () => {
        collected++;
      },
    });
    usePlayerStore().setInteraction('Collect sample', 'F', 1);
  });
  afterEach(() => {
    crosshairService.dispose();
    engine.dispose();
    vi.useRealTimers();
  });
  it('allows the displayed action from a touch button without keyboard focus', () => {
    expect(crosshairService.interact('F')).toBe(true);
    expect(collected).toBe(1);
  });
  it('enforces the same cooldown for repeated taps', () => {
    vi.useFakeTimers();
    crosshairService.interact('F');
    crosshairService.interact('F');
    expect(collected).toBe(1);
    vi.advanceTimersByTime(500);
    crosshairService.interact('F');
    expect(collected).toBe(2);
  });
  it('rejects stale interaction buttons while the map is open', () => {
    useAppStore().setMapOpen(true);
    expect(crosshairService.interact('F')).toBe(false);
    expect(collected).toBe(0);
  });
});
