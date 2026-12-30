import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AtlasPaintYield } from '@/models/navigation/AtlasPaintYield';

let frames: Map<number, FrameRequestCallback>;
beforeEach(() => {
  vi.useFakeTimers();
  frames = new Map();
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = frames.size; // Zero is also a valid cancellable handle.
    frames.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => frames.delete(id));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
function frame() {
  const pending = [...frames.values()];
  frames.clear();
  pending.forEach((callback) => callback(16));
}
it('resolves only in a task following the animation frame, not in the pre-paint frame callback', async () => {
  const yieldPoint = new AtlasPaintYield();
  const completed = vi.fn();
  void yieldPoint.ready.then(completed);
  await vi.advanceTimersByTimeAsync(0);
  expect(completed).not.toHaveBeenCalled();
  frame();
  await Promise.resolve();
  expect(completed).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(0);
  expect(completed).toHaveBeenCalledExactlyOnceWith(true);
  yieldPoint.cancel();
  expect(await yieldPoint.ready).toBe(true);
});
it.each(['before-frame', 'after-frame'] as const)(
  'cancels and settles readiness %s without deferred work',
  async (timing) => {
    const yieldPoint = new AtlasPaintYield();
    if (timing === 'after-frame') frame();
    yieldPoint.cancel();
    yieldPoint.cancel();
    expect(await yieldPoint.ready).toBe(false);
    expect(frames.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    frame();
    await vi.runAllTimersAsync();
    expect(await yieldPoint.ready).toBe(false);
  }
);
