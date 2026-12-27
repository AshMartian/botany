import { usePerformanceStore } from '@/stores/performanceStore';
import { usePlayerStore, type Forward } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import type { JoystickManagerOptions } from 'nipplejs';

export function isGameplayInputBlocked(): boolean {
  return useMachineStore().isOpen || isMovementBlocked();
}

export function isMovementBlocked(): boolean {
  const app = useAppStore();
  const machine = useMachineStore();
  return (
    app.mapOpen ||
    app.menuOpen ||
    usePerformanceStore().panelOpen ||
    app.isWorldLoading ||
    useInventoryStore().isOpen ||
    !!useBuildingStore().worldBuild ||
    useBuildingStore().isBuildModeActive ||
    (machine.isOpen && !machine.workshop)
  );
}

/** Own exactly one look pointer so a second thumb can steer or jump. */
export class CameraDrag {
  private pointer: number | null = null;
  private lastX = 0;
  private lastY = 0;
  private listeners = new AbortController();

  constructor(private area: HTMLElement) {
    const options = { passive: false, signal: this.listeners.signal };
    area.addEventListener(
      'pointerdown',
      (event) => {
        if (
          (event.pointerType === 'mouse' && event.button !== 0) ||
          this.pointer !== null ||
          document.pointerLockElement ||
          isMovementBlocked()
        )
          return;
        event.preventDefault();
        if (useMachineStore().workshop)
          document.getElementById('canvas')?.focus({ preventScroll: true });
        this.pointer = event.pointerId;
        this.lastX = event.clientX;
        this.lastY = event.clientY;
        try {
          area.setPointerCapture?.(event.pointerId);
        } catch (error) {
          // Desktop pointer lock can win the race with drag capture.
          this.pointer = null;
          if (!(error instanceof DOMException && error.name === 'InvalidStateError')) throw error;
        }
      },
      options
    );
    area.addEventListener(
      'pointermove',
      (event) => {
        if (event.pointerId !== this.pointer) return;
        // Desktop pointer lock uses relative movement in Controller instead.
        if (
          document.pointerLockElement ||
          isMovementBlocked() ||
          (event.pointerType === 'mouse' && !(event.buttons & 1))
        ) {
          this.reset();
          return;
        }
        event.preventDefault();
        const workshop = useMachineStore().workshop;
        if (workshop) {
          // Orbit independently of travel direction and the normal aim camera.
          workshop.yaw += (event.clientX - this.lastX) * 0.008;
          workshop.pitch = Math.max(
            -0.65,
            Math.min(1.35, workshop.pitch + (event.clientY - this.lastY) * 0.006)
          );
          this.lastX = event.clientX;
          this.lastY = event.clientY;
          return;
        }
        const player = usePlayerStore();
        if (player.selfPlayerId)
          player.setRotate(
            player.selfPlayerId,
            (event.clientY - this.lastY) * 0.004,
            (event.clientX - this.lastX) * 0.004
          );
        this.lastX = event.clientX;
        this.lastY = event.clientY;
      },
      options
    );
    const end = (event: PointerEvent) => {
      if (event.pointerId === this.pointer) this.reset();
    };
    area.addEventListener('pointerup', end, options);
    area.addEventListener('pointercancel', end, options);
    area.addEventListener('lostpointercapture', end, options);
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
    const id = this.pointer;
    this.pointer = null;
    if (id !== null && this.area.hasPointerCapture?.(id)) this.area.releasePointerCapture(id);
  }

  dispose() {
    this.reset();
    this.listeners.abort();
  }
}

export default class ControllerJoystick {
  private look?: CameraDrag;
  private listeners = new AbortController();

  constructor(lookArea: HTMLElement | null = document.getElementById('controller_look')) {
    if (lookArea) this.look = new CameraDrag(lookArea);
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
