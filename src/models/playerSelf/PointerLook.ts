/** One lock request per canvas at a time, shared by gameplay, inventory and construction. */
const owners = new WeakMap<HTMLElement, PointerLook>();

export function requestGamePointer() {
  const canvas = document.getElementById('canvas');
  if (canvas) owners.get(canvas)?.request();
}

export class PointerLook {
  private timeout?: number;
  private listeners = new AbortController();
  private denied = false;
  private generation = 0;
  private locked = false;
  private releasingForControls = false;
  private nativeRelease = -Infinity;

  constructor(
    private canvas: HTMLElement,
    private acquired: () => void
  ) {
    owners.set(canvas, this);
    const options = { signal: this.listeners.signal };
    document.addEventListener('pointerlockchange', this.change, options);
    document.addEventListener('pointerlockerror', this.fail, options);
    this.denied = typeof canvas.requestPointerLock !== 'function';
    this.change();
  }
  private clear() {
    ++this.generation;
    window.clearTimeout(this.timeout);
    this.timeout = undefined;
  }
  private change = () => {
    this.clear();
    const locked = document.pointerLockElement === this.canvas;
    if (this.locked && !locked) {
      this.nativeRelease = this.releasingForControls ? -Infinity : performance.now();
      this.releasingForControls = false;
    }
    this.locked = locked;
    if (locked) {
      this.nativeRelease = -Infinity;
      this.denied = false;
      this.canvas.dataset.lookMode = 'locked';
      this.acquired();
    } else this.canvas.dataset.lookMode = this.denied ? 'drag' : 'free';
  };
  private fail = () => {
    if (this.timeout === undefined || document.pointerLockElement === this.canvas) return;
    this.clear();
    this.denied = true;
    this.canvas.dataset.lookMode = 'drag';
  };
  /** First Escape releases mouse-look for HUD editing; the next cancels construction. */
  releaseForControls() {
    if (document.pointerLockElement === this.canvas) {
      this.releasingForControls = true;
      this.nativeRelease = -Infinity;
      document.exitPointerLock?.();
      return true;
    }
    // Browsers can release the native lock before delivering the Escape key.
    const released = performance.now() - this.nativeRelease < 500;
    this.nativeRelease = -Infinity;
    return released;
  }
  request() {
    this.canvas.focus({ preventScroll: true });
    if (this.denied || document.pointerLockElement || this.timeout !== undefined) return;
    const generation = this.generation;
    // Some webviews expose the API but never resolve or fire an error.
    this.timeout = window.setTimeout(this.fail, 1200);
    try {
      Promise.resolve(this.canvas.requestPointerLock()).catch(() => {
        if (this.generation === generation) this.fail();
      });
    } catch {
      this.fail();
    }
  }
  dispose() {
    this.clear();
    this.listeners.abort();
    owners.delete(this.canvas);
    delete this.canvas.dataset.lookMode;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock?.();
  }
}
