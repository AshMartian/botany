import { FreeCamera, Vector3, type Scene } from '@babylonjs/core';
export type PioneerCameraMode = 'Chase' | 'Orbit' | 'Overhead';
export interface PioneerFlightCamera {
  camera: FreeCamera;
  readonly mode: PioneerCameraMode;
  update(position: Vector3, heading?: number, dt?: number): void;
  setMode(mode: PioneerCameraMode): void;
  cycle(): PioneerCameraMode;
  setEnabled(enabled: boolean): void;
  dispose(): void;
}
interface View {
  azimuth: number;
  elevation: number;
  distance: number;
}
const modes: PioneerCameraMode[] = ['Chase', 'Orbit', 'Overhead'];
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
/** Canvas-only gestures preserve orbit while following the ship. No default
 * FreeCamera input competes with the throttle, attitude keys or HUD controls. */
export function createPioneerFlightCamera(
  scene: Scene,
  options: { canvas?: HTMLElement | null; mode?: PioneerCameraMode } = {}
): PioneerFlightCamera {
  const canvas =
    options.canvas === undefined ? scene.getEngine().getRenderingCanvas() : options.canvas;
  const camera = new FreeCamera('Pioneer flight camera', Vector3.Zero(), scene);
  camera.minZ = 0.1;
  camera.maxZ = 6000;
  camera.fov = 0.75;
  camera.inputs.clear();
  const previousTouchAction = canvas?.style.touchAction;
  if (canvas) canvas.style.touchAction = 'none';
  const views: Record<PioneerCameraMode, View> = {
    Chase: { azimuth: Math.atan2(-18, 25), elevation: 0.315, distance: 32.4 },
    Orbit: { azimuth: 0.85, elevation: 0.5, distance: 40 },
    Overhead: { azimuth: 0.6, elevation: 1.36, distance: 56 },
  };
  let mode = options.mode ?? 'Chase',
    enabled = true,
    disposed = false;
  const pointers = new Map<number, { x: number; y: number }>();
  const active = () => enabled && !disposed && scene.activeCamera === camera;
  function gesture() {
    const p = [...pointers.values()];
    if (!p.length) return null;
    if (p.length === 1) return { ...p[0], distance: 0 };
    return {
      x: (p[0].x + p[1].x) / 2,
      y: (p[0].y + p[1].y) / 2,
      distance: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y),
    };
  }
  function release() {
    const ids = [...pointers.keys()];
    pointers.clear();
    for (const id of ids) {
      try {
        canvas?.releasePointerCapture?.(id);
      } catch {
        /* Capture already lost. */
      }
    }
  }
  function down(e: PointerEvent) {
    if (!active() || (e.button !== 0 && e.button !== 2)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      canvas?.setPointerCapture?.(e.pointerId);
    } catch {
      /* Synthetic pointer. */
    }
    e.preventDefault();
  }
  function move(e: PointerEvent) {
    if (!active() || !pointers.has(e.pointerId)) return;
    const a = gesture();
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const b = gesture();
    if (!a || !b) return;
    const v = views[mode];
    v.azimuth -= (b.x - a.x) * 0.006;
    v.elevation = clamp(v.elevation + (b.y - a.y) * 0.005, mode === 'Overhead' ? 0.9 : 0.08, 1.52);
    if (a.distance > 2 && b.distance > 2)
      v.distance = clamp((v.distance * a.distance) / b.distance, 16, 110);
    e.preventDefault();
  }
  function up(e: PointerEvent) {
    if (!pointers.delete(e.pointerId)) return;
    try {
      canvas?.releasePointerCapture?.(e.pointerId);
    } catch {
      /* Already released. */
    }
  }
  function wheel(e: WheelEvent) {
    if (!active()) return;
    views[mode].distance = clamp(
      views[mode].distance *
        Math.exp(
          clamp(e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 200 : 1), -500, 500) *
            0.0015
        ),
      16,
      110
    );
    e.preventDefault();
  }
  function context(e: Event) {
    if (active()) e.preventDefault();
  }
  const listeners: Array<[string, EventListener]> = [
    ['pointerdown', down as EventListener],
    ['pointermove', move as EventListener],
    ['pointerup', up as EventListener],
    ['pointercancel', up as EventListener],
    ['lostpointercapture', up as EventListener],
    ['wheel', wheel as EventListener],
    ['contextmenu', context],
  ];
  for (const [t, h] of listeners) canvas?.addEventListener(t, h, { passive: false });
  window.addEventListener('blur', release);
  const handle: PioneerFlightCamera = {
    camera,
    get mode() {
      return mode;
    },
    setMode(n) {
      if (!modes.includes(n)) return;
      mode = n;
      release();
    },
    cycle() {
      mode = modes[(modes.indexOf(mode) + 1) % 3];
      release();
      return mode;
    },
    setEnabled(v) {
      enabled = v;
      if (!v) release();
    },
    update(p, heading = 0) {
      if (disposed) return;
      const v = views[mode],
        a = v.azimuth + (mode === 'Chase' ? heading : 0),
        centre = p.add(new Vector3(0, 4, 0));
      camera.position.copyFrom(
        centre.add(
          new Vector3(
            Math.sin(a) * Math.cos(v.elevation),
            Math.sin(v.elevation),
            Math.cos(a) * Math.cos(v.elevation)
          ).scale(v.distance)
        )
      );
      const hud = typeof document === 'undefined' ? null : document.querySelector('.flight-hud');
      const height = canvas?.getBoundingClientRect().height || scene.getEngine().getRenderHeight();
      const reserved =
        height > 0 ? clamp((hud?.getBoundingClientRect().height ?? 0) / height, 0, 0.7) : 0;
      // Shift along camera-up so the overhead view also clears the actual HUD.
      const screenUp = new Vector3(
        -Math.sin(a) * Math.sin(v.elevation),
        Math.cos(v.elevation),
        -Math.cos(a) * Math.sin(v.elevation)
      );
      camera.upVector.copyFrom(screenUp);
      camera.setTarget(
        centre.subtract(screenUp.scale(reserved * v.distance * Math.tan(camera.fov / 2)))
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      release();
      for (const [t, h] of listeners) canvas?.removeEventListener(t, h);
      window.removeEventListener('blur', release);
      scene.onDisposeObservable.remove(sceneDisposal);
      if (canvas && canvas.style.touchAction === 'none')
        canvas.style.touchAction = previousTouchAction ?? '';
      camera.dispose();
    },
  };
  const sceneDisposal = scene.onDisposeObservable.add(() => handle.dispose());
  return handle;
}
