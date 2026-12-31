import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Observable, type Scene } from '@babylonjs/core';
import { postRenderTask } from '@/services/PostRenderTask';

function fixture(run: () => void | Promise<void>) {
  const scene = {
    onAfterRenderObservable: new Observable<Scene>(),
    onDisposeObservable: new Observable<Scene>(),
  } as Scene;
  return {
    schedule: postRenderTask(scene, run),
    render: () => scene.onAfterRenderObservable.notifyObservers(scene),
    dispose: () => scene.onDisposeObservable.notifyObservers(scene),
  };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it('leaves rendering first and coalesces ticks through the durable commit', async () => {
  let finish!: () => void;
  const run = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      })
  );
  const task = fixture(run);
  expect(task.schedule()).toBe(true);
  expect(task.schedule()).toBe(false);
  await vi.advanceTimersByTimeAsync(0);
  expect(run).not.toHaveBeenCalled();
  task.render();
  expect(run).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(0);
  expect(run).toHaveBeenCalledTimes(1);
  expect(task.schedule()).toBe(false);
  task.render();
  await vi.advanceTimersByTimeAsync(1000);
  expect(run).toHaveBeenCalledTimes(1);
  finish();
  await Promise.resolve();
  expect(task.schedule()).toBe(true);
  task.dispose();
});

it.each(['before-render', 'after-render'])(
  'cancels a not-yet-started tick on disposal %s',
  async (when) => {
    const run = vi.fn();
    const task = fixture(run);
    task.schedule();
    if (when === 'after-render') task.render();
    task.dispose();
    task.render();
    await vi.runAllTimersAsync();
    expect(run).not.toHaveBeenCalled();
    expect(task.schedule()).toBe(false);
  }
);

it('lets an in-flight commit finish on disposal', async () => {
  let finish!: () => void;
  const committed = vi.fn();
  const task = fixture(async () => {
    await new Promise<void>((resolve) => {
      finish = resolve;
    });
    committed();
  });
  task.schedule();
  task.render();
  await vi.advanceTimersByTimeAsync(0);
  task.dispose();
  finish();
  await Promise.resolve();
  expect(committed).toHaveBeenCalledOnce();
  expect(task.schedule()).toBe(false);
});

it('can run again after a failed job without an unhandled rejection', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const task = fixture(async () => {
      throw Error('storage unavailable');
    });
    task.schedule();
    task.render();
    await vi.runAllTimersAsync();
    expect(error).toHaveBeenCalledOnce();
    expect(task.schedule()).toBe(true);
    task.dispose();
  } finally {
    error.mockRestore();
  }
});
