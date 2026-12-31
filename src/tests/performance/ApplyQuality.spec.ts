import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { GlowLayer, NullEngine, Scene } from '@babylonjs/core';
import { bindQuality } from '@/models/performance/ApplyQuality';
import { usePerformanceStore } from '@/stores/performanceStore';
import { useAppStore } from '@/stores/appStore';
let scene: Scene;
let engine: NullEngine;
beforeEach(() => {
  localStorage.clear();
  setActivePinia(createPinia());
  engine = new NullEngine({
    renderWidth: 1200,
    renderHeight: 800,
    textureSize: 256,
    deterministicLockstep: false,
    lockstepMaxSteps: 4,
  });
  scene = new Scene(engine);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  localStorage.clear();
});
it('applies and restores effects and removes its watcher on scene disposal', () => {
  const scaling = vi.spyOn(engine, 'setHardwareScalingLevel');
  const glow = new GlowLayer('glow', scene);
  const store = usePerformanceStore();
  store.setMode('high');
  bindQuality(scene, true);
  expect(scene.shadowsEnabled).toBe(true);
  expect(glow.isEnabled).toBe(true);
  store.setMode('low');
  expect(scaling).toHaveBeenLastCalledWith(1.5);
  expect(scene.shadowsEnabled).toBe(false);
  expect(glow.isEnabled).toBe(false);
  expect(scene.fogEnd).toBe(250);
  store.setMode('high');
  expect(scaling).toHaveBeenLastCalledWith(1);
  expect(glow.isEnabled).toBe(true);
  scene.dispose();
  store.setMode('low');
  expect(scaling).toHaveBeenLastCalledWith(1);
});
it('persists a manual preference while auto chooses conservatively for touch', async () => {
  useAppStore().isMobile = true;
  const store = usePerformanceStore();
  expect(store.quality).toBe('low');
  const pending = store.setMode('balanced');
  expect(store.quality).toBe('balanced');
  await pending;
  setActivePinia(createPinia());
  expect(usePerformanceStore().mode).toBe('balanced');
});
