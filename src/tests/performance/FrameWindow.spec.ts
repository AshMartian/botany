import { describe, it, expect } from 'vitest';
import { FrameWindow } from '@/models/performance/FrameWindow';

describe('bounded frame-time evidence', () => {
  it('reports nearest-rank percentiles and frame-budget misses from actual intervals', () => {
    const frames = new FrameWindow(10);
    for (const frameMs of [16, 20, 40, 80]) frames.add({ frameMs, scope: 'surface', elapsedMs: 0 });
    const result = frames.summary();
    expect(result.samples).toBe(4);
    expect(result.p50Ms).toBe(20);
    expect(result.p95Ms).toBe(80);
    expect(result.p99Ms).toBe(80);
    expect(result.fps).toBeCloseTo(25.64, 2);
    expect(result.over33Ms).toBe(2);
    expect(result.over50Ms).toBe(1);
  });
  it('keeps only the newest samples rather than growing through a long play session', () => {
    const frames = new FrameWindow(3);
    for (const frameMs of [10, 20, 30, 40, 50])
      frames.add({ frameMs, scope: 'surface', elapsedMs: 0 });
    expect(frames.values().map((sample) => sample.frameMs)).toEqual([30, 40, 50]);
    expect(frames.summary().p50Ms).toBe(40);
  });
  it('does not turn unavailable timings or invalid intervals into healthy FPS', () => {
    const frames = new FrameWindow(5);
    for (const frameMs of [NaN, Infinity, 0, -1])
      frames.add({ frameMs, scope: 'surface', elapsedMs: 0 });
    expect(frames.summary().samples).toBe(0);
    expect(frames.summary().fps).toBeNull();
    expect(frames.summary().p95Ms).toBeNull();
  });
  it('keeps atlas and surface distributions distinguishable', () => {
    const frames = new FrameWindow(5);
    frames.add({ frameMs: 20, scope: 'surface', elapsedMs: 0 });
    frames.add({ frameMs: 90, scope: 'globe', elapsedMs: 1 });
    expect(frames.summary('surface').p95Ms).toBe(20);
    expect(frames.summary('globe').p95Ms).toBe(90);
    frames.clear();
    expect(frames.values()).toEqual([]);
  });
});
