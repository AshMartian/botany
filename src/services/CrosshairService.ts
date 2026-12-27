import { MachinePad, useMachineControlsStore } from '@/stores/machineControlsStore';
import { hideBrush } from './ToolPreview';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { centerViewRay } from '@/models/scene/ViewRay';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import performanceService from '@/services/PerformanceService';
// src/services/CrosshairService.ts
import { Scene, PickingInfo, Observer, Nullable, KeyboardEventTypes } from '@babylonjs/core'; // Added AbstractMesh, KeyboardEventTypes
import { usePlayerStore } from '@/stores/playerStore';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { BuildingPlacementInteractionHandler } from '@/services/interactionHandlers/BuildingPlacementInteractionHandler'; // <-- ADD THIS IMPORT

// Define the structure for an interaction prompt (used by BuildingPlacementInteractionHandler)
export interface Interaction {
  key: string;
  label: string;
  action: () => void;
  enabled: () => boolean;
}

// Interface for interaction handlers
export interface InteractionHandler {
  canInteract: (hit: PickingInfo | null) => boolean; // Allow null for placement handler
  getInteractionText: (hit: PickingInfo | null) => [string, string?, number?]; // Allow null for placement handler
  onInteract: (hit: PickingInfo | null, key?: string) => void; // <-- Allow null hit, ADD optional key parameter
  endStroke?: () => void;
  priority?: number; // Optional priority level for this handler
}

// Extended PickingInfo to include our normalized distance
interface ExtendedPickingInfo extends PickingInfo {
  distance: number;
}

/**
 * CrosshairService - Handles player crosshair raycast and interactions
 */
class CrosshairService {
  private scene: Scene | null = null;
  private baseMaxDistance = 5; // Base interaction distance when camera is at default zoom
  private maxDistance = this.baseMaxDistance;
  private interactionHandlers: InteractionHandler[] = [];
  private held?: { handler: InteractionHandler; mode: string };
  private releaseTool = () => {
    this.held?.handler.endStroke?.();
    this.held = undefined;
  };
  private currentHit: PickingInfo | null = null;
  private observer: Nullable<Observer<Scene>> = null;
  // private interactionText = ''; // Removed as interactions are now managed in playerStore
  // private interactionKey = 'F'; // Removed as interactions are now managed in playerStore
  private isInteractionReady = true;
  private interactionCooldown = 500; // milliseconds
  private isInitialized = false;
  private keyboardObserver: Nullable<Observer<any>> = null;
  private cooldownTimer: ReturnType<typeof setTimeout> | null = null;

  /**
   * Initialize the crosshair service
   * This should be called after the scene is fully loaded
   */
  public async init(): Promise<void> {
    if (this.isInitialized) {
      console.warn('CrosshairService already initialized');
      return;
    }

    this.scene = globalThis.scene;

    const controls = useMachineControlsStore(),
      pad = new MachinePad();
    let supported = typeof navigator.getGamepads === 'function';
    // Set up the observer for continuous raycast
    this.observer = this.scene.onBeforeRenderObservable.add(() => {
      this.performCrosshairRaycast();
      if (!supported) return;
      let pads;
      try {
        pads = navigator.getGamepads();
      } catch {
        supported = false;
        controls.connected = false;
        return;
      }
      const { connected, press } = pad.sample(pads);
      if (controls.connected !== connected) controls.connected = connected;
      if (
        !press ||
        !useMachineGlanceStore().card ||
        !this.currentHit ||
        document.hidden ||
        !document.hasFocus() ||
        document.activeElement?.closest('input,select,textarea,[contenteditable=true]')
      )
        return;
      const action = controls.lookup('pad', press);
      if (action) this.interact(action);
    });

    window.addEventListener('blur', this.releaseTool);
    this.setupInteractionInput();
    this.isInitialized = true;
    console.log('CrosshairService: Successfully initialized');

    return Promise.resolve();
  }

  /**
   * Perform the actual raycast from camera
   */
  private performCrosshairRaycast(): void {
    const start = performanceService.begin();
    try {
      this.performCrosshairRaycastMeasured();
    } finally {
      performanceService.end('interaction.pick', start);
    }
  }

  private performCrosshairRaycastMeasured() {
    if (!this.scene) return;

    hideBrush();
    const glance = useMachineGlanceStore();
    if (isGameplayInputBlocked()) {
      glance.aim();
      this.releaseTool();
      this.currentHit = null;
      usePlayerStore().clearInteractions();
      return;
    }

    const playerStore = usePlayerStore();

    // --- Evaluate Placement Handler First (High Priority) ---
    // Check before scene.pickWithRay so active building placement skips expensive terrain raycasts completely.
    for (const handler of this.interactionHandlers) {
      if (handler instanceof BuildingPlacementInteractionHandler && handler.canInteract(null)) {
        glance.aim();
        this.releaseTool();
        playerStore.clearInteractions();
        const [combinedText, , priority] = handler.getInteractionText(null);
        // Parse all "/"-delimited actions (e.g., "[F] Build / [R] Rotate / [X] Cancel")
        const parts = combinedText.split('/');
        for (const rawPart of parts) {
          const part = rawPart.trim();
          if (!part) continue;
          const keyMatch = part.match(/^\[(.*?)\]/);
          const key = keyMatch ? keyMatch[1] : 'F';
          const actionText = part.substring(keyMatch ? keyMatch[0].length : 0).trim();
          if (actionText) {
            playerStore.setInteraction(actionText, key, handler.priority || priority || 0);
          }
        }
        this.currentHit = null;
        return;
      }
    }
    // --- End Placement Handler Check ---

    // Access the camera directly from globalThis with proper typing
    const camera = globalThis.camera?.babylonCamera;
    if (!globalThis.camera || !camera) {
      this.currentHit = null;
      playerStore.clearInteractions();
      glance.aim();
      return;
    }

    // Get zoom factor from our camera instance
    const zoomFactor = globalThis.camera.zoomFactor * 2 || 1.0;

    // Adjust max distance based on zoom level
    this.maxDistance = this.baseMaxDistance * zoomFactor;

    const inventory = useInventoryStore();
    const tool = inventory.loadout?.hand?.id;
    if (this.held && (tool !== 'shovel' || this.held.mode !== inventory.shovelMode))
      this.releaseTool();
    // The boom plus a downward ray can exceed ordinary interaction reach.
    const range =
      tool === 'shovel' || tool === 'pickaxe' ? this.maxDistance + 2.5 : this.maxDistance;
    // A longer sight line shares the same occlusion test. Tool and action ranges stay unchanged.
    const ray = centerViewRay(camera, Math.max(range, 22));
    const arm = new PickingInfo();
    let hit = pickWorldRay(this.scene, ray, (mesh) => {
      // These meshes are visible to the reticle only. Keep ordinary geometry
      // in the same depth comparison so a wall still obscures the controls.
      if (mesh.metadata?.station || mesh.metadata?.spanTarget)
        return mesh.isVisible && mesh.isEnabled();
      // Only pick interactable or explicitly pickable meshes
      // Also exclude ghost meshes from being interactable targets
      if (!(mesh.isPickable || mesh.metadata?.isInteractable) || mesh.name.startsWith('ghost_'))
        return false;
      // Terr-B has a large open gap inside its arm. Keep it targetable across the gap
      // when looking with empty hands, without creating a collider or casting a second ray.
      if (
        !tool &&
        mesh.metadata?.blueprintId === 'replicator_01' &&
        mesh.metadata.type === 'placedBuilding' &&
        mesh.isVisible &&
        mesh.isEnabled()
      ) {
        const box = mesh.getBoundingInfo().boundingBox;
        if (ray.intersectsBoxMinMax(box.minimumWorld, box.maximumWorld)) {
          const distance = box.centerWorld.subtract(ray.origin).dot(ray.direction);
          if (distance > 0 && distance <= ray.length && (!arm.hit || distance < arm.distance)) {
            const point = ray.origin.add(ray.direction.scale(distance));
            if (box.intersectsPoint(point)) {
              arm.hit = true;
              arm.distance = distance;
              arm.pickedPoint = point;
              arm.pickedMesh = mesh;
            }
          }
        }
      }
      return true;
    });

    // Never replace a nearer surface or an in-range interaction.
    if (arm.hit && (!hit?.hit || (hit.distance > range && hit.distance > arm.distance))) hit = arm;
    const meta = hit?.hit && hit.pickedMesh?.metadata;
    if (meta?.spanTarget) glance.aim(meta.spanTarget, false, true, true);
    else if (meta?.station && hit)
      glance.aim(meta.station.buildingId, hit.distance <= this.maxDistance, true);
    else if (meta?.type === 'placedBuilding' && hit)
      glance.aim(meta.buildingId, hit.distance <= this.maxDistance);
    else if (glance.target) glance.aim();

    // Clear all previous interactions before evaluating new ones
    playerStore.clearInteractions();

    // --- Evaluate Other Handlers (when placement is not active and we have a valid hit) ---
    if (
      hit &&
      hit.hit &&
      (hit.distance <= this.maxDistance ||
        ((tool === 'shovel' || tool === 'pickaxe') &&
          hit.pickedMesh?.metadata?.isTerrainChunk &&
          hit.distance <= range) ||
        (tool === 'pickaxe' &&
          hit.pickedMesh?.metadata?.resourceType === 'iron' &&
          !hit.pickedMesh?.metadata?.isLoose &&
          hit.distance <= range))
    ) {
      // Calculate normalized distance relative to base distance
      const normalizedDistance = hit.distance / zoomFactor;

      // Create a normalized hit result that extends PickingInfo
      const normalizedHit: ExtendedPickingInfo = {
        ...hit,
        distance: normalizedDistance,
        getNormal: hit.getNormal.bind(hit),
        getTextureCoordinates: hit.getTextureCoordinates.bind(hit),
      };

      this.currentHit = normalizedHit; // Store the valid hit

      // Check all *other* handlers and collect valid interactions
      for (const handler of this.interactionHandlers) {
        // Skip the placement handler as it was handled above
        if (handler instanceof BuildingPlacementInteractionHandler) continue;

        if (handler.canInteract(normalizedHit)) {
          const [text, key = 'F', priority = 0] = handler.getInteractionText(normalizedHit);
          // Only add if we have text
          if (text) {
            // Add to store with priority
            playerStore.setInteraction(text, key, handler.priority || priority);
          }
          // Potentially break here if only one interaction should be shown at a time
          // break;
        }
      }
      if (this.held && this.isInteractionReady && this.held.handler.canInteract(normalizedHit))
        this.interact('F', this.held.handler);
    } else {
      // No valid hit for non-placement interactions, or placement handler is active
      this.currentHit = null; // Clear current hit if no valid non-placement interaction target
    }
  }

  /**
   * Set up input handling for multiple interaction keys
   */
  private setupInteractionInput(): void {
    if (!this.scene) return;
    this.keyboardObserver = this.scene.onKeyboardObservable.add((info) => {
      if (info.type === KeyboardEventTypes.KEYUP && info.event.code === 'KeyF') this.releaseTool();
      if (info.type !== KeyboardEventTypes.KEYDOWN || info.event.repeat) return;
      const target = info.event.target as HTMLElement | null;
      if (
        target?.closest?.('input, select,textarea, button, [contenteditable=true],.no_focus_game')
      )
        return;
      const key = info.event.code.replace('Key', '');
      if (useMachineGlanceStore().card) {
        if (info.event.altKey || info.event.metaKey || info.event.ctrlKey) return;
        const action = useMachineControlsStore().lookup('key', key);
        if (action) this.interact(action, undefined, true);
        return;
      }
      this.interact(key, undefined, true);
    });
  }

  /** Keyboard and touch buttons use the same current target, eligibility and cooldown. */
  public interact(key = 'F', repeat?: InteractionHandler, keyboard = false): boolean {
    if (!this.isInitialized || !this.isInteractionReady || isGameplayInputBlocked()) return false;
    const pressedKey = key.toUpperCase();
    const displayed = usePlayerStore().interactions.find(
      (action) => action.key.toUpperCase() === pressedKey
    );
    if (!displayed) return false;
    for (const handler of this.interactionHandlers) {
      if (repeat && handler !== repeat) continue;
      if (!handler.canInteract(this.currentHit)) continue;
      const [text, defaultKey = 'F'] = handler.getInteractionText(this.currentHit);
      const matches =
        text.includes('/') && text.includes('[')
          ? text.split('/').some((part) => {
              const trimmed = part.trim();
              const match = trimmed.match(/^\[(.*?)\]/);
              return (
                (match?.[1] ?? defaultKey).toUpperCase() === pressedKey &&
                trimmed.slice(match?.[0].length ?? 0).trim() === displayed.text
              );
            })
          : defaultKey.toUpperCase() === pressedKey && text === displayed.text;
      if (!matches) continue;
      const inv = useInventoryStore();
      const shovel = handler.endStroke && inv.loadout?.hand?.id === 'shovel';
      if (keyboard && shovel) this.held = { handler, mode: inv.shovelMode };
      handler.onInteract(this.currentHit, pressedKey);
      if (!keyboard && !repeat) handler.endStroke?.();
      this.isInteractionReady = false;
      this.cooldownTimer = setTimeout(
        () => {
          this.isInteractionReady = true;
          this.cooldownTimer = null;
        },
        shovel || inv.loadout?.hand?.id === 'pickaxe' ? 675 : this.interactionCooldown
      );
      return true;
    }
    return false;
  }

  /**
   * Register a new interaction handler
   * @param handler The interaction handler to register
   */
  public registerInteractionHandler(handler: InteractionHandler): void {
    // Avoid duplicate registration
    if (!this.interactionHandlers.includes(handler)) {
      this.interactionHandlers.push(handler);
      // Sort handlers by priority after adding (higher priority first)
      this.interactionHandlers.sort((a, b) => (b.priority || 0) - (a.priority || 0));
      console.log(
        'Interaction handler registered:',
        handler.constructor.name,
        'Priority:',
        handler.priority || 0
      );
    } else {
      console.warn('Interaction handler already registered:', handler.constructor.name);
    }
  }

  /**
   * Unregister an interaction handler
   * @param handlerToRemove The interaction handler instance to remove
   */
  public unregisterInteractionHandler(handlerToRemove: InteractionHandler): void {
    const initialLength = this.interactionHandlers.length;
    this.interactionHandlers = this.interactionHandlers.filter(
      (handler) => handler !== handlerToRemove
    );
    if (this.interactionHandlers.length < initialLength) {
      console.log('Interaction handler unregistered:', handlerToRemove.constructor.name);
    }
  }

  /**
   * Set the base maximum interaction distance (will be scaled by camera zoom)
   * @param distance Base maximum distance in world units
   */
  public setMaxDistance(distance: number): void {
    this.baseMaxDistance = distance;
  }

  /**
   * Check if the service is initialized
   */
  public isReady(): boolean {
    return this.isInitialized;
  }

  /**
   * Clean up resources when no longer needed
   */
  public dispose(): void {
    if (this.isInitialized) {
      useMachineGlanceStore().aim();
      useMachineControlsStore().connected = false;
    }
    if (this.observer && this.scene) {
      this.scene.onBeforeRenderObservable.remove(this.observer);
      this.observer = null;
    }
    if (this.keyboardObserver && this.scene)
      this.scene.onKeyboardObservable.remove(this.keyboardObserver);
    window.removeEventListener('blur', this.releaseTool);
    this.releaseTool();
    hideBrush();
    this.keyboardObserver = null;
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    this.cooldownTimer = null;
    this.isInteractionReady = true;
    this.interactionHandlers = []; // Clear handlers
    this.currentHit = null;
    this.isInitialized = false;
    console.log('CrosshairService disposed.');
  }
}

// Export singleton instance
export const crosshairService = new CrosshairService();
export default crosshairService;
