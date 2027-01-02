import { socialState } from '@/services/shared/SocialClient';
import { gamepadUI } from '@/services/GamepadState';
import { sharedStatus } from '@/services/shared/SharedClient';
import { sharedActive } from '@/services/shared/WorldScope';
import { useBorerStore } from '@/stores/borerStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { usePlayerStore, type Forward } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useGuidanceStore } from '@/stores/guidanceStore';
import type { JoystickManagerOptions } from 'nipplejs';

export function isGameplayInputBlocked(): boolean {
  return useMachineStore().isOpen || isMovementBlocked();
}

function fieldInputBlocked(): boolean {
  const app = useAppStore();
  return (
    (sharedActive() && !['connected', 'saving'].includes(sharedStatus.connection)) ||
    socialState.chatOpen ||
    socialState.wheelOpen ||
    app.cinematicActive ||
    app.mapOpen ||
    app.menuOpen ||
    useGuidanceStore().journalOpen ||
    usePerformanceStore().panelOpen ||
    app.isWorldLoading ||
    !!useBorerStore().activeId ||
    useInventoryStore().isOpen
  );
}

function worldMovementBlocked(): boolean {
  const machine = useMachineStore();
  return (
    fieldInputBlocked() ||
    !!useBuildingStore().worldBuild ||
    useBuildingStore().isBuildModeActive ||
    (machine.isOpen && !machine.workshop)
  );
}

/** UI remains available while a controller owns focus or its virtual pointer. */
export function isWorldUIBlocked(): boolean {
  return useMachineStore().isOpen || worldMovementBlocked();
}
export function isMovementBlocked(): boolean {
  return (
    !!gamepadUI.editing ||
    gamepadUI.pointer ||
    !!gamepadUI.scope?.isConnected ||
    worldMovementBlocked()
  );
}

/** Look-area fingers own camera gestures; joystick and action fingers stay independent. */
export class CameraDrag {
  private pointer: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private listeners = new AbortController();
  private touches = new Map<number, { x: number; y: number }>();
  private pinched = false;
  private pinchDistance: number | null = null;

  private distance(): number {
    const [a, b] = [...this.touches.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  }

  constructor(
    private area: HTMLElement,
    mouse?: { start: (button: number) => void; tap: (button: number) => void },
    touchTap?: (x: number, y: number) => void,
    // The dedicated backdrop never requests lock, walks, places, or fires an action.
    menu?: {
      droneOrbit(dx: number, dy: number): void;
      dronePan?(dx: number, dy: number): void;
      controls?: Pick<import('@/services/DroneControls').DroneControls, 'touchDown' | 'touchMove' | 'touchUp'>;
      tap(event: PointerEvent): void;
    }
  ) {
    const blocked = menu ? () => !!gamepadUI.editing || fieldInputBlocked() : isMovementBlocked;
    const options = { passive: false, signal: this.listeners.signal };
    let button = 0,
      dragging = false,
      desktop = false;
    const begin = (e: PointerEvent) => {
      desktop = e.pointerType === 'mouse';
      button = e.button;
      dragging = false;
      this.pointer = e.pointerId;
      this.lastX = e.clientX;
      this.lastY = e.clientY;
    };
    area.addEventListener(
      'pointerdown',
      (e) => {
        if (blocked()) return;
        if (document.pointerLockElement) {
          if (menu) return;
          // Locked look never starts a drag. Route the two preview edits here,
          // leaving primary click to the placement service exactly once.
          if (
            document.pointerLockElement === area &&
            e.pointerType === 'mouse' &&
            (e.button === 1 || e.button === 2) &&
            useBuildingStore().isPlacing
          ) {
            e.preventDefault();
            mouse?.tap(e.button);
          }
          return;
        }
        const touch = e.pointerType === 'touch';
        // Trackpads can lose a release to a native menu or pointer-lock transition.
        // A fresh mouse press always starts from its current position.
        if (!touch && this.pointer !== null && !this.touches.size) this.reset();
        if (this.pointer !== null && (!touch || !this.touches.size)) return;
        if (
          e.pointerType === 'mouse' &&
          (e.button < 0 || e.button > 2 || (!mouse && !menu && e.button === 1))
        )
          return;
        e.preventDefault();
        if (useMachineStore().workshop)
          document.getElementById('canvas')?.focus({ preventScroll: true });
        if (touch) {
          this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
          menu?.controls?.touchDown(e);
          if (this.touches.size === 1) begin(e);
          else {
            this.pinched = true;
            dragging = true;
            this.pinchDistance = this.distance();
          }
        } else begin(e);
        if (desktop) mouse?.start(button);
        if (document.pointerLockElement) return this.reset();
        try {
          area.setPointerCapture?.(e.pointerId);
        } catch {
          // The window listeners below also work when an embed refuses capture.
        }
      },
      options
    );
    const move = (e: PointerEvent) => {
      if (e.pointerId !== this.pointer && !this.touches.has(e.pointerId)) return;
      if (
        document.pointerLockElement ||
        blocked() ||
        (desktop && !(e.buttons & (button === 1 ? 4 : button === 2 ? 2 : 1)))
      )
        return this.reset();
      if (this.touches.has(e.pointerId)) {
        this.touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (menu?.controls?.touchMove(e)) {
          e.preventDefault();
          return;
        }
        if (this.touches.size > 1) {
          e.preventDefault();
          const distance = this.distance();
          if (!menu && distance > 0 && this.pinchDistance && this.pinchDistance > 0)
            globalThis.camera?.zoomByRatio(this.pinchDistance / distance);
          this.pinchDistance = distance;
          return;
        }
      }
      const dx = e.clientX - this.lastX,
        dy = e.clientY - this.lastY;
      // A tap tolerates small jitter. Once a drag begins, returning to its
      // origin must never turn it back into a click.
      if (!dragging && dx * dx + dy * dy < (desktop ? 16 : 64)) return;
      dragging = true;
      e.preventDefault();
      this.lastX = e.clientX;
      this.lastY = e.clientY;
      if (menu && useBuildingStore().worldBuild) {
        if (menu.dronePan && (button === 2 || e.shiftKey)) menu.dronePan(dx, dy);
        else menu.droneOrbit(dx, dy);
        return;
      }
      const workshop = useMachineStore().workshop;
      if (workshop) {
        workshop.yaw += dx * 0.008;
        workshop.pitch = Math.max(-0.65, Math.min(1.35, workshop.pitch + dy * 0.006));
        return;
      }
      const player = usePlayerStore();
      if (player.selfPlayerId) player.setRotate(player.selfPlayerId, dy * 0.004, dx * 0.004);
    };
    const end = (e: PointerEvent) => {
      if (this.touches.has(e.pointerId)) {
        menu?.controls?.touchUp(e.pointerId);
        this.touches.delete(e.pointerId);
        if (e.type !== 'pointerup') this.pinched = true;
        if (this.touches.size) {
          this.pinched = true;
          const [id, point] = [...this.touches.entries()][0];
          this.pointer = id;
          this.lastX = point.x;
          this.lastY = point.y;
          this.pinchDistance = this.touches.size > 1 ? this.distance() : null;
          try {
            if (area.hasPointerCapture?.(e.pointerId)) area.releasePointerCapture(e.pointerId);
          } catch {
            /* The browser may already have released this finger. */
          }
          return;
        }
      }
      if (e.pointerId !== this.pointer) return;
      const click =
        e.type === 'pointerup' &&
        e.button === button &&
        !dragging &&
        !this.pinched &&
        (e.clientX - this.lastX) ** 2 + (e.clientY - this.lastY) ** 2 < (desktop ? 16 : 64) &&
        e.target === area &&
        !document.pointerLockElement &&
        (menu ? button === 0 && !blocked() : !isGameplayInputBlocked());
      this.reset();
      if (click) {
        if (menu) menu.tap(e);
        else if (touchTap && (!desktop || button === 0)) touchTap(e.clientX, e.clientY);
        else if (desktop) mouse?.tap(button);
      }
    };
    // The mobile look area also accepts synthetic, non-bubbling touch events.
    const surface = mouse || menu ? window : area;
    const gestureOptions = { ...options, capture: true };
    surface.addEventListener('pointermove', move as EventListener, gestureOptions);
    surface.addEventListener('pointerup', end as EventListener, gestureOptions);
    surface.addEventListener('pointercancel', end as EventListener, gestureOptions);
    area.addEventListener('lostpointercapture', end, options);
    if (mouse) area.addEventListener('auxclick', (e) => e.preventDefault(), options);
    window.addEventListener('blur', () => this.reset(), options);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) this.reset();
      },
      options
    );
  }

  reset() {
    const ids = new Set(this.touches.keys());
    if (this.pointer !== null) ids.add(this.pointer);
    this.pointer = null;
    this.touches.clear();
    this.pinched = false;
    this.pinchDistance = null;
    for (const id of ids) {
      try {
        if (this.area.hasPointerCapture?.(id)) this.area.releasePointerCapture(id);
      } catch {
        // The pointer may already have been cancelled by the browser.
      }
    }
  }

  dispose() {
    this.reset();
    this.listeners.abort();
  }
}

export default class ControllerJoystick {
  private look?: CameraDrag;
  private listeners = new AbortController();

  constructor(
    lookArea: HTMLElement | null = document.getElementById('controller_look'),
    tap?: (button: number) => void,
    touchTap?: (x: number, y: number) => void,
    private manual?: () => void
  ) {
    if (lookArea)
      this.look = new CameraDrag(
        lookArea,
        tap
          ? {
              start: () => document.getElementById('canvas')?.focus({ preventScroll: true }),
              tap,
            }
          : undefined,
        touchTap
      );
    const options = { signal: this.listeners.signal };
    window.addEventListener('blur', () => this.reset(), options);
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) this.reset();
      },
      options
    );
  }

  setForward(data: { distance: number; angle?: { degree: number } }): void {
    if (
      isMovementBlocked() ||
      !Number.isFinite(data.distance) ||
      data.distance <= 10 ||
      !Number.isFinite(data.angle?.degree)
    ) {
      this.moveEnd();
      return;
    }
    this.manual?.();
    const player = usePlayerStore();
    if (!player.selfPlayerId) return;
    const direction = this.getDirection(data.angle?.degree ?? 0);
    const forward: Forward = {
      ...direction,
      walk: data.distance <= 24,
      sprint: data.distance > 40,
      isMoving: true,
    };
    player.setForward(player.selfPlayerId, forward);
  }

  moveEnd(): void {
    const player = usePlayerStore();
    if (player.selfPlayerId)
      player.setForward(player.selfPlayerId, {
        left: false,
        right: false,
        back: false,
        front: false,
        isMoving: false,
        sprint: false,
      });
  }

  jump(held: boolean): void {
    if (held) this.manual?.();
    const player = usePlayerStore();
    if (player.selfPlayerId) player.setJump(player.selfPlayerId, held && !isMovementBlocked());
  }

  getDirection(degrees: number): Pick<Forward, 'front' | 'back' | 'left' | 'right'> {
    const deg = ((degrees % 360) + 360) % 360;
    return {
      front: deg >= 22.5 && deg < 157.5,
      back: deg >= 202.5 && deg < 337.5,
      left: deg >= 112.5 && deg < 247.5,
      right: deg >= 292.5 || deg < 67.5,
    };
  }

  getOptionsMove(
    zone: HTMLElement | null = document.getElementById('controller_box_move')
  ): JoystickManagerOptions {
    return {
      zone: zone ?? undefined,
      color: '#9bd8e8',
      mode: 'static',
      // The workshop moves and temporarily hides the stick during layout changes.
      dynamicPage: true,
      size: 110,
      position: { left: '50%', top: '50%' },
    };
  }

  reset(): void {
    this.manual?.();
    this.look?.reset();
    this.moveEnd();
    this.jump(false);
  }
  dispose(): void {
    this.reset();
    this.look?.dispose();
    this.listeners.abort();
  }
}
