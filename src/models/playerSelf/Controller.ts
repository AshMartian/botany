import { placementTurnKey } from '@/services/PlacementRotation';
import { activePlacement } from '@/services/BuildingPlacementService';
import { useGuidanceStore } from '@/stores/guidanceStore';
import { PointerLook } from './PointerLook';
import { crosshairService } from '@/services/CrosshairService';
import { CameraDrag, isMovementBlocked } from './ControllerJoystick';
import { usePerformanceStore } from '@/stores/performanceStore';
import type { Scene } from '@babylonjs/core';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { acceptsShortcut, gameplayCode } from './GameplayKeyboard';
import { usePlayerStore } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { useAppStore } from '@/stores/appStore';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { useNotificationStore } from '@/stores/notificationStore';

// Keep track of controller instances for HMR cleanup
let currentControllerInstance: Controller | null = null;

export function tapGameplayMouse(button: number): void {
  const building = useBuildingStore();
  if (building.isPlacing) {
    if (building.isPlacementPending || (button === 0 && !building.canPlace)) return;
    crosshairService.interact(['F', 'R', 'X'][button]);
  } else if (button === 1) {
    if (globalThis.camera && globalThis.camera.mode !== 'first-person')
      globalThis.camera.zoomFactor = 1;
  } else {
    const action = usePlayerStore().interactions.find((a) => a.key === (button === 0 ? 'F' : 'E'));
    const held = useInventoryStore().loadout.hand?.id;
    if (
      button === 0 &&
      ['pickaxe', 'shovel', 'auger', 'scanner', 'survey_controller'].includes(held ?? '') &&
      !['console', 'manage', 'edit', 'power', 'transfer', 'load', 'cargo'].includes(
        action?.icon ?? ''
      )
    )
      return;
    crosshairService.interact(button === 0 ? 'F' : 'E');
  }
}

export default class Controller {
  sensitiveMouse: number;
  private look?: PointerLook;
  scene: Scene;

  // --- Properties to hold listeners/observers for cleanup ---
  private canvasDrag?: CameraDrag;
  private held = new Set<string>();
  private cameraChange = 0;
  private cameraFailureNotice?: number;
  private _pointerMoveListener: ((e: MouseEvent) => void) | null = null;

  constructor() {
    this.sensitiveMouse = 0.004;
    this.scene = globalThis.scene;

    // The touch surface covers the canvas. Use one native path for keys from
    // the canvas, page and HUD, including releases that arrive in a menu.
    window.addEventListener('keydown', this.keyDown);
    window.addEventListener('keyup', this.keyUp, true);
    window.addEventListener('blur', this.resetKeys);
    document.addEventListener('visibilitychange', this.visibilityChanged);
    const canvas = document.getElementById('canvas');
    if (canvas && !useAppStore().isMobile) {
      this.look = new PointerLook(canvas, () => this.canvasDrag?.reset());
      this.canvasDrag = new CameraDrag(canvas, {
        start: (button) => {
          canvas.focus({ preventScroll: true });
          if (button === 0 && !useBuildingStore().isPlacing && !useMachineStore().isOpen)
            this.look?.request();
        },
        tap: tapGameplayMouse,
      });
      this._pointerMoveListener = (e) => {
        if (document.pointerLockElement !== canvas || isMovementBlocked()) return;
        const player = usePlayerStore();
        if (player.selfPlayerId)
          player.setRotate(
            player.selfPlayerId,
            e.movementY * this.sensitiveMouse,
            e.movementX * this.sensitiveMouse
          );
      };
      window.addEventListener('pointermove', this._pointerMoveListener);
    }
    // --- End setup ---

    // Track this instance for HMR
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    currentControllerInstance = this;
    console.log('🎮 Controller instance created.');
  }

  private keyDown = (event: KeyboardEvent) => {
    if (document.querySelector('[data-elevating]')) return;
    const code = gameplayCode(event);
    const machine = useMachineStore();
    const walking = /^(Key[WASDC]|ShiftLeft|ShiftRight)$/.test(code);
    if (!acceptsShortcut(event, !!machine.workshop && walking)) return;
    const app = useAppStore();
    const buildings = useBuildingStore();
    if (
      app.cinematicActive ||
      app.isWorldLoading ||
      app.mapOpen ||
      app.menuOpen ||
      useGuidanceStore().journalOpen ||
      usePerformanceStore().panelOpen ||
      buildings.worldBuild ||
      buildings.isBuildModeActive
    )
      return;
    const inventory = useInventoryStore();
    const target = event.target;
    if (target instanceof Element && target.closest('button, a[href], [role=button]')) {
      // A touch action can leave its button focused. Keep native activation
      // and Tab navigation, while accepting WASD and letter shortcuts.
      if (code === 'Tab' || code === 'Enter' || code === 'Space') return;
    }
    if (code === 'Escape') {
      if (machine.isOpen) machine.closeMachine();
      else if (inventory.isOpen) inventory.toggleInventory();
      else if (buildings.isPlacing && !buildings.isPlacementPending) {
        event.preventDefault();
        if (event.repeat || this.look?.releaseForControls()) return;
        buildings.cancelPlacement();
      }
      return;
    }
    if (machine.isOpen && !(machine.workshop && walking)) return;
    if (code === 'KeyI' || code === 'Tab') {
      event.preventDefault();
      if (event.repeat) return;
      inventory.toggleInventory();
      if (inventory.isOpen && document.pointerLockElement && !buildings.isPlacing)
        document.exitPointerLock?.();
      return;
    }
    if (!buildings.isPlacing && /^Digit[0-9]$/.test(code) && !event.repeat) {
      inventory.setActiveHotbarSlot(code === 'Digit0' ? -1 : Number(code.slice(-1)) - 1);
      return;
    }
    if (isMovementBlocked()) return;
    if (walking || code === 'Space') {
      event.preventDefault();
      if (event.repeat || this.held.has(code)) return;
      this.held.add(code);
      this.moveKey(code, true);
      return;
    }
    if (event.repeat) return;
    if (code === 'KeyV' && !buildings.isPlacing) {
      const ship = useStarshipStore();
      if (ship.piloting || ship.boarding || ship.disembarking || ship.watching) return;
      event.preventDefault();
      const view = usePlayerCameraStore();
      if (view.saving) return;
      const generation = ++this.cameraChange;
      const pending = view.toggleMode();
      const request = view.request;
      void pending.then(() => {
        if (generation !== this.cameraChange || request !== view.request) return;
        const notices = useNotificationStore();
        if (view.storageMessage && !app.isMobile) {
          if (!notices.queue.some((notice) => notice.id === this.cameraFailureNotice))
            this.cameraFailureNotice = notices.notify(
              'info',
              'Camera view not saved',
              'Press V to try again.'
            );
          // Explain the reverted view before queued quest announcements.
          const failure = notices.queue.find((notice) => notice.id === this.cameraFailureNotice);
          if (failure && notices.queue[0] !== failure)
            notices.queue = [failure, ...notices.queue.filter((notice) => notice.id !== failure.id)];
        } else if (!view.storageMessage && this.cameraFailureNotice !== undefined) {
          notices.dismiss(this.cameraFailureNotice);
          this.cameraFailureNotice = undefined;
        }
      });
      return;
    }
    if (buildings.isPlacing && event.shiftKey) {
      const turn = placementTurnKey(event);
      if (turn !== undefined) {
        event.preventDefault();
        activePlacement()?.rotateGhost(turn);
        return;
      }
    }
    if (code === 'KeyB') {
      event.preventDefault();
      if (event.shiftKey && !buildings.isPlacing) buildings.toggleBuildMode();
      else buildings.openConstruction();
    } else if (/^Digit[1-9]$/.test(code)) {
      inventory.setActiveHotbarSlot(Number(code.slice(-1)) - 1);
    } else if (
      code === 'KeyR' &&
      !buildings.isPlacing &&
      inventory.loadout.hand?.id === 'scanner'
    ) {
      useSurveyToolStore().cycle();
    } else if (code === 'KeyR' && !buildings.isPlacing && inventory.loadout.hand?.id === 'shovel') {
      inventory.cycleShovel();
    } else if (/^Key[A-Z]$/.test(code)) {
      crosshairService.pressKey(code.slice(3));
    }
  };

  private keyUp = (event: KeyboardEvent) => {
    const code = gameplayCode(event);
    if (/^Key[A-Z]$/.test(code)) crosshairService.releaseKey(code.slice(3));
    if (this.held.delete(code)) this.moveKey(code, false);
  };

  private resetKeys = () => {
    this.held.clear();
    crosshairService.releaseTool();
    const player = usePlayerStore(),
      self = player.selfPlayer;
    if (!self) return;
    player.setForward(self.id, {
      front: false,
      back: false,
      left: false,
      right: false,
      walk: false,
      sprint: false,
      isMoving: false,
    });
    player.setJump(self.id, false);
  };

  private visibilityChanged = () => {
    if (document.hidden) this.resetKeys();
  };

  private moveKey(code: string, down: boolean) {
    const player = usePlayerStore(),
      self = player.selfPlayer;
    if (!self) return;
    if (code === 'Space') return player.setJump(self.id, down);
    const forward = { ...self.move.forward };
    if (code === 'KeyW') forward.front = down;
    else if (code === 'KeyS') forward.back = down;
    else if (code === 'KeyA') forward.left = down;
    else if (code === 'KeyD') forward.right = down;
    else if (code === 'KeyC') forward.walk = down;
    else forward.sprint = this.held.has('ShiftLeft') || this.held.has('ShiftRight');
    player.setForward(self.id, forward);
  }

  public cleanup(): void {
    this.cameraChange++;
    if (this.cameraFailureNotice !== undefined) {
      useNotificationStore().dismiss(this.cameraFailureNotice);
      this.cameraFailureNotice = undefined;
    }
    window.removeEventListener('keydown', this.keyDown);
    window.removeEventListener('keyup', this.keyUp, true);
    window.removeEventListener('blur', this.resetKeys);
    document.removeEventListener('visibilitychange', this.visibilityChanged);
    this.resetKeys();
    this.canvasDrag?.dispose();
    this.look?.dispose();
    this.look = undefined;
    // Remove pointer move listener
    if (this._pointerMoveListener) {
      window.removeEventListener('pointermove', this._pointerMoveListener);
      this._pointerMoveListener = null;
      console.log('   - Removed pointer move listener');
    }

    // Nullify references
    this.canvasDrag = undefined;
    // this.scene = null; // Avoid nullifying scene if it's managed globally

    // Clear the HMR instance reference if this is the one being cleaned up
    if (currentControllerInstance === this) {
      currentControllerInstance = null;
    }

    console.log('🧹 Controller cleanup complete.');
  }
  // --- End cleanup method ---
}

// --- Add Vite HMR hook ---
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    console.log('[HMR] Dispose triggered for Controller.ts');
    // Call cleanup on the tracked instance when the module is about to be replaced
    if (currentControllerInstance) {
      currentControllerInstance.cleanup();
    } else {
      console.warn('[HMR] No current controller instance found to clean up.');
    }
  });
}
// --- End HMR hook ---
