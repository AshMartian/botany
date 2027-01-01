import { pioneerTargetGlance } from './PioneerTarget';
import { actionMotionPending } from '@/models/common/character/ToolMotion';
import { useSurveyToolStore } from '@/stores/surveyToolStore';
import { inspectionReach, resourceInspection, showResourceInspection } from './ResourceInspection';
import { interiorTarget } from './InteriorTarget';
import { connectionTarget } from './ConnectionTarget';
import { MachinePad, useMachineControlsStore } from '@/stores/machineControlsStore';
import { hideBrush } from './ToolPreview';
import {
  actionIdentity,
  clearActionFeedback,
  showActionFeedback,
  clearResourceFeedback,
  completeResourceAction,
  observeActionCooldowns,
  type ReportResourceChange,
} from './ActionFeedback';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useStarshipStore } from '@/stores/starshipStore';
import { collectionReach } from '@/models/common/character/ToolMotion';
import { collectionMotion } from '@/models/common/character/ActionMotion';
import { useMachineGlanceStore } from '@/stores/machineGlanceStore';
import { centerViewRay } from '@/models/scene/ViewRay';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import performanceService from '@/services/PerformanceService';
// src/services/CrosshairService.ts
import { Scene, PickingInfo, Observer, Nullable, type AbstractMesh } from '@babylonjs/core';
import {
  usePlayerStore,
  type PlayerState,
  type WorldAction,
  type ActionIcon,
} from '@/stores/playerStore';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { BuildingPlacementInteractionHandler } from '@/services/interactionHandlers/BuildingPlacementInteractionHandler'; // <-- ADD THIS IMPORT

const defaultKeys = ['F', 'E', 'Q'] as const;
type OfferedAction = Omit<WorldAction, 'key'> & { key?: string };
type HeldAction = {
  key: string;
  identity: string;
  target: unknown;
  tool: string | undefined;
  mode: string;
  toolAction: boolean;
  repeat?: boolean;
  icon?: ActionIcon;
  handler?: InteractionHandler;
};

/** Natural loose resources and durable excavation overflow use separate metadata. */
export function isTapPickup(mesh: AbstractMesh | null | undefined): boolean {
  return (
    !!mesh &&
    !mesh.isDisposed() &&
    (mesh.metadata?.isWorldDrop === true ||
      (mesh.metadata?.isResource === true && mesh.metadata?.isLoose === true))
  );
}

export interface InteractionHandler {
  canInteract: (hit: PickingInfo | null) => boolean;
  getActions?: (hit: PickingInfo | null) => readonly OfferedAction[];
  // Single-action providers can keep their existing label callback.
  getInteractionText?: (hit: PickingInfo | null) => [string, string?, number?];
  icon?: ActionIcon;
  onInteract: (hit: PickingInfo | null, key?: string, report?: ReportResourceChange) => void;
  endStroke?: () => void;
  priority?: number;
}

type Prompts = PlayerState['interactions'];
function addPrompt(prompts: Prompts, entry: Prompts[number]) {
  const previous = prompts.findIndex((item) => item.key === entry.key);
  if (previous < 0) prompts.push(entry);
  else if (prompts[previous].priority <= entry.priority) prompts[previous] = entry;
  else return;
  if (prompts.length > 1) prompts.sort((a, b) => b.priority - a.priority);
}

export function collectPrompt(prompts: Prompts, text: string, key: string, priority: number) {
  addPrompt(prompts, { text, key, priority });
}

function provide(prompts: Prompts, handler: InteractionHandler, hit: PickingInfo | null) {
  const metadata = hit?.pickedMesh?.metadata;
  const targetId =
    metadata?.station?.buildingId ??
    metadata?.buildingId ??
    metadata?.dropId ??
    metadata?.resourceId;
  if (handler.getActions) {
    const actions = handler.getActions(hit);
    for (let slot = 0; slot < actions.length; slot++) {
      const action = actions[slot];
      const key = action.key ?? defaultKeys[slot];
      if (key && action.text)
        addPrompt(prompts, { targetId, ...action, key, priority: handler.priority ?? 0 });
    }
    return;
  }
  const label = handler.getInteractionText?.(hit);
  if (!label?.[0]) return;
  const [text, key = 'F', priority = 0] = label;
  addPrompt(prompts, {
    text,
    key,
    priority: handler.priority ?? priority,
    icon: handler.icon ?? 'info',
    targetId,
  });
}

// Extended PickingInfo to include our normalized distance
interface ExtendedPickingInfo extends PickingInfo {
  distance: number;
}

/**
 * CrosshairService - Handles player crosshair raycast and interactions
 */
class CrosshairService {
  private surveyHandler: InteractionHandler = {
    priority: 20,
    icon: 'info',
    canInteract: (hit) =>
      !useSurveyToolStore().busy &&
      ['scanner', 'survey_controller'].includes(useInventoryStore().loadout.hand?.id ?? '') &&
      (!hit?.pickedMesh ||
        !!hit.pickedMesh.metadata?.isTerrainChunk ||
        !!hit.pickedMesh.metadata?.oreBeacon ||
        !!hit.pickedMesh.metadata?.volumetricTerrain),
    getInteractionText: () => [
      useInventoryStore().loadout.hand?.id === 'survey_controller'
        ? 'Launch survey scout'
        : useSurveyToolStore().mode + ' scan',
      'F',
    ],
    onInteract: () => {
      const survey = useSurveyToolStore();
      void (useInventoryStore().loadout.hand?.id === 'scanner' ? survey.scan() : survey.launch());
    },
  };
  private scene: Scene | null = null;
  private baseMaxDistance = 5; // Base interaction distance when camera is at default zoom
  private maxDistance = this.baseMaxDistance;
  private interactionHandlers: InteractionHandler[] = [];
  private heldActions = new Map<string, HeldAction>();
  private coolingAction?: { action: Prompts[number]; target: unknown; tool?: string };
  public releaseTool = () => {
    for (const owner of this.heldActions.keys()) this.endHold(owner);
  };
  private currentHit: PickingInfo | null = null;
  private observer: Nullable<Observer<Scene>> = null;
  // private interactionText = ''; // Removed as interactions are now managed in playerStore
  // private interactionKey = 'F'; // Removed as interactions are now managed in playerStore
  private isInteractionReady = true;
  private interactionCooldown = 500; // milliseconds
  private isInitialized = false;
  private generation = 0;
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
    this.registerInteractionHandler(this.surveyHandler);

    const controls = useMachineControlsStore(),
      pad = new MachinePad();
    let supported = typeof navigator.getGamepads === 'function';
    // Set up the observer for continuous raycast
    this.observer = this.scene.onBeforeRenderObservable.add(() => {
      this.performCrosshairRaycast();
      this.repeatHeldActions();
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
      observeActionCooldowns([]);
      resourceInspection.value = null;
      glance.aim();
      this.releaseTool();
      this.currentHit = null;
      usePlayerStore().clearInteractions();
      return;
    }

    const playerStore = usePlayerStore();
    // Resolve every interaction on the current ray. Publish the completed list
    // once, so stationary targets don't invalidate the HUD on every frame.
    const prompts: PlayerState['interactions'] = [];

    // --- Evaluate Placement Handler First (High Priority) ---
    // Check before scene.pickWithRay so active building placement skips expensive terrain raycasts completely.
    for (const handler of this.interactionHandlers) {
      if (handler instanceof BuildingPlacementInteractionHandler && handler.canInteract()) {
        resourceInspection.value = null;
        glance.aim();
        provide(prompts, handler, null);
        this.currentHit = null;
        this.publishPrompts(prompts);
        return;
      }
    }
    // --- End Placement Handler Check ---

    // Access the camera directly from globalThis with proper typing
    const camera = globalThis.camera?.babylonCamera;
    if (!globalThis.camera || !camera) {
      observeActionCooldowns([]);
      resourceInspection.value = null;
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
    // The boom plus a downward ray can exceed ordinary interaction reach.
    const range =
      tool === 'shovel' || tool === 'pickaxe' ? this.maxDistance + 2.5 : this.maxDistance;
    // A longer sight line shares the same occlusion test. Tool and action ranges stay unchanged.
    const ray = centerViewRay(camera, Math.max(range, inspectionReach(tool)));
    const arm = new PickingInfo();
    const targetPredicate = (mesh: AbstractMesh) => {
      if (mesh.metadata?.personalStarship) {
        const ship = useStarshipStore();
        if (ship.pendingCrash || ship.replacementPending) return false;
      }
      // These meshes are visible to the reticle only. Keep ordinary geometry
      // in the same depth comparison so a wall still obscures the controls.
      if (
        mesh.metadata?.personalStarship ||
        mesh.metadata?.pioneerWreckId ||
        mesh.metadata?.station ||
        mesh.metadata?.spanTarget ||
        mesh.metadata?.siteLineId ||
        mesh.metadata?.routeSignal ||
        mesh.metadata?.internalLoad ||
        mesh.metadata?.inlet
      )
        return mesh.isVisible && mesh.isEnabled();
      // A registered survey is actionable. Uncommitted placement ghosts remain transparent.
      if (mesh.metadata?.worksite)
        return (mesh.isVisible || mesh.metadata.surveyAim === true) && mesh.isEnabled();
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
    };
    let hit = pickWorldRay(this.scene, ray, targetPredicate);
    const inspectedFlag = hit?.pickedMesh?.metadata?.oreBeacon ? hit : null;
    if (inspectedFlag && ['auger', 'shovel', 'pickaxe'].includes(tool ?? ''))
      hit = pickWorldRay(
        this.scene,
        ray,
        (mesh) => !mesh.metadata?.oreBeacon && targetPredicate(mesh)
      );

    // Never replace a nearer surface or an in-range interaction.
    if (arm.hit && (!hit?.hit || (hit.distance > range && hit.distance > arm.distance))) hit = arm;
    hit = interiorTarget(
      hit,
      (continuation) => pickWorldRay(this.scene!, continuation, targetPredicate),
      glance.near ? glance.target : undefined,
      ray
    );
    showResourceInspection(inspectedFlag ?? hit, tool === 'scanner');
    const meta = hit?.hit && hit.pickedMesh?.metadata;
    const link = hit?.hit ? connectionTarget(hit) : undefined;
    const focus = hit?.pickedPoint ?? undefined;
    // A distant readout must not relabel or remap the scanner's primary action.
    const remoteSurvey = hit && hit.distance > this.maxDistance && this.surveyHandler.canInteract(null);
    if (remoteSurvey) glance.aim();
    else if (meta?.personalStarship && hit)
      glance.aimWorldTarget(pioneerTargetGlance(), hit.distance <= this.maxDistance, focus);
    else if (link && hit)
      glance.aim(link.id, hit.distance <= this.maxDistance, true, false, link.run, focus);
    else if (meta?.spanTarget) glance.aim(meta.spanTarget, false, true, true, undefined, focus);
    else if (meta?.station && hit)
      glance.aim(
        meta.station.buildingId,
        hit.distance <= this.maxDistance,
        true,
        false,
        undefined,
        focus
      );
    else if (meta?.type === 'placedBuilding' && hit)
      glance.aim(meta.buildingId, hit.distance <= this.maxDistance, false, false, undefined, focus);
    else if (glance.target) glance.aim();

    // --- Evaluate Other Handlers (when placement is not active and we have a valid hit) ---
    if (
      hit &&
      hit.hit &&
      (hit.distance <= this.maxDistance ||
        ((tool === 'shovel' || tool === 'pickaxe') &&
          hit.pickedMesh?.metadata?.isTerrainChunk &&
          hit.distance <= range) ||
        (tool === 'pickaxe' &&
          ['iron', 'aluminium'].includes(hit.pickedMesh?.metadata?.resourceType) &&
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

        if (handler.canInteract(normalizedHit)) provide(prompts, handler, normalizedHit);
      }
      // Primary action remains first even if the secondary provider has higher pick priority.
      if (prompts.length > 1) {
        const order = (key: string) => (key === 'F' ? 0 : key === 'E' ? 1 : 2);
        prompts.sort((a, b) => order(a.key) - order(b.key));
      }
      this.publishPrompts(prompts);
    } else {
      const offered: Prompts = [];
      if (remoteSurvey || this.surveyHandler.canInteract(null)) provide(offered, this.surveyHandler, null);
      // No valid hit for non-placement interactions, or placement handler is active
      this.currentHit = null; // Clear current hit if no valid non-placement interaction target
      this.publishPrompts(offered);
    }
  }

  private publishPrompts(prompts: Prompts): void {
    const cooling = this.coolingAction;
    // Keep the button and its feedback visible while an asynchronous strike is pending.
    if (
      cooling &&
      !this.isInteractionReady &&
      cooling.target === this.targetIdentity() &&
      cooling.tool === useInventoryStore().loadout.hand?.stackId &&
      !prompts.some((action) => action.key === cooling.action.key)
    ) {
      addPrompt(prompts, cooling.action);
      const order = (key: string) => (key === 'F' ? 0 : key === 'E' ? 1 : 2);
      prompts.sort((a, b) => order(a.key) - order(b.key));
    }
    observeActionCooldowns(prompts);
    usePlayerStore().publishInteractions(prompts);
  }

  /** The controller owns hardware keys. Keep machine remapping and held tool logic here. */
  public pressKey(key: string) {
    if (!this.isInitialized || isGameplayInputBlocked()) return;
    const action = useMachineGlanceStore().card
      ? useMachineControlsStore().lookup('key', key)
      : key;
    if (action) this.beginHold('key:' + key.toUpperCase(), action);
  }

  public releaseKey(key: string): void {
    this.endHold('key:' + key.toUpperCase());
  }

  private displayed(key: string) {
    const requested = key.toUpperCase();
    const offered = usePlayerStore().interactions;
    return (
      offered.find((a) => a.key.toUpperCase() === requested) ??
      offered.find((a) => a.alias === requested)
    );
  }

  private targetIdentity(): unknown {
    const mesh = this.currentHit?.pickedMesh;
    if (mesh?.metadata?.isTerrainChunk || mesh?.metadata?.volumetricTerrain) return 'terrain';
    return (
      mesh?.metadata?.buildingId ??
      mesh?.metadata?.station?.buildingId ??
      mesh?.metadata?.dropId ??
      mesh?.metadata?.resourceId ??
      mesh?.uniqueId
    );
  }

  /** Each key or pointer owns its hold. Never carry a hold onto another target/tool. */
  public beginHold(owner: string, key: string): boolean {
    if (!this.isInitialized || isGameplayInputBlocked() || this.heldActions.has(owner))
      return false;
    const action = this.displayed(key);
    if (!action || (action.disabled && !this.providerWaiting(action))) return false;
    // A preview edit is a single step per press, including touch and gamepad.
    if (action.icon === 'rotate' || action.icon === 'cancel') return this.interact(action.key);
    const inventory = useInventoryStore();
    const held: HeldAction = {
      key: action.key,
      repeat: action.repeat,
      identity: actionIdentity(action),
      target: this.targetIdentity(),
      tool: inventory.loadout.hand?.stackId,
      mode: inventory.shovelMode,
      toolAction:
        (['shovel', 'pickaxe'].includes(inventory.loadout.hand?.id ?? '') &&
          ['terrain', 'collect'].includes(action.icon ?? '')) ||
        (inventory.loadout.hand?.id === 'auger' && action.icon === 'auger'),
      icon: action.icon,
    };
    this.heldActions.set(owner, held);
    this.interact(action.key, held);
    return true;
  }

  public endHold(owner: string): void {
    const held = this.heldActions.get(owner);
    this.heldActions.delete(owner);
    if (held?.handler && ![...this.heldActions.values()].some((h) => h.handler === held.handler))
      held.handler.endStroke?.();
  }

  private repeatHeldActions(): void {
    if (!this.heldActions.size) return;
    if (isGameplayInputBlocked() || document.hidden) return this.releaseTool();
    const inventory = useInventoryStore();
    for (const [owner, held] of this.heldActions) {
      // A one-shot stays latched until key/pointer release, even if pending text changes.
      if (held.repeat === false) continue;
      const action = this.displayed(held.key);
      if (
        (action?.disabled && !this.providerWaiting(action)) ||
        (action &&
          (held.toolAction
            ? action.icon !== held.icon
            : actionIdentity(action) !== held.identity)) ||
        this.targetIdentity() !== held.target ||
        inventory.loadout.hand?.stackId !== held.tool ||
        inventory.shovelMode !== held.mode
      ) {
        this.endHold(owner);
      }
    }
    // Recovery is frame-quantized. Keep the hold owner until the rendered hand
    // is free, rather than treating a transient refusal as a canceled command.
    if (
      !inventory.loadout.hand &&
      this.currentHit?.pickedMesh &&
      actionMotionPending(this.currentHit.pickedMesh.getScene())
    )
      return;
    // The most recently pressed action wins the shared cooldown. No OS key-repeat dependency.
    const latest = [...this.heldActions].pop();
    if (
      latest &&
      latest[1].repeat !== false &&
      this.isInteractionReady &&
      this.displayed(latest[1].key) &&
      !this.displayed(latest[1].key)?.disabled &&
      (!latest[1].handler || latest[1].handler.canInteract(this.currentHit)) &&
      !this.interact(latest[1].key, latest[1])
    )
      this.endHold(latest[0]);
  }

  private providerWaiting(action: Pick<WorldAction, 'cooldown'>): boolean {
    return (
      !!action.cooldown &&
      (action.cooldown.pending === true || action.cooldown.readyAt > Date.now())
    );
  }

  /** A navigation arrival may collect the exact loose item originally tapped. */
  public pickupTapped(hit: PickingInfo): boolean {
    const mesh = hit.pickedMesh;
    if (!isTapPickup(mesh) || isGameplayInputBlocked()) return false;
    const foot = this.scene?.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
    if (!foot || !hit.pickedPoint || foot.position.subtract(hit.pickedPoint).length() > 3.5)
      return false;
    if (!useInventoryStore().loadout.hand && collectionReach(hit)) return false;
    for (const handler of this.interactionHandlers) {
      if (handler === this.surveyHandler || !handler.canInteract(hit)) continue;
      const prompts: Prompts = [];
      provide(prompts, handler, hit);
      const action = prompts.find((a) => a.key === 'F');
      handler.onInteract(hit, 'F', action ? this.resourceReporter(action) : undefined);
      return true;
    }
    return false;
  }

  private resourceReporter(action: Prompts[number]): ReportResourceChange {
    const generation = this.generation;
    return (changes) => {
      if (this.isInitialized && generation === this.generation)
        completeResourceAction({ ...action, icon: action.icon ?? 'info' }, changes);
    };
  }

  /** Keyboard and touch buttons use the same current target, eligibility and cooldown. */
  public interact(key = 'F', held?: HeldAction): boolean {
    if (!this.isInitialized || isGameplayInputBlocked()) return false;
    const displayed = this.displayed(key);
    if (!displayed || displayed.disabled) return false;
    const pressedKey = displayed.key.toUpperCase();
    for (const handler of this.interactionHandlers) {
      if (held?.handler && handler !== held.handler) continue;
      const placement: boolean = handler instanceof BuildingPlacementInteractionHandler;
      const previewControl =
        placement && (displayed.icon === 'rotate' || displayed.icon === 'cancel');
      if (!this.isInteractionReady && !previewControl) continue;
      if (!handler.canInteract(this.currentHit)) continue;
      const fresh: Prompts = [];
      provide(fresh, handler, this.currentHit);
      if (
        !fresh.some(
          (action) =>
            !action.disabled &&
            action.key.toUpperCase() === pressedKey &&
            action.targetId === displayed.targetId &&
            action.text === displayed.text
        )
      )
        continue;
      // Preview changes are single steps. They neither spend materials nor
      // inherit a mining cooldown. Verify the live action above even on touch.
      if (previewControl) {
        handler.onInteract(this.currentHit, pressedKey);
        return true;
      }
      const inv = useInventoryStore();
      const handCollection =
        !inv.loadout.hand &&
        (this.currentHit?.pickedMesh?.metadata?.isTerrainChunk ||
          isTapPickup(this.currentHit?.pickedMesh) ||
          ['iron', 'aluminium'].includes(this.currentHit?.pickedMesh?.metadata?.resourceType));
      // A late rendered recovery must not consume another full input cooldown.
      if (
        handCollection &&
        this.currentHit?.pickedMesh &&
        actionMotionPending(this.currentHit.pickedMesh.getScene())
      )
        return false;
      const shovel = handler.endStroke && inv.loadout?.hand?.id === 'shovel';
      if (held) held.handler = handler;
      this.isInteractionReady = false;
      this.coolingAction = placement
        ? undefined
        : {
            action: displayed,
            target: this.targetIdentity(),
            tool: inv.loadout.hand?.stackId,
          };
      const duration = handCollection
        ? collectionMotion.cadenceMs
        : shovel || inv.loadout?.hand?.id === 'pickaxe'
          ? 675
          : this.interactionCooldown;
      showActionFeedback(displayed, duration);
      this.cooldownTimer = setTimeout(() => {
        this.isInteractionReady = true;
        this.cooldownTimer = null;
        this.coolingAction = undefined;
        clearActionFeedback();
        this.repeatHeldActions();
      }, duration);
      handler.onInteract(this.currentHit, pressedKey, this.resourceReporter(displayed));
      if (!held) handler.endStroke?.();
      if (isGameplayInputBlocked()) this.releaseTool();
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
    for (const [owner, held] of this.heldActions)
      if (held.handler === handlerToRemove) this.endHold(owner);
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
    observeActionCooldowns([]);
    resourceInspection.value = null;
    this.generation++;
    clearResourceFeedback();
    if (this.isInitialized) {
      useMachineGlanceStore().aim();
      useMachineControlsStore().connected = false;
    }
    if (this.observer && this.scene) {
      this.scene.onBeforeRenderObservable.remove(this.observer);
      this.observer = null;
    }
    this.releaseTool();
    hideBrush();
    if (this.cooldownTimer) clearTimeout(this.cooldownTimer);
    this.cooldownTimer = null;
    this.coolingAction = undefined;
    clearActionFeedback();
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

// Vite can replace this singleton while its scene survives. Release the old
// render observer before the replacement module initializes.
if (import.meta.hot) {
  import.meta.hot.dispose(() => crosshairService.dispose());
}
