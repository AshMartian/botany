import { doorwayInfluence } from '@/models/building/PressureDoors';
import { shuttleObstruction } from '@/services/DistrictRoutes';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import performanceService from '@/services/PerformanceService';
import { getPlayerHeadPose } from '@/models/common/character/HeadPose';
import {
  animationCameraDirector,
  animationCameraSnapshot,
  blendAnimationCameraPosition,
} from './AnimationCamera';
import { isPlayerViewMesh } from '@/models/scene/ViewRay';
import {
  Vector3,
  UniversalCamera,
  Scene,
  UniversalCamera as BabylonCamera,
  Ray,
  AbstractMesh,
  Scalar, // Added Scalar
  Observer, // Added Observer
  StandardMaterial,
  Quaternion,
  Camera as SceneCamera,
} from '@babylonjs/core';
import { usePlayerStore, Player } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { useMachineStore } from '@/stores/machineStore';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';

// Camera configuration constants
const MAX_DIST_CAMERA_Z = 3.56;
const MAX_DIST_CAMERA_Y = 0.4;
const SHOULDER_OFFSET_X = -0.5; // Offset to the right for over-the-shoulder view
const SHOULDER_OFFSET_Y = -0.244; // Reserve the lower frame for the desktop tool belt.
const SHOULDER_OFFSET_Z = -0.3; // Slight forward offset to prevent clipping
const UPWARD_BOOM_STANDOFF = 0.85;

// Zoom configuration
const MIN_ZOOM = 0.7; // Minimum zoom (closest to player)
const MAX_ZOOM = 2.0; // Maximum zoom (furthest from player)
const ZOOM_SPEED = 0.1; // How fast the zoom changes per scroll

export default class Camera {
  scene: Scene;
  babylonCamera: BabylonCamera;
  meshHead: AbstractMesh | null; // Allow null
  actualDistance: number;
  private readonly machine = useMachineStore();
  private followingWorkshop = false;
  private followingFirstPerson = false;
  private invisibleHelmet?: StandardMaterial;
  private hiddenHelmets = new Set<AbstractMesh>();
  private helmetCandidates: AbstractMesh[] = [];
  private shell?: AbstractMesh;
  private characterRoot?: AbstractMesh;
  private helmetDirty = true;
  private meshObserver?: Observer<AbstractMesh>;
  private playerId = '';
  private cameraObserver?: Observer<SceneCamera>;

  get isAnimationCameraActive() {
    const state = animationCameraSnapshot(this.scene, this.playerId);
    return state.active || state.pending > 0;
  }

  get isAnimationCameraInputBlocked() {
    return animationCameraSnapshot(this.scene, this.playerId).blocksActions;
  }

  public get mode() {
    return usePlayerCameraStore().mode;
  }

  private setHelmetView(firstPerson: boolean) {
    if (firstPerson) {
      if (this.helmetDirty) {
        const meshes = this.characterRoot?.getChildMeshes() ?? this.scene.meshes;
        this.helmetCandidates = meshes.filter((mesh) => mesh.metadata?.playerCameraHead);
        this.shell = meshes.find((mesh) => mesh.name === 'Terr-A chassis');
        this.helmetDirty = false;
      }
      this.invisibleHelmet ??= new StandardMaterial('player eye helmet mask', this.scene);
      this.invisibleHelmet.disableColorWrite = true;
      this.invisibleHelmet.disableDepthWrite = true;
      for (const mesh of this.helmetCandidates) {
        if (mesh.isDisposed() || this.hiddenHelmets.has(mesh)) continue;
        mesh.setMaterialForRenderPass(this.babylonCamera.renderPassId, this.invisibleHelmet);
        this.hiddenHelmets.add(mesh);
      }
    } else if (this.hiddenHelmets.size) {
      for (const mesh of this.hiddenHelmets)
        if (!mesh.isDisposed())
          mesh.setMaterialForRenderPass(this.babylonCamera.renderPassId, undefined);
      this.hiddenHelmets.clear();
    }
  }
  private inspectorSide = 0;
  player: Player | null; // Allow null if player might not exist
  // Leave the lower edge free for the touch strip and keep the pilot out of the jump target.
  private readonly touch = useAppStore().isMobile;
  public zoomFactor = this.touch ? 1.34 : 1.0;

  /** A spreading pinch moves closer; keep the same limits as wheel zoom. */
  public zoomByRatio(ratio: number): void {
    if (!Number.isFinite(ratio) || ratio <= 0) return;
    const workshop = this.machine.workshop;
    if (workshop) workshop.zoom = Scalar.Clamp(workshop.zoom * ratio, 0.55, MAX_ZOOM);
    else if (this.mode !== 'first-person')
      this.zoomFactor = Scalar.Clamp(this.zoomFactor * ratio, MIN_ZOOM, MAX_ZOOM);
  }

  private doorway = 0;
  private toolSide = 0;
  private get shoulderX(): number {
    const held = useInventoryStore().loadout?.hand?.id;
    const target = held === 'shovel' || held === 'pickaxe' ? 1 : 0;
    this.toolSide +=
      (target - this.toolSide) * Math.min(1, this.scene.getEngine().getDeltaTime() * 0.014);
    const offset = SHOULDER_OFFSET_X + 1.04 * this.toolSide;
    if (!this.touch) return offset;
    const engine = this.scene.getEngine();
    const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
    return offset * Math.min(1, aspect * 1.42);
  }
  private wheelSurface?: HTMLElement;
  private _wheelListener: ((event: WheelEvent) => void) | null = null; // Store listener
  private _beforeRenderObserver: Observer<Scene> | null = null; // Store observer

  constructor() {
    this.scene = globalThis.scene;
    this.babylonCamera = new UniversalCamera('playerCamera', Vector3.Zero(), this.scene);

    const store = usePlayerStore();
    this.playerId = store.selfPlayerId ?? '';
    this.player = store.selfPlayer ?? null; // Use nullish coalescing
    this.characterRoot = this.scene.getMeshById('characterRoot_' + store.selfPlayerId) ?? undefined;
    this.meshObserver = this.scene.onNewMeshAddedObservable.add(() => {
      this.helmetDirty = true;
    });

    // Ensure meshHead is found before proceeding
    const mesh = this.scene.getMeshById('playerHead_' + store.selfPlayerId);
    if (!mesh) {
      console.error(`Camera setup failed: Mesh 'playerHead_${store.selfPlayerId}' not found.`);
      // Handle error appropriately - maybe throw or prevent further initialization
      this.meshHead = null; // Assign null
      // Player might also be considered invalid here
      this.player = null;
      this.actualDistance = -MAX_DIST_CAMERA_Z * this.zoomFactor;
      return; // Stop constructor if mesh not found
    }
    this.meshHead = mesh as AbstractMesh;

    this.actualDistance = -MAX_DIST_CAMERA_Z * this.zoomFactor;

    this.init();
  }

  private init() {
    // Guard against calling init if meshHead wasn't found in constructor
    if (!this.meshHead) {
      console.warn('Camera.init skipped: meshHead not found.');
      return;
    }

    this.babylonCamera.maxZ = 500;
    this.babylonCamera.minZ = 0.02;
    this.babylonCamera.name = 'player';
    this.babylonCamera.fov = 1;
    // A rotated up vector remains orthogonal to the aim at the exact poles.
    // Keeping world-up here makes a vertical LookAt matrix degenerate.
    this.babylonCamera.updateUpVectorFromRotation = true;
    this.scene.activeCamera = this.babylonCamera;

    this.setupWheelZoom();
    this.attachCamera();
  }

  private setupWheelZoom(): void {
    const canvas = this.scene.getEngine().getRenderingCanvas();
    if (!canvas) return;

    // Store the listener function
    this._wheelListener = (event: WheelEvent) => {
      if (event.target !== canvas && event.target !== document.getElementById('controller_look'))
        return;
      if (event.ctrlKey) return;
      const inventoryStore = useInventoryStore();
      // Only handle zoom if inventory is not open
      const inventoryOpen = inventoryStore.isOpen || false;
      if (inventoryOpen) return;

      // Prevent default scroll behavior
      event.preventDefault();

      // Determine zoom direction (-1 for zoom in, 1 for zoom out)
      const delta = Math.sign(event.deltaY);

      const workshop = this.machine.workshop;
      if (workshop) {
        workshop.zoom = Scalar.Clamp(workshop.zoom + delta * ZOOM_SPEED, 0.55, MAX_ZOOM);
        return;
      }
      // The eye is fixed. Keep the last shoulder zoom for the return to third person.
      if (this.mode === 'first-person') return;
      this.zoomFactor = Scalar.Clamp(this.zoomFactor + delta * ZOOM_SPEED, MIN_ZOOM, MAX_ZOOM);
    };

    this.wheelSurface = canvas.parentElement ?? canvas;
    this.wheelSurface.addEventListener('wheel', this._wheelListener, { passive: false });
  }

  private attachCamera() {
    // Handoffs must cancel ownership even while another camera renders.
    this._beforeRenderObserver = this.scene.onBeforeRenderObservable.add(() => {
      if (
        this.scene.activeCamera !== this.babylonCamera ||
        this.machine.isOpen ||
        this.machine.workshop
      )
        animationCameraDirector(this.scene, this.playerId).cancel();
    });
    // Read the final animation/IK/tool/gaze pose, just before the camera draws.
    this.cameraObserver = this.scene.onBeforeCameraRenderObservable.add((view) => {
      if (view !== this.babylonCamera || !this.meshHead || this.meshHead.isDisposed()) return;
      const start = performanceService.begin();
      try {
        this.follow(this.meshHead);
        // Babylon cached the scene matrices before this late camera callback.
        // Refresh them so GPU uniforms/culling and the reticle use this eye now.
        this.scene.updateTransformMatrix(true);
      } finally {
        performanceService.end('camera.occlusion', start);
      }
    });
  }

  private follow(head: AbstractMesh) {
    const camera = this.babylonCamera;
    const engine = this.scene.getEngine();
    const frames = Math.min(6, engine.getDeltaTime() * 0.06);
    const workshop = this.machine.workshop;
    const firstPerson = !workshop && this.mode === 'first-person';
    const switching =
      !!workshop !== this.followingWorkshop || firstPerson !== this.followingFirstPerson;
    this.followingFirstPerson = firstPerson;
    this.setHelmetView(firstPerson);
    if (firstPerson) {
      const pose = getPlayerHeadPose(this.scene, this.playerId);
      if (pose?.valid) {
        camera.position.copyFrom(pose.position);
        camera.rotationQuaternion = pose.cameraRotation.clone();
        camera.rotation.copyFrom(pose.cameraRotation.toEulerAngles());
        this.setHelmetView(Vector3.Distance(pose.position, pose.headPosition) < 0.4);
      } else {
        // Fallback during loading or for an unsupported/missing rig only.
        camera.rotationQuaternion = null;
        const frame = this.shell?.metadata?.frame;
        const eyeAdjustment =
          ((frame?.neck ?? 100) - 100) * 0.001 + ((frame?.head ?? 100) - 100) * 0.00117;
        camera.position.copyFrom(head.position);
        camera.position.y -= 0.535 - eyeAdjustment;
        // Mount at the visor rather than the neck's centre. This gives a clear
        // sightline down past the chest to the animated legs and boots.
        // Stay inside the collision body's 30 cm horizontal radius, with room
        // for the torso's forward sway while walking and braking.
        const visor = Scalar.Clamp((0.26 * (frame?.depth ?? 100)) / 100, 0.26, 0.28);
        camera.position.x += Math.sin(head.rotation.y) * visor;
        camera.position.z += Math.cos(head.rotation.y) * visor;
        camera.rotation.set(
          Scalar.Clamp(head.rotation.x, -Math.PI / 2, Math.PI / 2),
          head.rotation.y,
          0
        );
      }
      this.actualDistance = 0;
      this.applyAnimationCamera(head);
      return;
    }
    camera.rotationQuaternion = null;
    this.followingWorkshop = !!workshop;
    const turn = switching ? 1 : 1 - Math.pow(0.8, frames);
    const yawDelta = head.rotation.y + (workshop?.yaw ?? 0) - camera.rotation.y;
    const yaw = camera.rotation.y + Math.atan2(Math.sin(yawDelta), Math.cos(yawDelta)) * turn;
    const pitch = Scalar.Lerp(camera.rotation.x, workshop?.pitch ?? head.rotation.x, turn);
    const pivot = head.position.clone();
    const portrait = window.innerWidth <= 640 && window.innerHeight >= window.innerWidth;
    const moving = this.player?.move.forward.isMoving;
    const threshold = workshop ? 0 : doorwayInfluence(this.scene);
    this.doorway = Scalar.Lerp(this.doorway, threshold, 1 - Math.pow(0.78, frames));
    const desired = workshop
      ? (portrait ? 3.85 : 2.65) * workshop.zoom
      : Scalar.Lerp(
          MAX_DIST_CAMERA_Z * this.zoomFactor - SHOULDER_OFFSET_Z + (moving ? 1.2 : 0),
          2.48 * this.zoomFactor,
          this.doorway
        );
    const ease = 1 - Math.pow(workshop ? 0.78 : 0.98 - 0.13 * this.doorway, frames);
    const distance = switching ? desired : Scalar.Lerp(-this.actualDistance, desired, ease);
    // Orbit the torso for inspection and low angles. The gameplay aim point
    // stays at its usual shoulder height for level and downward views.
    const low = Scalar.Clamp(-pitch / 0.4, 0, 1);
    // Lower the aim pivot for ground work so the player can see the stroke
    // from behind the shoulder without looking straight down.
    const working = this.toolSide * Scalar.Clamp((pitch - 0.24) / 0.56, 0, 1);
    pivot.y -= workshop ? 1.25 : 1.25 * low + 0.64 * working;
    const halfHeight = distance * Math.tan(camera.fov / 2);
    const aspect = engine.getRenderWidth() / Math.max(1, engine.getRenderHeight());
    const panelWidth = Math.min(window.innerWidth * 0.42, 500) + 12;
    const drawer = this.machine.isOpen && this.machine.activeBlueprintId !== 'terr_a' && !portrait;
    const drawerTarget = drawer ? halfHeight * aspect * (panelWidth / window.innerWidth) : 0;
    this.inspectorSide = Scalar.Lerp(this.inspectorSide, drawerTarget, 1 - Math.pow(0.8, frames));
    const side = workshop
      ? portrait
        ? 0
        : -halfHeight * aspect * (panelWidth / window.innerWidth)
      : this.shoulderX * (1 - 0.94 * this.doorway) + this.inspectorSide;
    const up = workshop
      ? portrait
        ? halfHeight * 0.32
        : 0
      : ((this.touch ? 0 : SHOULDER_OFFSET_Y) - MAX_DIST_CAMERA_Y) * (1 - low);

    // Build the actual camera boom in view space before testing occlusion.
    // Limit the vertical drop instead of collapsing the boom into Terr-A
    // when an upward look would put the camera underground.
    const sin = Math.sin(yaw),
      cos = Math.cos(yaw);
    let back = distance * Math.cos(pitch) - up * Math.sin(pitch);
    if (!workshop && pitch < -Math.PI / 3) {
      // Ground avoidance raises the boom at steep upward angles. Keep it
      // behind the arms as well, so a portrait view has a clear overhead aim.
      const weight = Scalar.SmoothStep(0, 1, (-pitch - Math.PI / 3) / (Math.PI / 6));
      back = Math.hypot(back, UPWARD_BOOM_STANDOFF * weight);
    }
    const offset = new Vector3(
      side * cos - back * sin,
      distance * Math.sin(pitch) + up * Math.cos(pitch),
      -side * sin - back * cos
    );
    const surface = window.terrainManager?.sampleHeightAtEngine(pivot.x, pivot.z)?.y;
    const underground = surface !== undefined && pivot.y < surface - 0.6;
    if ((pitch < 0 || workshop) && !underground) {
      const ground = window.terrainManager?.sampleHeightAtEngine(
        pivot.x + offset.x,
        pivot.z + offset.z
      )?.y;
      const floor = (ground ?? head.position.y - 2.16) + 0.18 - pivot.y;
      if (offset.y < floor) {
        offset.y = floor;
      }
    }
    const length = offset.length();
    const ray = new Ray(pivot, offset.scale(1 / length), length);
    const hit = pickWorldRay(
      this.scene,
      ray,
      (mesh) =>
        !mesh.isDisposed() &&
        mesh.isEnabled() &&
        (mesh.checkCollisions || mesh.metadata?.pioneerCameraObstacle === true)
    );
    const obstruction = Math.min(
      hit?.hit ? hit.distance : Infinity,
      shuttleObstruction(this.scene, ray)
    );
    const reach = Math.min(1, Math.max(0.1, obstruction - 0.16) / length) * distance;
    this.actualDistance = -reach;
    // Obstacle avoidance moves the boom, never the player's aim. Looking
    // vertically up still works when the shoulder boom reaches the ground.
    camera.rotation.set(pitch, yaw, 0);
    camera.position.copyFrom(pivot).addInPlace(offset.scaleInPlace(reach / distance));
    this.applyAnimationCamera(head);
  }

  private applyAnimationCamera(head: AbstractMesh) {
    const director = animationCameraDirector(this.scene, this.playerId);
    const pose = getPlayerHeadPose(this.scene, this.playerId);
    const eye = pose?.valid
      ? pose.position
      : head.position.add(
          new Vector3(Math.sin(head.rotation.y) * 0.26, -0.535, Math.cos(head.rotation.y) * 0.26)
        );
    const shot = director.resolve({
      anchor: head.position.subtract(new Vector3(0, 1.05, 0)),
      eye,
      yaw: head.rotation.y,
    });
    if (!shot || shot.weight <= 0) return;
    const camera = this.babylonCamera;
    const curved = !!shot.blendArc;
    const destination = curved
      ? blendAnimationCameraPosition(camera.position, shot)
      : shot.position.clone();
    const ground = window.terrainManager?.sampleHeightAtEngine(destination.x, destination.z)?.y;
    const focusGround = window.terrainManager?.sampleHeightAtEngine(shot.focus.x, shot.focus.z)?.y;
    if (ground !== undefined && (focusGround === undefined || shot.focus.y >= focusGround - 0.6))
      destination.y = Math.max(destination.y, ground + 0.18);
    const span = destination.subtract(shot.focus),
      length = span.length();
    if (length > 1e-5) {
      const ray = new Ray(shot.focus, span.scale(1 / length), length);
      const hit = pickWorldRay(
        this.scene,
        ray,
        (mesh) =>
          !mesh.isDisposed() &&
          mesh.isEnabled() &&
          !isPlayerViewMesh(mesh, this.playerId) &&
          (mesh.checkCollisions || mesh.metadata?.pioneerCameraObstacle === true)
      );
      const obstruction = Math.min(
        hit?.hit ? hit.distance : Infinity,
        shuttleObstruction(this.scene, ray)
      );
      if (obstruction < length)
        destination
          .copyFrom(shot.focus)
          .addInPlace(ray.direction.scale(Math.max(0.1, obstruction - 0.16)));
    }
    const from =
      camera.rotationQuaternion ??
      Quaternion.RotationYawPitchRoll(camera.rotation.y, camera.rotation.x, camera.rotation.z);
    camera.position.copyFrom(
      curved ? destination : Vector3.Lerp(camera.position, destination, shot.weight)
    );
    camera.rotationQuaternion = Quaternion.Slerp(from, shot.rotation, shot.weight).normalize();
    camera.rotation.copyFrom(camera.rotationQuaternion.toEulerAngles());
    this.actualDistance = -Vector3.Distance(camera.position, shot.focus);
    const headCentre = pose?.valid
      ? pose.headPosition
      : eye.subtract(
          new Vector3(Math.sin(head.rotation.y) * 0.26, 0, Math.cos(head.rotation.y) * 0.26)
        );
    this.setHelmetView(Vector3.Distance(camera.position, headCentre) < 0.4);
  }

  // --- Add this cleanup method ---
  public cleanup(): void {
    console.log('🧹 Cleaning up Camera instance...');

    this.setHelmetView(false);
    if (!this.scene.isDisposed) animationCameraDirector(this.scene, this.playerId).cancel();
    if (this.cameraObserver) this.scene.onBeforeCameraRenderObservable.remove(this.cameraObserver);
    this.cameraObserver = undefined;
    this.invisibleHelmet?.dispose();
    this.invisibleHelmet = undefined;
    if (this.meshObserver) this.scene.onNewMeshAddedObservable.remove(this.meshObserver);
    this.meshObserver = undefined;
    this.helmetCandidates = [];
    this.shell = undefined;
    this.characterRoot = undefined;

    // Remove wheel listener
    if (this._wheelListener) {
      this.wheelSurface?.removeEventListener('wheel', this._wheelListener);
      this.wheelSurface = undefined;
      this._wheelListener = null;
      console.log('   - Removed camera wheel listener');
    } else {
      // console.log('   - Camera wheel listener already removed or canvas unavailable.');
    }

    // Remove before render observer
    if (this._beforeRenderObserver && this.scene && !this.scene.isDisposed) {
      // Check scene exists and is not disposed
      this.scene.onBeforeRenderObservable.remove(this._beforeRenderObserver);
      this._beforeRenderObserver = null;
      console.log('   - Removed camera beforeRender observer');
    } else {
      // console.log('   - Camera beforeRender observer already removed or scene disposed.');
    }

    // Dispose the camera itself IF it's appropriate
    // If this is the main scene camera managed by Game.ts, DO NOT dispose it here.
    // If it's a secondary camera specific to PlayerSelf, then dispose it.
    // Assuming it's the main camera (scene.activeCamera), we don't dispose it here.
    // this.babylonCamera?.dispose();

    // Nullify references
    this.meshHead = null;
    this.player = null;
    // this.scene = null; // Avoid nullifying scene if it's managed globally

    console.log('🧹 Camera cleanup complete.');
  }
  // --- End cleanup method ---
}
