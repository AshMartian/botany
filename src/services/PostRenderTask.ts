import type { Scene } from '@babylonjs/core';

/** One periodic job at a time, in a task after the current render callback.
 * Waiting for storage never queues a catch-up burst. Disposal cancels work that
 * has not started; an in-flight transaction is allowed to finish durably.
 */
export function postRenderTask(scene: Scene, run: () => void | Promise<void>) {
  let pending = false;
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let afterRender: ReturnType<Scene['onAfterRenderObservable']['addOnce']>;
  scene.onDisposeObservable.addOnce(() => {
    disposed = true;
    if (timer !== undefined) clearTimeout(timer);
    if (afterRender) scene.onAfterRenderObservable.remove(afterRender);
  });
  return () => {
    if (pending || disposed) return false;
    pending = true;
    afterRender = scene.onAfterRenderObservable.addOnce(() => {
      afterRender = null;
      // A timer from rAF runs after that callback has returned, leaving the
      // browser a paint opportunity before periodic simulation/save work.
      timer = setTimeout(async () => {
        timer = undefined;
        if (disposed) return;
        try {
          await run();
        } catch (error) {
          console.error('Periodic colony update failed', error);
        } finally {
          pending = false;
        }
      }, 0);
    });
    return true;
  };
}
