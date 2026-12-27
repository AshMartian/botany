import { ORBIT_RADIANS_PER_PIXEL, type ConstructionView } from './ConstructionView';

type Point = { x: number; y: number };
type Controls = Pick<ConstructionView, 'pan' | 'orbit' | 'zoom'>;
const keys: Record<string, Point> = {
  KeyW: { x: 0, y: 1 },
  KeyS: { x: 0, y: -1 },
  KeyA: { x: 1, y: 0 },
  KeyD: { x: -1, y: 0 },
};
keys.ArrowUp = keys.KeyW;
keys.ArrowDown = keys.KeyS;
keys.ArrowLeft = keys.KeyA;
keys.ArrowRight = keys.KeyD;

/** One navigation stream for all construction tools. A second finger takes ownership
 * of both contacts until the last one lifts, including across pointer cancellation. */
export class DroneControls {
  private held = new Set<string>();
  private touches = new Map<number, Point>();
  private multitouch = false;
  private frame = 0;
  private previous = 0;

  constructor(
    private view: Controls,
    private refresh: () => void,
    private blocked: () => boolean
  ) {}

  keyDown(event: KeyboardEvent) {
    const direction = keys[event.code];
    if (!direction) return false;
    event.preventDefault();
    if (this.blocked() || event.repeat) return true;
    this.held.add(event.code);
    // A tap can start and finish between animation frames.
    if (this.held.size === 1) {
      const step = window.innerHeight * 0.01;
      this.view.pan(direction.x * step, direction.y * step);
      this.refresh();
    }
    if (!this.frame) {
      this.previous = performance.now();
      this.frame = requestAnimationFrame(this.tick);
    }
    return true;
  }

  keyUp = (event: KeyboardEvent) => {
    this.held.delete(event.code);
  };

  private tick = (now: number) => {
    this.frame = 0;
    if (this.blocked()) this.held.clear();
    if (!this.held.size) return;
    const dt = Math.min(0.06, Math.max(0, now - this.previous) / 1000);
    this.previous = now;
    let x = 0,
      y = 0;
    for (const code of this.held) {
      const point = keys[code];
      x += point.x;
      y += point.y;
    }
    if (x || y) {
      const pixels = (dt * window.innerHeight * 0.62) / Math.hypot(x, y);
      this.view.pan(x * pixels, y * pixels);
      this.refresh();
    }
    this.frame = requestAnimationFrame(this.tick);
  };

  wheel(event: WheelEvent) {
    if (this.blocked() || !event.deltaY) return;
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? window.innerHeight : 1;
    const step = Math.min(0.42, Math.max(-0.42, event.deltaY * unit * 0.00135));
    this.view.zoom(Math.exp(step), event.clientX, event.clientY);
    this.refresh();
  }

  touchDown(event: PointerEvent) {
    if (event.pointerType !== 'touch') return false;
    this.touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (this.touches.size > 1) this.multitouch = true;
    return this.multitouch;
  }

  touchMove(event: PointerEvent) {
    const point = this.touches.get(event.pointerId);
    if (!point) return false;
    const next = { x: event.clientX, y: event.clientY };
    this.touches.set(event.pointerId, next);
    if (!this.multitouch) return false;
    if (this.touches.size !== 2) return true;
    const [a, b] = this.touches.values();
    const other = next === a ? b : a;
    const x = (other.x + point.x) / 2,
      y = (other.y + point.y) / 2;
    const dx = (next.x - point.x) / 2,
      dy = (next.y - point.y) / 2;
    this.view.pan(dx, dy, x, y);
    const u = point.x - other.x,
      v = point.y - other.y;
    const p = next.x - other.x,
      q = next.y - other.y;
    const before = Math.hypot(u, v),
      after = Math.hypot(p, q);
    // Ignore unstable twist/scale when the contacts cross.
    if (Math.min(before, after) >= 28) {
      this.view.zoom(before / after, x + dx, y + dy);
      const angle = Math.atan2(u * q - v * p, u * p + v * q);
      this.view.orbit(-angle / ORBIT_RADIANS_PER_PIXEL, 0, x + dx, y + dy);
    }
    this.refresh();
    return true;
  }

  touchUp(id: number) {
    if (!this.touches.delete(id)) return false;
    const consumed = this.multitouch;
    if (!this.touches.size) this.multitouch = false;
    return consumed;
  }

  reset() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.held.clear();
    this.touches.clear();
    this.multitouch = false;
  }
}
