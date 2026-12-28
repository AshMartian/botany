import { rememberHandledPointer } from './HandledTouchClick';

/** A touch action owns its pointer independently of joystick and camera fingers. */
export class TouchActionGesture {
  private pointers = new Map<
    number,
    {
      token: string;
      x: number;
      y: number;
      moved: boolean;
      target: EventTarget | null;
      lastX: number;
      lastY: number;
      pointerType: string;
      held: boolean;
      stop?: () => void;
    }
  >();
  private clicks = new WeakMap<EventTarget, number>();
  private touchClickUntil = 0;
  private blur = () => this.clear();
  private visibility = () => {
    if (document.hidden) this.clear();
  };
  private release = (event: PointerEvent) => {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer?.held) return;
    pointer.lastX = event.clientX;
    pointer.lastY = event.clientY;
    this.cancel(event);
  };
  constructor() {
    window.addEventListener('blur', this.blur);
    document.addEventListener('visibilitychange', this.visibility);
    window.addEventListener('pointerup', this.release, true);
    window.addEventListener('pointercancel', this.release, true);
  }
  start(event: PointerEvent, token: string): void {
    if (event.pointerType !== 'touch') {
      if (event.currentTarget) this.clicks.delete(event.currentTarget);
      this.touchClickUntil = 0;
      return;
    }
    this.begin(event, token);
  }
  /** Action buttons start immediately, then repeat through the shared gameplay cooldown. */
  hold(event: PointerEvent, token: string, start: () => void, stop: () => void): void {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    this.begin(event, token, stop);
    rememberHandledPointer(event.pointerId, event.clientX, event.clientY, event.pointerType);
    start();
  }
  private begin(event: PointerEvent, token: string, stop?: () => void): void {
    this.pointers.get(event.pointerId)?.stop?.();
    event.preventDefault();
    this.touchClickUntil = performance.now() + 800;
    const target = event.currentTarget as HTMLElement | null;
    this.pointers.set(event.pointerId, {
      token,
      x: event.clientX,
      y: event.clientY,
      moved: false,
      lastX: event.clientX,
      lastY: event.clientY,
      target,
      pointerType: event.pointerType,
      held: !!stop,
      stop,
    });
    if (target) this.clicks.set(target, performance.now() + 800);
    try {
      target?.setPointerCapture?.(event.pointerId);
    } catch {
      // An embed may refuse capture; only a release on this same button can activate it.
    }
  }
  move(event: PointerEvent): void {
    const pointer = this.pointers.get(event.pointerId);
    if (pointer) {
      if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= 8)
        pointer.moved = true;
      if (pointer.moved && pointer.stop) {
        pointer.stop();
        pointer.stop = undefined;
      }
      pointer.lastX = event.clientX;
      pointer.lastY = event.clientY;
    }
  }
  end(event: PointerEvent, token: string, activate: () => void): void {
    const pointer = this.pointers.get(event.pointerId);
    if (!pointer) return;
    this.move(event);
    this.pointers.delete(event.pointerId);
    this.touchClickUntil = performance.now() + 800;
    if (pointer.target) this.clicks.set(pointer.target, performance.now() + 800);
    event.preventDefault();
    rememberHandledPointer(event.pointerId, event.clientX, event.clientY, pointer.pointerType);
    pointer.stop?.();
    if (
      !pointer.held &&
      !pointer.moved &&
      pointer.token === token &&
      pointer.target === event.currentTarget
    )
      activate();
  }
  cancel(event: PointerEvent): void {
    const pointer = this.pointers.get(event.pointerId);
    this.pointers.delete(event.pointerId);
    if (pointer) this.touchClickUntil = performance.now() + 800;
    if (pointer) {
      pointer.stop?.();
      rememberHandledPointer(event.pointerId, pointer.lastX, pointer.lastY, pointer.pointerType);
    }
    if (pointer?.target) this.clicks.set(pointer.target, performance.now() + 800);
  }
  click(event: MouseEvent, activate: () => void): void {
    const pointerType = (event as PointerEvent).pointerType;
    // Keyboard/assistive activation has detail=0. A later mouse click remains independent.
    if (
      event.detail &&
      pointerType !== 'mouse' &&
      event.currentTarget &&
      Math.max(this.touchClickUntil, this.clicks.get(event.currentTarget) ?? 0) > performance.now()
    ) {
      event.preventDefault();
      return;
    }
    activate();
  }
  clear(): void {
    if (this.pointers.size) this.touchClickUntil = Infinity;
    for (const [id, pointer] of this.pointers) {
      pointer.stop?.();
      rememberHandledPointer(id, pointer.lastX, pointer.lastY, pointer.pointerType);
      if (pointer.target) this.clicks.set(pointer.target, Infinity);
    }
    this.pointers.clear();
  }
  dispose(): void {
    this.clear();
    window.removeEventListener('blur', this.blur);
    document.removeEventListener('visibilitychange', this.visibility);
    window.removeEventListener('pointerup', this.release, true);
    window.removeEventListener('pointercancel', this.release, true);
  }
}
