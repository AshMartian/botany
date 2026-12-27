import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene } from '@babylonjs/core';
import { PerformanceService } from '@/services/PerformanceService';
import { useAppStore } from '@/stores/appStore';
let service: PerformanceService, engine: NullEngine, scene: Scene;
let callbacks: Map<number, FrameRequestCallback>, next: number, clock: number;
function frame(time: number) {
  const pending = [...callbacks.values()];
  callbacks.clear();
  pending.forEach((callback) => callback(time));
}
beforeEach(() => {
  setActivePinia(createPinia());
  callbacks = new Map();
  next = 0;
  clock = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callbacks.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  useAppStore().isPlayerSpawned = true;
  useAppStore().isWorldLoading = false;
  engine = new NullEngine();
  scene = new Scene(engine);
  service = new PerformanceService();
  service.attach(scene, 'surface');
});
afterEach(() => {
  service.stop();
  scene.dispose();
  engine.dispose();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
test('samples per-frame scene phases and zones without generating a sorted report', () => {
  expect(service.getFrameSample()).toBeNull();
  service.start();
  frame(100);
  clock = 10;
  const began = service.begin();
  clock = 14;
  service.end('terrain.geometry', began);
  frame(120);
  const sample = service.getFrameSample();
  expect(sample?.frameMs).toBe(20);
  expect(sample?.zones?.['terrain.geometry']).toBe(4);
  expect(sample?.animationMs).toBe(0);
  expect(sample?.renderMs).toBe(0);
  expect(sample?.gpuMs).toBeNull();
  frame(140);
  expect(service.getFrameSample()?.zones?.['terrain.geometry']).toBeUndefined();
  service.stop();
  expect(service.getFrameSample()?.frameMs).toBe(20);
});
test('retains bounded slow-frame evidence after it rolls out of the latest 600 frames', () => {
  service.start();
  frame(100);
  frame(400);
  let now = 400;
  for (let i = 0; i < 750; i++) {
    now += 16;
    frame(now);
  }
  const report = service.report() as any;
  expect(report.frames).toHaveLength(600);
  expect(report.slowestFrames.length).toBeLessThanOrEqual(24);
  expect(report.slowestFrames[0].frameMs).toBe(300);
  expect(report.session.frames).toBe(751);
  expect(report.session.measuredMs).toBe(12300);
});
test('loading intervals discard their zones and produce no stale benchmark sample', () => {
  service.start();
  frame(100);
  frame(120);
  useAppStore().isWorldLoading = true;
  clock = 10;
  const began = service.begin();
  clock = 90;
  service.end('setup.wait', began);
  frame(9000);
  expect(service.getFrameSample()).toBeNull();
  useAppStore().isWorldLoading = false;
  frame(10000);
  frame(10020);
  expect(service.getFrameSample()?.zones?.['setup.wait']).toBeUndefined();
});

test('survey attributes a live globe backdrop and drops stale scene counters when it pauses', () => {
  const globe = new Scene(engine);
  service.attach(globe, 'globe');
  service.setScope('survey');
  service.start();
  frame(100);
  frame(120);
  expect(service.getFrameSample()?.cpuMs).toBeNull();
  service.setSurveyBackdrop(true);
  frame(140);
  expect(service.getFrameSample()?.sceneScope).toBe('globe');
  expect(service.getFrameSample()?.cpuMs).not.toBeNull();
  service.setSurveyBackdrop(false);
  frame(160);
  expect(service.getFrameSample()?.sceneScope).toBeNull();
  expect(service.getFrameSample()?.cpuMs).toBeNull();
  globe.dispose();
});
