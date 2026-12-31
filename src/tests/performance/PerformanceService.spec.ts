import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene } from '@babylonjs/core';
import { PerformanceService } from '@/services/PerformanceService';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';

let service: PerformanceService;
let engine: NullEngine;
let scene: Scene;
let callbacks: Map<number, FrameRequestCallback>;
let next: number;
function frame(time: number) {
  const entries = [...callbacks.values()];
  callbacks.clear();
  entries.forEach((callback) => callback(time));
}
beforeEach(() => {
  setActivePinia(createPinia());
  next = 0;
  callbacks = new Map();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    callbacks.set(++next, callback);
    return next;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => callbacks.delete(id));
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
  vi.unstubAllGlobals();
});
describe('performance capture lifecycle', () => {
  it('excludes loading gaps and keeps scope summaries separate', () => {
    service.start();
    frame(100);
    frame(120);
    useAppStore().isWorldLoading = true;
    frame(9000);
    useAppStore().isWorldLoading = false;
    frame(10000);
    frame(10040);
    service.setScope('survey');
    frame(11000);
    frame(11030);
    expect(service.snapshot(true).summary.samples).toBe(1);
    const report = service.report() as any;
    expect(report.scopes.surface.samples).toBe(2);
    expect(report.scopes.surface.p95Ms).toBe(40);
    expect(report.scopes.survey.p50Ms).toBe(30);
    expect(report.snapshot.scene).toBeNull();
  });
  it('stops RAF and instrumentation on disposal and can restart cleanly', () => {
    service.start();
    frame(100);
    frame(120);
    service.stop();
    expect(callbacks.size).toBe(0);
    expect(usePerformanceStore().recording).toBe(false);
    expect(service.snapshot().summary.samples).toBe(1);
    expect(service.snapshot(true)).toBe(service.snapshot());
    service.start();
    expect(service.snapshot(true).summary.samples).toBe(0);
    scene.dispose();
    expect(callbacks.size).toBe(0);
    expect(usePerformanceStore().recording).toBe(false);
  });
});

it('keeps stopped worker diagnostics detached and labels terrain asset health separately from frame CPU', () => {
  scene.metadata = {
    excavationWorker: {
      completed: 2,
      pendingJobs: 0,
      failed: 0,
      maxElapsedMs: 700,
      lastElapsedMs: 700,
      phases: {},
    },
  };
  service.start();
  frame(100);
  frame(120);
  service.stop();
  const snapshot = service.snapshot();
  expect(snapshot.terrainWorker?.maxElapsedMs).toBe(700);
  expect(snapshot.terrainAssets).toEqual({ expected: 6, observed: 0, ready: 0, failed: 0 });
  scene.metadata.excavationWorker.maxElapsedMs = 1400;
  expect(service.snapshot().terrainWorker?.maxElapsedMs).toBe(700);
});
