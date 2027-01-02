import { structureSupport, type SupportBlueprint } from '@/models/building/StructureSupport';
import { MAX_GRADE_OFFSET } from '@/models/building/BuildHeight';
import { useBuildHeightStore } from '@/stores/buildHeightStore';
import { flatteningBlockMessage } from '@/models/terrain/TerrainEarthworks';
import { factoryFootprint } from '@/models/building/FactoryLayout';
import { type RoomOwner } from '@/services/shared/SharedActions';
import { performanceService } from '@/services/PerformanceService';
import { conveyorSites } from '@/models/machines/ConveyorNetwork';
import { moveCost, moveIssue, movesExcavatorHome } from '@/models/machines/Relocation';
import {
  allLines,
  localBuilding,
  workRadius,
  type GroundChange,
  type Worksite,
} from '@/models/machines/Worksite';
import {
  DEFAULT_FOOTPRINT_RADIUS,
  previewBoundary,
  boundaryTouchesRun,
  siteBoundary,
  structureConflicts,
} from '@/models/building/StructureBoundaries';
import { requestGamePointer } from '@/models/playerSelf/PointerLook';
import {
  conveyorIntersects,
  conveyorLayouts,
  explicitConveyor,
} from '@/models/building/ConveyorGeometry';
import { addStructure, type Obstacle } from '@/models/building/StructureObstacles';
import { runClearance } from '@/models/building/RunPath';
import {
  junctionBlueprint,
  tapPoint,
  overlappingPipes,
  pipeJunctionQuote,
} from '@/models/building/UtilityJunction';
import { freightConflict } from './RoadWorks';
import { DOME } from '@/models/biology/Biosphere';
import { shallowPitGrade } from '@/models/terrain/TerrainEarthworks';
import { isExcavatedEarthworks, isExcavatedSector } from '@/models/terrain/ExcavationSupport';
import { excavationZones } from '@/models/building/ExcavationFootprint';
import { planBackfill, quoteBackfill } from '@/models/terrain/ExcavationFill';
import { debitConstructionMaterials } from '@/models/machines/MaterialAccess';
import { activeOreFrame, engineToOre } from '@/models/terrain/OreCoordinates';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import { linePath, lineTools } from '@/models/building/SitePlan';
import {
  foundationDistance,
  foundationContains,
  foundationSnap,
  rotationYaw,
  type FoundationFootprint,
} from '@/models/building/FoundationFootprint';
import { useMaterialStore } from '@/stores/materialStore';
import { centerViewRay } from '@/models/scene/ViewRay';
import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
import { useProductionStore } from '@/stores/productionStore';
import { localPosition, finitePoint, type Point2 } from '@/models/machines/Spatial';
import { useColonyStore } from '@/stores/colonyStore';
// src/services/BuildingPlacementService.ts
import {
  Scene,
  AbstractMesh,
  TransformNode,
  Vector3,
  Color3,
  Nullable,
  Observer,
  Quaternion,
  Ray,
  StandardMaterial,
  Material,
} from '@babylonjs/core';
import { storeToRefs } from 'pinia';
import { ref, shallowRef, watch, type WatchStopHandle } from 'vue';
import { EXCAVATION_EARTHWORKS_MESSAGE, EXCAVATION_SUPPORT_MESSAGE } from './PlacementMessages';
import { useBuildingStore, type PlacedBuildingData } from '@/stores/buildingStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { IBuildObject } from '@/models/building/BuildObject';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { createBuildingModel } from '@/models/building/BuildingModel';
import crosshairService from '@/services/CrosshairService';
import { BuildingPlacementInteractionHandler } from '@/services/interactionHandlers/BuildingPlacementInteractionHandler';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import WorldManager from '@/models/terrain/WorldManager';

// Keep track of instance for HMR
let currentPlacementServiceInstance: BuildingPlacementService | null = null;

export function activePlacement() {
  return currentPlacementServiceInstance;
}

/** History needs existing support; a funded Move applies its quoted grading after validation. */
export function historyPlacementIssue(site: PlacedBuildingData, paidGrading = false): string {
  return activePlacement()?.historyPlacementIssue(site, paidGrading) ?? 'Return to the construction site';
}

const MAX_CAMERA_RAY_DISTANCE = 35;
const MIN_PLAYER_PLACEMENT_DIST = 2.0;
export const MAX_PLAYER_PLACEMENT_DIST = 14.0;
export const placementReach = (b: IBuildObject) => b.floorPlan ? 18
  : b.id === 'industrial_factory_01' && b.previewFactoryExpansion
    ? Math.max(MAX_PLAYER_PLACEMENT_DIST, (b.footprintRadius ?? 6.3) + 8)
    : MAX_PLAYER_PLACEMENT_DIST;
export function placementGroundFootprint(
  blueprint: SupportBlueprint
) {
  return structureSupport(blueprint).footprint;
}
const RAYCAST_THROTTLE_MS = 50; // Fallback throttle when TerrainManager is unavailable
const CAMERA_POS_EPSILON_SQ = 1e-5;
const CAMERA_DIR_EPSILON_SQ = 1e-6;
const GHOST_LERP_SPEED = 18;
const EARTHWORKS_DEBOUNCE_MS = 160;
const EARTHWORKS_MOVE_THRESHOLD_SQ = 0.25 * 0.25;
export function snapFoundation(
  sites: readonly {
    id: string;
    blueprintId: string;
    position: { x: number; y: number; z: number };
    foundationFootprint?: FoundationFootprint;
    rotation?: { x: number; y: number; z: number; w: number };
  }[],
  blueprint: Pick<IBuildObject, 'id' | 'footprintRadius'>,
  hit: Vector3
) {
  const radius = blueprint.footprintRadius ?? DEFAULT_FOOTPRINT_RADIUS;
  if (blueprint.id === 'terrain_pad_01' || blueprint.id === 'hauler_01') return;
  for (const pad of sites) {
    if (pad.blueprintId !== 'terrain_pad_01') continue;
    const dx = hit.x - pad.position.x,
      dz = hit.z - pad.position.z,
      yaw = rotationYaw(pad.rotation);
    if (!foundationContains(pad.foundationFootprint, dx, dz, yaw, -0.25)) continue;
    const snap =
      !pad.foundationFootprint && radius >= 3 && radius <= 3.75
        ? { x: 0, z: 0 }
        : foundationSnap(pad.foundationFootprint, dx, dz, yaw, radius);
    if (!snap) continue;
    return {
      id: pad.id,
      point: new Vector3(pad.position.x + snap.x, pad.position.y + 0.32, pad.position.z + snap.z),
    };
  }
}

export default class BuildingPlacementService {
  private scene: Scene;
  private buildingStore = useBuildingStore();
  private interactionHandler: BuildingPlacementInteractionHandler;
  private ghostMeshRoot: Nullable<TransformNode> = null;
  private finishes = new Map<AbstractMesh, Nullable<Material>>();
  private ghostMaterialValid: StandardMaterial;
  private ghostMaterialInvalid: StandardMaterial;
  private currentBlueprint: Nullable<IBuildObject> = null;
  private placementObserver: Nullable<Observer<Scene>> = null;
  private lastPlacementPosition: Vector3 = Vector3.Zero();
  private lastPlacementRotation: Quaternion = Quaternion.Identity();
  // UI projections and site quotes follow the same yaw as the model.
  private readonly yaw = ref(0);
  private nextYaw = 0;
  private get currentRotationY() {
    return this.yaw.value;
  }
  private set currentRotationY(value: number) {
    this.yaw.value = value;
  }
  private placementRay: Nullable<Ray> = null;
  private previousPlacementValid: boolean | null = null;
  private foundationId?: string;
  private placementGeneration = 0;
  private stopStoreWatch: WatchStopHandle;
  private lastHitChunkId: string | null = null;
  private lastHitGroundPoint: Vector3 = Vector3.Zero();
  private lastEarthworks = { regolithNeeded: 0, regolithYield: 0 };
  private earthworksDebounceTimer: number | null = null;
  private isEarthworksSettled = false;
  private earthworksBlock = '';
  private heightStamp = '';
  private lastScheduledEarthworksPoint: Vector3 = new Vector3(Infinity, Infinity, Infinity);
  private lastScheduledEarthworksChunkId: string | null = null;
  private cachedCanAffordEarthworks = true;
  private downRay: Ray = new Ray(Vector3.Zero(), Vector3.Down(), 120);
  private lastRaycastTime = 0;
  private lastCameraPos: Vector3 = new Vector3(Infinity, Infinity, Infinity);
  private lastCameraDir: Vector3 = new Vector3(Infinity, Infinity, Infinity);
  private currentCameraDir: Vector3 = Vector3.Forward();
  private hasValidRayHit = false;
  private hasSnappedGhostPosition = false;
  private targetGhostPosition: Vector3 = Vector3.Zero();
  private isGhostVisible = false;
  private lastWithinPlayerRange = false;
  private stackPreview?: { id: string; count: number };
  private lastWorldAim: { x: number; z: number } | null = null;

  constructor(scene: Scene) {
    this.scene = scene;
    this.interactionHandler = new BuildingPlacementInteractionHandler(this);

    this.ghostMaterialValid = new StandardMaterial('ghostValidHolomat', this.scene);
    this.ghostMaterialValid.alpha = 0.55;
    this.ghostMaterialValid.emissiveColor = Color3.FromHexString('#22e5ff');
    this.ghostMaterialValid.diffuseColor = Color3.FromHexString('#14b8d4');
    this.ghostMaterialValid.specularColor = Color3.Black();
    this.ghostMaterialValid.backFaceCulling = false;

    this.ghostMaterialInvalid = new StandardMaterial('ghostInvalidHolomat', this.scene);
    this.ghostMaterialInvalid.alpha = 0.55;
    this.ghostMaterialInvalid.emissiveColor = Color3.FromHexString('#ff3b3b');
    this.ghostMaterialInvalid.diffuseColor = Color3.FromHexString('#cc2222');
    this.ghostMaterialInvalid.specularColor = Color3.Black();
    this.ghostMaterialInvalid.backFaceCulling = false;

    // Watch store changes to start/stop placement
    const { isPlacing, selectedBlueprintId } = storeToRefs(this.buildingStore);

    const drone = () => !!this.buildingStore.worldBuild;
    this.stopStoreWatch = watch([isPlacing, drone], ([active, aerial], [wasActive, wasAerial]) => {
      if (active && !wasActive) {
        const blueprint = this.buildingStore.availableBlueprints.find(
          (bp) => bp.id === selectedBlueprintId.value
        );
        if (blueprint) {
          this.startPlacement(this.buildingStore.configuredBlueprint(blueprint));
        } else {
          console.error('Selected blueprint not found when starting placement.');
          this.buildingStore.cancelPlacement();
        }
      } else if (!active && wasActive) {
        this.stopPlacement();
      } else if (active && aerial !== wasAerial) {
        // Retain the loaded model and rotation. The old ray and earthworks quote belong
        // to the previous camera, even if the new one is aimed at the same ground.
        this.clearEarthworksDebounce();
        this.hasValidRayHit = this.hasSnappedGhostPosition = this.isEarthworksSettled = false;
        this.lastCameraPos.set(Infinity, Infinity, Infinity);
        this.lastWorldAim = null;
        this.lastRaycastTime = -Infinity;
        if (this.isGhostVisible) this.setGhostVisibility(false);
        this.previousPlacementValid = null;
        if (!aerial) this.requestPointerLock();
      }
    });

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    currentPlacementServiceInstance = this;
    console.log('🏗️ BuildingPlacementService initialized.');
  }

  public getGhostMesh(): Nullable<TransformNode> {
    // PlacementSurvey reads the Babylon quaternion, which is not reactive.
    void this.yaw.value;
    return this.ghostMeshRoot;
  }

  public refreshMaterials() {
    this.cachedCanAffordEarthworks = this.canAffordCurrentPlacement(
      this.lastEarthworks.regolithNeeded
    );
  }

  public get placementYaw() {
    return this.currentRotationY;
  }

  public setNextYaw(yaw: number) {
    this.nextYaw = Number.isFinite(yaw) ? yaw : 0;
  }

  private playerPosition() {
    const id = usePlayerStore().selfPlayerId;
    return id ? this.scene.getMeshByName('playerFoot_' + id)?.position : undefined;
  }

  /** Use the snapped pose, including polygon edges, for both steering and the build guard. */
  droneSite() {
    const bp = this.currentBlueprint;
    if (
      !bp ||
      !this.hasValidRayHit ||
      !this.buildingStore.worldAim ||
      this.lastWorldAim !== this.buildingStore.worldAim
    )
      return;
    const { x, z } = this.lastHitGroundPoint;
    const radius = Math.max(MIN_PLAYER_PLACEMENT_DIST, (bp.footprintRadius ?? 0) + 0.3);
    const shape = bp.foundationFootprint;
    const foot = this.playerPosition();
    if (!foot) return;
    const d = Math.hypot(x - foot.x, z - foot.z);
    const overlap =
      shape?.shape === 'polygon'
        ? d < MIN_PLAYER_PLACEMENT_DIST ||
          foundationDistance(shape, foot.x - x, foot.z - z, this.currentRotationY) < 0.3
        : d < radius;
    const reach = placementReach(bp);
    return { x, z, radius, overlap, reach, outside: d > reach };
  }

  private refreshDroneRange() {
    const site = this.droneSite();
    if (!site) return;
    this.lastWithinPlayerRange = !site.overlap && !site.outside;
    if (site.overlap) this.routeConflict = 'Too close to your suit · move the preview away';
    else if (site.outside)
      this.routeConflict = 'Outside reach · move inside the dashed ' + site.reach + ' m ring';
  }

  // Inspect candidate poses without replacing the active ghost's blocker.
  private probe(bp: IBuildObject, target: Vector3, yaw: number, support = '', exclude = '') {
    const conflict = this.routeConflict;
    try {
      return this.validatePosition(bp, target, yaw, support, '', exclude)
        ? ''
        : this.routeConflict || 'Choose clear ground';
    } finally {
      this.routeConflict = conflict;
    }
  }

  /** Only generated defaults use the search. A ground click always goes straight to worldAim. */
  public suggestAim(bp: IBuildObject, point: Point2, yaw = 0): Point2 | null {
    const player = this.playerPosition();
    if (!player || !finitePoint(point)) return null;
    const reach = placementReach(bp);
    const min = Math.max(MIN_PLAYER_PLACEMENT_DIST, (bp.footprintRadius ?? 0) + 0.3);
    if (min > reach) return null;
    const dx = point.x - player.x,
      dz = point.z - player.z;
    const bearing = Math.atan2(dx, dz);
    const radius = Math.min(reach - 0.1, Math.max(min + 0.1, Math.hypot(dx, dz)));
    // Prefer a nearby site in the same part of the screen. Bound the work in dense colonies.
    for (const r of [radius, (min + reach) / 2, reach - 0.4]) {
      for (let i = 0; i < 12; i++) {
        const angle = bearing + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * (Math.PI / 6);
        const x = player.x + r * Math.sin(angle),
          z = player.z + r * Math.cos(angle);
        const sample = window.terrainManager?.sampleHeightAtEngine(x, z);
        if (!sample || !Number.isFinite(sample.y)) continue;
        const hit = new Vector3(x, sample.y, z);
        const snap = snapFoundation(this.buildingStore.placedBuildings, bp, hit);
        const target = snap?.point ?? hit;
        const distance = Math.hypot(target.x - player.x, target.z - player.z);
        if (distance < min || distance > reach) continue;
        if (!this.probe(bp, target, yaw, snap?.id)) return { x, z };
      }
    }
    return null;
  }

  private readonly heightPose = shallowRef<{ position: { x: number; y: number; z: number }; height: number }>();

  public heightControl() { return this.heightPose.value; }

  public historyPlacementIssue(site: PlacedBuildingData, paidGrading = false) {
    const player = this.playerPosition();
    const source = BuildRegistry.getById(site.blueprintId);
    const position = site.globalPosition
      ? localPosition(site.globalPosition, WorldManager.getSpatialOrigin())
      : site.position;
    const { x, y, z } = position;
    const yaw = rotationYaw(site.rotation);
    if (!source || !finitePoint(position) || !Number.isFinite(y) || !Number.isFinite(yaw))
      return 'Site changed. Reopen Manage.';
    const ground = window.terrainManager?.sampleHeightAtEngine(x, z);
    if (!player || !ground || !Number.isFinite(ground.y)) return 'Return to the construction site';
    const shape =
      site.factoryLayout === 1
        ? factoryFootprint(useProductionStore().data.units[site.id]?.expanded)
        : site.foundationFootprint;
    const radius =
      site.factoryLayout === 1 && shape
        ? Math.hypot(shape.width, shape.depth) / 2
        : workRadius(site);
    const bp = {
      ...source,
      footprintRadius: radius,
      floorPlan: site.floorPlan,
      foundationFootprint: shape,
    };
    const distance = Math.hypot(x - player.x, z - player.z);
    if (distance > placementReach(bp)) return 'Move closer to the construction site';
    if (
      distance < MIN_PLAYER_PLACEMENT_DIST ||
      (site.foundationFootprint?.shape !== 'polygon' && distance < radius + 0.3)
    )
      return 'Step clear of the construction site';
    const target = new Vector3(x, y, z);
    if (site.foundationId) {
      const snap = snapFoundation(this.buildingStore.placedBuildings, bp, target);
      if (snap?.id !== site.foundationId || Vector3.Distance(snap.point, target) > 0.01)
        return 'Original support changed. Choose Move.';
    } else if (paidGrading !== true && Math.abs(ground.y - y) > 0.05) {
      return 'Ground height changed. Choose Move.';
    }
    return this.probe(bp, target, yaw, site.foundationId, site.id);
  }

  public rotateGhost(deltaRadians = Math.PI / 4): void {
    if (this.buildingStore.powerpackTarget) return;
    if (!Number.isFinite(deltaRadians) || this.buildingStore.isPlacementPending) return;
    this.currentRotationY = (this.currentRotationY + deltaRadians) % (Math.PI * 2);
    const rotationQuat = Quaternion.FromEulerAngles(0, this.currentRotationY, 0);
    this.lastPlacementRotation.copyFrom(rotationQuat);
    this.isEarthworksSettled = false;
    this.buildingStore.canPlan = false;
    this.clearEarthworksDebounce();
    this.evaluateEarthworksNow();
    if (this.ghostMeshRoot) {
      if (!this.ghostMeshRoot.rotationQuaternion) {
        this.ghostMeshRoot.rotationQuaternion = rotationQuat.clone();
      } else {
        this.ghostMeshRoot.rotationQuaternion.copyFrom(rotationQuat);
      }
    }
  }

  private applyMaterialToHierarchy(root: TransformNode, material: Nullable<Material>): void {
    // Keep authored finishes visible from the drone. A projected footprint shows
    // placement status there. On foot the translucent model keeps the reticle clear.
    if (!this.finishes.size) {
      if (root instanceof AbstractMesh) this.finishes.set(root, root.material);
      for (const mesh of root.getChildMeshes(false)) this.finishes.set(mesh, mesh.material);
    }
    for (const [mesh, finish] of this.finishes) {
      mesh.material = this.buildingStore.worldBuild ? finish : material;
    }
  }

  private setGhostVisibility(visible: boolean): void {
    if (!this.ghostMeshRoot) {
      this.isGhostVisible = false;
      return;
    }
    this.ghostMeshRoot.setEnabled(visible);
    for (const descendant of this.ghostMeshRoot.getDescendants(false)) {
      descendant.setEnabled(visible);
    }
    if (this.ghostMeshRoot instanceof AbstractMesh) {
      this.ghostMeshRoot.isVisible = visible;
    }
    const childMeshes = this.ghostMeshRoot.getChildMeshes(false);
    for (const mesh of childMeshes) {
      mesh.setEnabled(visible);
      mesh.isVisible = visible;
    }
    this.isGhostVisible = visible;
  }

  private async startPlacement(blueprint: IBuildObject): Promise<void> {
    useBuildHeightStore().enabled = false;
    this.heightPose.value = undefined;
    console.log(`[Placement Start] Starting placement for: ${blueprint.name}`);
    const generation = ++this.placementGeneration;
    this.currentBlueprint = blueprint;
    this.stackPreview = undefined;
    this.routeConflict = '';
    this.buildingStore.placementBlock = '';
    this.buildingStore.setPlacementStatus(false);
    this.previousPlacementValid = null;
    const moving = this.buildingStore.worldBuild?.moving && this.buildingStore.moveSource();
    this.currentRotationY = moving ? rotationYaw(moving.rotation) : this.nextYaw;
    this.nextYaw = 0;
    this.lastHitChunkId = null;
    this.lastEarthworks = { regolithNeeded: 0, regolithYield: 0 };
    this.clearEarthworksDebounce();
    this.isEarthworksSettled = false;
    this.buildingStore.canPlan = false;
    this.lastScheduledEarthworksPoint.set(Infinity, Infinity, Infinity);
    this.lastScheduledEarthworksChunkId = null;
    this.cachedCanAffordEarthworks = this.canAffordCurrentPlacement(0);
    this.lastRaycastTime = 0;
    this.lastCameraPos.set(Infinity, Infinity, Infinity);
    this.lastCameraDir.set(Infinity, Infinity, Infinity);
    this.hasValidRayHit = false;
    this.hasSnappedGhostPosition = false;
    this.targetGhostPosition.set(0, 0, 0);
    this.isGhostVisible = false;
    this.lastWithinPlayerRange = false;
    this.lastPlacementRotation.copyFrom(Quaternion.Identity());
    this.foundationId = undefined;

    // Register interaction handler with crosshair service immediately
    crosshairService.registerInteractionHandler(this.interactionHandler);
    this.lastWorldAim = null;
    if (!this.buildingStore.worldBuild) this.requestPointerLock();
    this.scene.getEngine().getRenderingCanvas()?.addEventListener('click', this.placeByClick);

    try {
      this.placementRay = new Ray(Vector3.Zero(), Vector3.Forward(), MAX_CAMERA_RAY_DISTANCE);

      const rootNode = await createBuildingModel(
        blueprint,
        `ghost_${blueprint.id}_${Date.now()}`,
        this.scene
      );
      if (
        generation !== this.placementGeneration ||
        !this.buildingStore.isPlacing ||
        this.currentBlueprint !== blueprint
      ) {
        rootNode.dispose(false, false);
        return;
      }
      const bounds = rootNode.getHierarchyBoundingVectors(true, (mesh) => mesh.isEnabled() && mesh.isVisible);
      rootNode.metadata = { ...rootNode.metadata, supportAudit: { height: Math.max(0, bounds.max.y), width: bounds.max.x - bounds.min.x, depth: bounds.max.z - bounds.min.z } };
      this.ghostMeshRoot = rootNode;
      this.setGhostVisibility(false);
      this.ghostMeshRoot.metadata = { ...rootNode.metadata, isInteractable: false };
      this.ghostMeshRoot.rotationQuaternion = Quaternion.FromEulerAngles(
        0,
        this.currentRotationY,
        0
      );
      for (const mesh of rootNode.getChildMeshes()) {
        mesh.isPickable = false;
        mesh.checkCollisions = false;
      }
      this.applyMaterialToHierarchy(rootNode, this.ghostMaterialInvalid);
      this.previousPlacementValid = false;

      this.placementObserver = this.scene.onBeforeRenderObservable.add(() => {
        const started = performanceService.begin();
        try {
          this.updatePlacement();
        } finally {
          performanceService.end('build.placement', started);
        }
      });
    } catch (error) {
      if (generation !== this.placementGeneration) return;
      console.error(
        `[Placement Start Error] Failed to load or instantiate ghost for ${blueprint.name}:`,
        error
      );
      crosshairService.unregisterInteractionHandler(this.interactionHandler);
      this.buildingStore.cancelPlacement();
      this.buildingStore.placementError = 'Preview unavailable · select the structure again';
    }
  }

  private updatePlacement(): void {
    if (this.buildingStore.isPlacementPending) return;
    if (
      !this.currentBlueprint ||
      !this.placementRay ||
      !this.scene.activeCamera ||
      !this.ghostMeshRoot
    ) {
      return;
    }

    const now = performance.now();
    const camera = this.scene.activeCamera;
    // Don't aim or charge a shoulder placement from the drone's return flight.
    if (!this.buildingStore.worldBuild && camera.name === 'construction-view') return;
    camera.getDirectionToRef(Vector3.Forward(), this.currentCameraDir);

    const cameraChanged =
      Vector3.DistanceSquared(camera.globalPosition, this.lastCameraPos) > CAMERA_POS_EPSILON_SQ ||
      Vector3.DistanceSquared(this.currentCameraDir, this.lastCameraDir) > CAMERA_DIR_EPSILON_SQ;

    const terrainManager = window.terrainManager;
    const world = this.buildingStore.worldBuild;
    const aim = this.buildingStore.worldAim;
    // A module occupies the existing supports and inherits the host's rotation.
    // Never flatten, re-pay the foundation or create a second grid node.
    const stack = this.buildingStore.powerpackTarget;
    if (stack && this.currentBlueprint.id === POWERPACK.host) {
      const count = powerpackModules(useProductionStore().data.units[stack.id]);
      if (!this.stackPreview) {
        this.clearEarthworksDebounce();
        this.isEarthworksSettled = false;
        this.lastEarthworks = { regolithNeeded: 0, regolithYield: 0 };
        this.buildingStore.setEarthworksPreview(0, 0);
        this.lastScheduledEarthworksPoint.set(Infinity, Infinity, Infinity);
        this.refreshMaterials();
      }
      const { x, y, z } = stack.position;
      if (this.stackPreview?.id !== stack.id || this.stackPreview.count !== count)
        this.stackPreview = { id: stack.id, count };
      this.lastWorldAim = aim;
      this.hasValidRayHit = true;
      this.lastHitGroundPoint.set(x, y, z);
      this.targetGhostPosition.set(x, y + count * POWERPACK.pitch, z);
      this.ghostMeshRoot.position.copyFrom(this.targetGhostPosition);
      this.ghostMeshRoot.rotationQuaternion?.copyFromFloats(
        stack.rotation.x,
        stack.rotation.y,
        stack.rotation.z,
        stack.rotation.w
      );
      const full = count >= POWERPACK.maxModules;
      if (this.isGhostVisible === full) this.setGhostVisibility(!full);
      if (useColonyStore().aim?.x !== x || useColonyStore().aim?.z !== z)
        useColonyStore().aim = { x, z };
      this.routeConflict = '';
      this.lastWithinPlayerRange = false;
      this.refreshDroneRange();
      if (full) this.routeConflict = 'Stack full · choose open ground';
      this.buildingStore.canPlan = !full && this.lastWithinPlayerRange;
      this.syncPlacementFeedback(this.buildingStore.canPlan && this.cachedCanAffordEarthworks);
      return;
    }
    if (this.stackPreview) {
      this.stackPreview = undefined;
      this.hasValidRayHit = false;
      this.lastWorldAim = null;
    }
    const heightDraft = useBuildHeightStore();
    const heightStamp = [heightDraft.mode, heightDraft.level, heightDraft.reference].join(':');
    const heightChanged = heightStamp !== this.heightStamp;
    const shouldRaycast = heightChanged || (world
      ? aim !== this.lastWorldAim ||
        (!!aim && !this.hasValidRayHit && now - this.lastRaycastTime >= EARTHWORKS_DEBOUNCE_MS)
      : cameraChanged &&
        (terrainManager ? true : now - this.lastRaycastTime >= RAYCAST_THROTTLE_MS));

    if (shouldRaycast) {
      this.lastRaycastTime = now;
      this.lastCameraPos.copyFrom(camera.globalPosition);
      this.lastCameraDir.copyFrom(this.currentCameraDir);

      this.lastWorldAim = aim;
      if (!world) centerViewRay(camera, MAX_CAMERA_RAY_DISTANCE, this.placementRay);

      let targetGroundPoint: Vector3 | null = null;
      let targetChunkId: string | null = null;

      if (world) {
        const sample = aim && terrainManager?.sampleHeightAtEngine(aim.x, aim.z);
        if (aim && sample) {
          targetGroundPoint = new Vector3(aim.x, sample.y, aim.z);
          targetChunkId = sample.chunkId;
        }
      } else if (terrainManager) {
        const fastHit = terrainManager.raycastTerrainFast(
          this.placementRay,
          MAX_CAMERA_RAY_DISTANCE
        );
        if (fastHit) {
          targetGroundPoint = fastHit.point;
          targetChunkId = fastHit.chunkId;
        }
      } else {
        const hit = this.scene.pickWithRay(
          this.placementRay,
          (mesh) => mesh.metadata?.isTerrainChunk === true && mesh.isVisible && mesh.isEnabled()
        );
        if (hit?.hit && hit.pickedPoint) {
          targetGroundPoint = hit.pickedPoint;
          if (hit.pickedMesh?.metadata?.isTerrainChunk === true) {
            const parts = hit.pickedMesh.name.split('_');
            targetChunkId = `${parts[parts.length - 2]}_${parts[parts.length - 1]}`;
          }
        }
      }

      const reach = placementReach(this.currentBlueprint);
      if (targetGroundPoint) {
        let withinPlayerRange = true;

        // Limit placement to a natural radius around the player
        const playerId = usePlayerStore().selfPlayerId;
        const playerFoot = playerId ? this.scene.getMeshByName('playerFoot_' + playerId) : null;
        if (playerFoot && !world) {
          const dx = targetGroundPoint.x - playerFoot.position.x;
          const dz = targetGroundPoint.z - playerFoot.position.z;
          const distSq = dx * dx + dz * dz;

          const safeDistance = Math.max(
            MIN_PLAYER_PLACEMENT_DIST,
            (this.currentBlueprint.footprintRadius ?? 0) + 0.3
          );
          if (
            this.currentBlueprint.foundationFootprint?.shape === 'polygon'
              ? distSq < MIN_PLAYER_PLACEMENT_DIST ** 2
              : distSq < safeDistance * safeDistance
          ) {
            withinPlayerRange = false;
          } else if (distSq > reach * reach) {
            // Clamp ghost smoothly to the outer placement ring around the player
            const dist = Math.sqrt(distSq);
            const clampedX = playerFoot.position.x + (dx / dist) * reach;
            const clampedZ = playerFoot.position.z + (dz / dist) * reach;

            if (terrainManager) {
              const sampled = terrainManager.sampleHeightAtEngine(clampedX, clampedZ);
              if (sampled) {
                targetGroundPoint = new Vector3(clampedX, sampled.y, clampedZ);
                targetChunkId = sampled.chunkId;
              } else {
                withinPlayerRange = false;
              }
            } else {
              this.downRay.origin.set(clampedX, playerFoot.position.y + 40, clampedZ);
              const clampHit = this.scene.pickWithRay(
                this.downRay,
                (mesh) =>
                  mesh.metadata?.isTerrainChunk === true && mesh.isVisible && mesh.isEnabled()
              );
              if (clampHit?.hit && clampHit.pickedPoint) {
                targetGroundPoint = clampHit.pickedPoint;
                if (clampHit.pickedMesh?.metadata?.isTerrainChunk === true) {
                  const parts = clampHit.pickedMesh.name.split('_');
                  targetChunkId = `${parts[parts.length - 2]}_${parts[parts.length - 1]}`;
                } else {
                  targetChunkId = null;
                }
              } else {
                withinPlayerRange = false;
              }
            }
          }
        }

        this.heightStamp = heightStamp;
        const support = structureSupport(this.currentBlueprint);
        const snap = snapFoundation(
          this.buildingStore.placedBuildings,
          this.currentBlueprint,
          targetGroundPoint
        );
        this.foundationId = snap?.id;
        if (snap) {
          targetGroundPoint = snap.point;
          targetChunkId = null;
          if (playerFoot && !world) {
            const d = Math.hypot(
              snap.point.x - playerFoot.position.x,
              snap.point.z - playerFoot.position.z
            );
            withinPlayerRange =
              d >=
                Math.max(
                  MIN_PLAYER_PLACEMENT_DIST,
                  (this.currentBlueprint.footprintRadius ?? 0) + 0.3
                ) && d <= reach;
          }
        }
        if (
          !snap &&
          targetChunkId &&
          terrainManager &&
          this.currentBlueprint.id !== 'pipe_joint_01'
        ) {
          const p = engineToOre(targetGroundPoint);
          const radius = this.currentBlueprint.footprintRadius ?? 2.2;
          // Only raise the anchor if native grading can actually reach the low spot.
          if (
            !isExcavatedSector(
              useProductionStore().data.excavation,
              p.x,
              p.z,
              radius + WorldManager.chunkSize / 127,
              activeOreFrame()
            )
          )
            targetGroundPoint.y = shallowPitGrade(
              targetGroundPoint,
              radius,
              (x, z) => terrainManager.sampleHeightAtEngine(x, z)?.y
            );
        }
        heightDraft.enabled = support.mode === 'grade';
        const level = heightDraft.resolve(targetGroundPoint.y, support.floor, !!snap || support.mode !== 'grade');
        if (!snap && support.mode === 'grade') targetGroundPoint.y = level;
        this.targetGhostPosition.copyFrom(targetGroundPoint);
        this.lastPlacementPosition.copyFrom(this.targetGhostPosition);
        this.lastHitGroundPoint.copyFrom(targetGroundPoint);
        this.lastWithinPlayerRange = withinPlayerRange;
        if (!withinPlayerRange && playerFoot) {
          const d = Math.hypot(
            targetGroundPoint.x - playerFoot.position.x,
            targetGroundPoint.z - playerFoot.position.z
          );
          this.routeConflict =
            d > reach
              ? 'Outside reach · move inside the dashed ' + reach + ' m ring'
              : 'Too close to your suit · move the preview away';
        }
        this.hasValidRayHit = true;
        this.lastHitChunkId = targetChunkId;
        useColonyStore().aim = { x: this.targetGhostPosition.x, z: this.targetGhostPosition.z };

        if (world || !this.hasSnappedGhostPosition) {
          this.ghostMeshRoot.position.copyFrom(this.targetGhostPosition);
          this.hasSnappedGhostPosition = true;
        }
      } else {
        useColonyStore().aim = null;
        this.hasValidRayHit = false;
        this.lastWithinPlayerRange = false;
        this.lastHitChunkId = null;
      }
    }

    if (this.hasValidRayHit) {
      const p = this.targetGhostPosition, height = this.ghostMeshRoot.metadata?.supportAudit?.height ?? 2;
      const old = this.heightPose.value;
      if (!old || old.position.x !== p.x || old.position.y !== p.y || old.position.z !== p.z || old.height !== height)
        this.heightPose.value = { position: { x: p.x, y: p.y, z: p.z }, height };
      // Smoothly interpolate ghost position at render rate
      const dt = Math.min(this.scene.getEngine().getDeltaTime() / 1000, 0.1);
      const lerpAlpha = 1 - Math.exp(-GHOST_LERP_SPEED * dt);
      Vector3.LerpToRef(
        this.ghostMeshRoot.position,
        this.targetGhostPosition,
        lerpAlpha,
        this.ghostMeshRoot.position
      );

      const rotationQuat = Quaternion.FromEulerAngles(0, this.currentRotationY, 0);
      if (!this.ghostMeshRoot.rotationQuaternion) {
        this.ghostMeshRoot.rotationQuaternion = rotationQuat;
      } else {
        this.ghostMeshRoot.rotationQuaternion.copyFrom(rotationQuat);
      }
      this.lastPlacementRotation.copyFrom(rotationQuat);

      if (!this.isGhostVisible) {
        this.setGhostVisibility(true);
      }

      // True 160ms debounce for heavier previewFlattenAtPoint earthworks evaluation
      const movedSq = Vector3.DistanceSquared(
        this.lastHitGroundPoint,
        this.lastScheduledEarthworksPoint
      );
      const chunkChanged = this.lastHitChunkId !== this.lastScheduledEarthworksChunkId;
      if (
        (world ? movedSq > 0 : movedSq >= EARTHWORKS_MOVE_THRESHOLD_SQ) ||
        chunkChanged ||
        ((!this.isEarthworksSettled || heightDraft.quoting) && this.earthworksDebounceTimer === null)
      ) {
        this.scheduleEarthworksEvaluation();
      }
      // Keep immediate footprint feedback during a drag. The drone waits for
      // canPlan (settled fill quote) and shoulder clicks recheck synchronously.
      // Walking changes reach even when the ghost and fill quote remain stationary.
      if (world) this.refreshDroneRange();
      const clear = this.lastWithinPlayerRange && this.validatePosition();
      this.buildingStore.canPlan = clear && this.isEarthworksSettled;
      // The pipe graph and available materials can change while the ghost stays
      // still; its splice surcharge must never leave a stale Build action armed.
      if (this.isEarthworksSettled && this.currentBlueprint.id === 'pipe_joint_01')
        this.cachedCanAffordEarthworks = this.canAffordCurrentPlacement(
          this.lastEarthworks.regolithNeeded
        );
      const funded = this.isEarthworksSettled
        ? this.cachedCanAffordEarthworks
        : this.canAffordCurrentPlacement(0);
      this.syncPlacementFeedback(clear && funded);
    } else {
      this.heightPose.value = undefined;
      heightDraft.enabled = false;
      heightDraft.quoting = false;
      this.routeConflict = '';
      this.buildingStore.placementBlock = world && aim ? 'Ground loading · try another spot' : '';
      this.clearEarthworksDebounce();
      this.isEarthworksSettled = false;
      this.buildingStore.canPlan = false;
      this.lastScheduledEarthworksPoint.set(Infinity, Infinity, Infinity);
      this.lastScheduledEarthworksChunkId = null;

      if (this.lastEarthworks.regolithNeeded !== 0 || this.lastEarthworks.regolithYield !== 0) {
        this.lastEarthworks = { regolithNeeded: 0, regolithYield: 0 };
        this.buildingStore.setEarthworksPreview(0, 0);
      }

      this.buildingStore.canPlan = false;
      if (this.buildingStore.canPlace) {
        this.buildingStore.setPlacementStatus(false);
      }

      if (this.isGhostVisible) {
        this.setGhostVisibility(false);
      }
      this.hasSnappedGhostPosition = false;

      if (this.previousPlacementValid !== false) {
        this.previousPlacementValid = false;
        this.applyMaterialToHierarchy(this.ghostMeshRoot, this.ghostMaterialInvalid);
      }
    }
  }

  private clearEarthworksDebounce(): void {
    if (this.earthworksDebounceTimer !== null) {
      window.clearTimeout(this.earthworksDebounceTimer);
      this.earthworksDebounceTimer = null;
    }
  }

  private scheduleEarthworksEvaluation(): void {
    useBuildHeightStore().quoting = true;
    this.clearEarthworksDebounce();
    this.lastScheduledEarthworksPoint.copyFrom(this.lastHitGroundPoint);
    this.lastScheduledEarthworksChunkId = this.lastHitChunkId;
    this.isEarthworksSettled = false;
    this.buildingStore.canPlan = false;

    this.earthworksDebounceTimer = window.setTimeout(() => {
      this.earthworksDebounceTimer = null;
      this.evaluateEarthworksNow();
    }, EARTHWORKS_DEBOUNCE_MS);
  }

  private evaluateEarthworksNow(): void {
    if (!this.currentBlueprint || !this.buildingStore.isPlacing || !this.hasValidRayHit) {
      return;
    }

    let earthworks = { regolithNeeded: 0, regolithYield: 0 };
    this.earthworksBlock = '';
    let loadingBorder = false;

    // A compact pipe fitting rests on the existing surface and never flattens it.
    const pipeFitting = this.currentBlueprint.id === 'pipe_joint_01';
    if (this.lastHitChunkId && !pipeFitting && !this.foundationId) {
      const innerRadius = this.currentBlueprint.footprintRadius ?? 2.2;
      const blendRadius = innerRadius + 2.5;
      const modManager = TerrainModificationManager.getInstance();
      modManager.setScene(this.scene);
      const footprint = placementGroundFootprint(this.currentBlueprint);
      const chunkId = this.lastHitChunkId;
      const plan = performanceService.measure('build.earthworks', () =>
        modManager.previewFlattenAtPoint(
          chunkId,
          this.lastHitGroundPoint.x,
          this.lastHitGroundPoint.z,
          this.lastHitGroundPoint.y,
          innerRadius,
          blendRadius,
          footprint ? { footprint, yaw: this.currentRotationY } : undefined,
          this.buildingStore.worldBuild?.moving?.id,
          this.currentBlueprint?.id === DOME
        )
      );
      this.earthworksBlock = flatteningBlockMessage(plan.blocked);
      loadingBorder = plan.blocked === 'loading';
      earthworks = {
        regolithNeeded: plan.regolithNeeded,
        regolithYield: plan.regolithYield,
      };
    }

    if (
      earthworks.regolithNeeded !== this.lastEarthworks.regolithNeeded ||
      earthworks.regolithYield !== this.lastEarthworks.regolithYield
    ) {
      this.lastEarthworks = earthworks;
      this.buildingStore.setEarthworksPreview(earthworks.regolithNeeded, earthworks.regolithYield);
    }

    this.cachedCanAffordEarthworks = this.canAffordCurrentPlacement(earthworks.regolithNeeded);
    this.lastScheduledEarthworksPoint.copyFrom(this.lastHitGroundPoint);
    this.lastScheduledEarthworksChunkId = this.lastHitChunkId;
    this.isEarthworksSettled = true;
    useBuildHeightStore().quoting = loadingBorder;

    if (this.buildingStore.worldBuild) this.refreshDroneRange();
    this.buildingStore.canPlan = this.lastWithinPlayerRange && this.validatePosition();
    const isValid = this.buildingStore.canPlan && this.cachedCanAffordEarthworks;
    this.syncPlacementFeedback(isValid);
    if (loadingBorder) {
      this.isEarthworksSettled = false;
      this.clearEarthworksDebounce();
      this.earthworksDebounceTimer = window.setTimeout(() => {
        this.earthworksDebounceTimer = null;
        this.evaluateEarthworksNow();
      }, 500);
    }
  }

  private canAffordCurrentPlacement(extraRegolith = 0): boolean {
    if (!this.currentBlueprint) {
      return false;
    }

    const moving = this.buildingStore.worldBuild?.moving;
    if (moving)
      return useMaterialStore().canFund(
        moveCost(extraRegolith, useProductionStore().data.worksites?.[moving.id])
      );
    const sites = this.buildingStore.placedBuildings,
      lines = useProductionStore().data.lines ?? [];
    const cuts =
      this.currentBlueprint.id === 'pipe_joint_01'
        ? overlappingPipes(this.lastHitGroundPoint, sites, lines)
        : [];
    const spliceCost = pipeJunctionQuote(
      { id: 'preview-fitting', blueprintId: 'pipe_joint_01', position: this.lastHitGroundPoint },
      sites,
      lines,
      cuts
    ).cost;
    const kitStackId = this.buildingStore.placingFromInventoryStackId;
    if (kitStackId) {
      const inventoryStore = useInventoryStore();
      const hasKit = inventoryStore.items.some(
        (item) => item.stackId === kitStackId && item.quantity >= 1
      );
      if (!hasKit) {
        return false;
      }
      return useMaterialStore().canFund({
        ...spliceCost,
        ...(extraRegolith > 0 ? { Regolith: extraRegolith } : {}),
      });
    }

    const combinedCost = { ...this.currentBlueprint.resourceCost };
    for (const [name, amount] of Object.entries(spliceCost))
      combinedCost[name] = (combinedCost[name] ?? 0) + amount;
    if (extraRegolith > 0) {
      combinedCost.Regolith = (combinedCost.Regolith || 0) + extraRegolith;
    }
    return useMaterialStore().canFund(combinedCost);
  }

  private syncPlacementFeedback(isValid: boolean): void {
    this.buildingStore.placementBlock = this.routeConflict;
    if (isValid !== this.buildingStore.canPlace) {
      this.buildingStore.setPlacementStatus(isValid);
    }

    // A clear, unfunded blueprint can still be staked in drone mode.
    const clear =
      isValid ||
      (!this.stackPreview &&
        this.buildingStore.canPlan &&
        !!this.buildingStore.worldBuild &&
        this.currentBlueprint?.id !== DOME &&
        !this.buildingStore.placingFromInventoryStackId &&
        !this.buildingStore.worldBuild.junctionLine);
    if (this.ghostMeshRoot && clear !== this.previousPlacementValid) {
      this.applyMaterialToHierarchy(
        this.ghostMeshRoot,
        clear ? this.ghostMaterialValid : this.ghostMaterialInvalid
      );
      this.previousPlacementValid = clear;
    }
  }

  public routeConflict = '';
  private blocked(reason: string): false {
    this.routeConflict = reason;
    return false;
  }

  private placementSites(skip = '') {
    const works = useProductionStore().data.worksites;
    return works
      ? [
          ...this.buildingStore.placedBuildings.filter((b) => b.id !== skip),
          ...Object.values(works)
            .filter((site) => site.building.id !== skip)
            .map((site) => localBuilding(site, WorldManager.getSpatialOrigin())),
        ]
      : skip
        ? this.buildingStore.placedBuildings.filter((b) => b.id !== skip)
        : this.buildingStore.placedBuildings;
  }

  private digZones(
    candidate: ReturnType<typeof previewBoundary>,
    state = useProductionStore().data,
    skip?: string
  ) {
    return excavationZones(
      candidate,
      state,
      engineToOre(candidate.position),
      activeOreFrame(),
      skip
    );
  }

  private movingRig(target: Vector3) {
    const moving = this.buildingStore.worldBuild?.moving;
    if (!moving) return;
    const source = this.buildingStore.moveSource();
    return source && movesExcavatorHome(source, { position: target }) ? moving.id : undefined;
  }

  private repairPlan(state = useProductionStore().data) {
    if (
      !this.currentBlueprint ||
      !this.hasValidRayHit ||
      !this.lastWithinPlayerRange ||
      !this.buildingStore.isPlacing ||
      !state.excavation ||
      this.stackPreview
    )
      return;
    const candidate = previewBoundary(
      this.currentBlueprint,
      this.targetGhostPosition,
      this.currentRotationY,
      this.foundationId
    );
    const zones = this.digZones(candidate, state);
    if (!zones.length || zones.some((zone) => zone.kind === 'opening')) return;
    const ids = zones.map((zone) => zone.id);
    const plan = planBackfill(state.excavation, ids, activeOreFrame());
    if (plan) return { plan, key: JSON.stringify(ids) };
  }

  private fillReview?: { cost: number; signature: string; key: string };

  public fillQuote() {
    const review = this.repairPlan();
    if (!review) throw Error('Deep or reserved excavation · move the preview');
    this.fillReview = { ...quoteBackfill(review.plan), key: review.key };
    return this.fillReview.cost;
  }

  public async fillGround() {
    const quote = this.fillReview;
    this.fillReview = undefined;
    if (!quote) throw Error('Check fill again');
    const production = useProductionStore();
    const paid = await production.transact((draft) => {
      const review = this.repairPlan(draft.production);
      if (
        !review ||
        review.key !== quote.key ||
        JSON.stringify(review.plan.originals) !== quote.signature
      )
        throw Error('Excavation changed · check fill again');
      debitConstructionMaterials(draft, { Regolith: quote.cost }, useMaterialStore().sources());
      const excavation = draft.production.excavation!;
      const patches = { ...excavation.patches };
      for (const patch of review.plan.patches) patches[patch.key] = patch;
      draft.production.excavation = { ...excavation, patches };
      return 'Ground filled';
    });
    if (!paid) throw Error(production.message || 'Could not fill ground');
    this.lastWorldAim = null;
    this.clearEarthworksDebounce();
    this.evaluateEarthworksNow();
  }

  public placementBoundaries() {
    if (!this.currentBlueprint || !this.hasValidRayHit) return;
    const candidate = previewBoundary(
      this.currentBlueprint,
      this.targetGhostPosition,
      this.buildingStore.powerpackTarget
        ? rotationYaw(this.buildingStore.powerpackTarget.rotation)
        : this.currentRotationY,
      this.foundationId
    );
    if (this.stackPreview) return { candidate, blockers: [], zones: [] };
    const conflicts = structureConflicts(
      candidate,
      this.placementSites(this.buildingStore.worldBuild?.moving?.id),
      useProductionStore().data,
      WorldManager.getSpatialOrigin(),
      WorldManager.chunkSize / 127
    );
    return {
      candidate,
      blockers: Array.from(conflicts, ({ boundary }) => boundary),
      zones: this.digZones(candidate, undefined, this.movingRig(this.targetGhostPosition)),
    };
  }

  private validatePosition(
    bp = this.currentBlueprint,
    target = this.targetGhostPosition,
    yaw = this.currentRotationY,
    foundationId = this.foundationId,
    completing = '',
    probeExclusion?: string
  ): boolean {
    this.routeConflict = '';
    if (!bp) {
      return false;
    }

    if (!completing && probeExclusion === undefined && target === this.targetGhostPosition && this.earthworksBlock)
      return this.blocked(this.earthworksBlock);

    if (!foundationId && structureSupport(bp).mode === 'grade') {
      const ground = window.terrainManager?.sampleHeightAtEngine(target.x, target.z);
      if (ground && Math.abs(target.y - ground.y) > MAX_GRADE_OFFSET + 0.001)
        return this.blocked('Keep build height within ' + MAX_GRADE_OFFSET + ' m of the ground.');
    }
    const candidateX = target.x;
    const candidateZ = target.z;
    if (!Number.isFinite(candidateX) || !Number.isFinite(candidateZ)) {
      return false;
    }

    const polygon =
      bp.foundationFootprint?.shape === 'polygon' ? bp.foundationFootprint : undefined;
    if (polygon) {
      const suit = this.scene.getMeshByName(
        'playerFoot_' + usePlayerStore().selfPlayerId
      )?.position;
      if (suit && foundationDistance(polygon, suit.x - candidateX, suit.z - candidateZ, yaw) < 0.3)
        return this.blocked('Pad overlaps your suit · move the edge away');
    }
    const candidate = previewBoundary(bp, target, yaw, foundationId);
    if (
      probeExclusion === undefined &&
      (this.buildingStore.placementError === EXCAVATION_SUPPORT_MESSAGE ||
        this.buildingStore.placementError === EXCAVATION_EARTHWORKS_MESSAGE)
    )
      this.buildingStore.placementError = null;
    const moving =
      !completing && probeExclusion === undefined && this.buildingStore.worldBuild?.moving;
    const zones = this.digZones(candidate, undefined, moving ? this.movingRig(target) : undefined);
    if (zones.some((zone) => zone.kind === 'opening'))
      return this.blocked('Active quarry · move Terr-C or choose another spot');
    if (zones.length) {
      if (probeExclusion === undefined)
        this.buildingStore.placementError = EXCAVATION_SUPPORT_MESSAGE;
      return this.blocked('Excavation · fill shallow ground or move clear');
    }
    if (!foundationId && structureSupport(bp).mode === 'grade') {
      const global = engineToOre(target);
      const earthworksRadius = (bp.footprintRadius ?? structureSupport(bp).radius) + 2.5;
      if (
        isExcavatedEarthworks(
          useProductionStore().data.excavation,
          global.x,
          global.y,
          global.z,
          earthworksRadius,
          activeOreFrame()
        )
      ) {
        if (probeExclusion === undefined)
          this.buildingStore.placementError = EXCAVATION_EARTHWORKS_MESSAGE;
        return this.blocked(EXCAVATION_EARTHWORKS_MESSAGE);
      }
    }
    if (moving) {
      const source = this.buildingStore.moveSource();
      if (source) {
        const old = source.globalPosition
          ? localPosition(source.globalPosition, WorldManager.getSpatialOrigin())
          : source.position;
        if (
          Math.hypot(old.x - candidateX, old.z - candidateZ) < 0.01 &&
          Math.abs(old.y - target.y) < 0.001 &&
          Math.cos(rotationYaw(source.rotation) - yaw) > 1 - 1e-8
        )
          return this.blocked('Choose a different position, height or angle');
      }
      this.routeConflict = moveIssue(
        useProductionStore().data,
        this.buildingStore.placedBuildings,
        moving,
        WorldManager.getSpatialOrigin(),
        target,
        Quaternion.FromEulerAngles(0, yaw, 0)
      );
      if (this.routeConflict) return false;
    }
    const skip = probeExclusion ?? (moving ? moving.id : completing);
    const placedBuildings = this.placementSites(skip);
    this.routeConflict = freightConflict(
      useProductionStore().data,
      bp,
      target,
      yaw,
      placedBuildings
    );
    if (this.routeConflict) return false;
    for (const { issue } of structureConflicts(
      candidate,
      placedBuildings,
      useProductionStore().data,
      WorldManager.getSpatialOrigin(),
      WorldManager.chunkSize / 127,
      !!completing
    ))
      return this.blocked(issue);

    if (
      !completing &&
      probeExclusion === undefined &&
      target === this.targetGhostPosition &&
      this.earthworksBlock
    )
      return this.blocked(this.earthworksBlock);

    const lines = allLines(useProductionStore().data);
    if (lines?.length && bp.id !== 'hauler_01') {
      const cuts =
        bp.id === 'pipe_joint_01' && !completing && probeExclusion === undefined && !moving
          ? overlappingPipes(target, placedBuildings, useProductionStore().data.lines ?? [])
          : [];
      if (cuts.length) {
        const quote = pipeJunctionQuote(
          { id: 'preview-fitting', blueprintId: bp.id, position: target },
          placedBuildings,
          useProductionStore().data.lines ?? [],
          cuts
        );
        if (quote.issue) return this.blocked(quote.issue);
      }
      const endpoints = [
        ...placedBuildings,
        ...conveyorSites(useProductionStore().data, WorldManager.getSpatialOrigin()),
      ];
      const nodes = new Map(endpoints.map((s) => [s.id, s.position]));
      const candidate: Obstacle[] = [];
      if (lines.some(explicitConveyor))
        addStructure(candidate, {
          id: 'preview',
          blueprintId: bp.id,
          position: target,
          rotation: Quaternion.FromEulerAngles(0, yaw, 0),
          floorPlan: bp.floorPlan,
        });
      const decks = candidate.length
        ? conveyorLayouts(endpoints, lines, {
            expanded: (id) => useProductionStore().data.units[id]?.expanded ?? false,
            ground: (x, z) => window.terrainManager?.sampleHeightAtEngine(x, z)?.y,
          })
        : undefined;
      for (const line of lines) {
        const a = nodes.get(line.from),
          b = nodes.get(line.to);
        if (!a || !b) continue;
        if (cuts.some((cut) => cut.id === line.id)) continue;
        if (
          !completing &&
          probeExclusion === undefined &&
          this.buildingStore.worldBuild?.junctionLine === line.id &&
          junctionBlueprint(line.kind) === bp.id
        ) {
          const tap = tapPoint(line, placedBuildings, target);
          if (tap && Math.hypot(tap.point.x - candidateX, tap.point.z - candidateZ) < 0.05)
            continue;
        }
        const deck = decks?.get(line.id);
        const path = deck?.feet && deck.path.length ? deck.path : linePath(line, a, b);
        if (
          deck?.feet && deck.path.length
            ? candidate.some(
                (box) =>
                  conveyorIntersects(deck.path, box) ||
                  deck.feet?.some((p) => conveyorIntersects([p, { ...p, y: p.ground }], box))
              )
            : boundaryTouchesRun(
                previewBoundary(bp, target, yaw, foundationId),
                path,
                runClearance[line.kind]
              )
        ) {
          this.routeConflict =
            cuts.length && line.kind === 'belt'
              ? 'Conveyor in the way · move the fitting along the pipe'
              : lineTools[line.kind].name + ' in the way · select the line to reroute';
          return false;
        }
      }
    }
    return true;
  }

  private placeByClick = (event: MouseEvent): void => {
    if (
      event.button !== 0 ||
      document.pointerLockElement !== event.currentTarget ||
      isGameplayInputBlocked() ||
      !this.isGhostVisible ||
      !this.buildingStore.canPlace ||
      this.buildingStore.isPlacementPending ||
      !this.buildingStore.isPlacing
    )
      return;
    this.confirmPlacementAttempt();
  };

  private stopPlacement(): void {
    this.heightPose.value = undefined;
    if (!this.buildingStore.worldBuild) useBuildHeightStore().reset();
    this.scene.getEngine().getRenderingCanvas()?.removeEventListener('click', this.placeByClick);
    this.placementGeneration++;
    useColonyStore().aim = null;
    console.log('[Placement Stop] Stopping placement.');
    this.clearEarthworksDebounce();

    if (this.placementObserver) {
      this.scene.onBeforeRenderObservable.remove(this.placementObserver);
      this.placementObserver = null;
    }

    // The model owns its finishes. The shared shoulder materials stay on the service.
    this.finishes.clear();
    this.ghostMeshRoot?.dispose(false, false);

    this.ghostMeshRoot = null;
    this.foundationId = undefined;
    this.currentBlueprint = null;
    this.placementRay = null;
    this.previousPlacementValid = null;
    this.currentRotationY = 0;
    this.lastHitChunkId = null;
    this.lastEarthworks = { regolithNeeded: 0, regolithYield: 0 };
    this.isEarthworksSettled = false;
    this.buildingStore.canPlan = false;
    this.lastScheduledEarthworksPoint.set(Infinity, Infinity, Infinity);
    this.lastScheduledEarthworksChunkId = null;
    this.cachedCanAffordEarthworks = true;
    this.lastRaycastTime = 0;
    this.lastCameraPos.set(Infinity, Infinity, Infinity);
    this.lastCameraDir.set(Infinity, Infinity, Infinity);
    this.hasValidRayHit = false;
    this.hasSnappedGhostPosition = false;
    this.targetGhostPosition.set(0, 0, 0);
    this.isGhostVisible = false;
    this.lastWithinPlayerRange = false;

    crosshairService.unregisterInteractionHandler(this.interactionHandler);
  }

  private heightQuotePending() {
    const height = useBuildHeightStore();
    return [height.mode, height.level, height.reference].join(':') !== this.heightStamp ||
      (height.mode === 'level' && height.quoting);
  }

  public async planSite() {
    if (this.heightQuotePending()) return;
    if (this.stackPreview || this.buildingStore.powerpackTarget) return;
    if (
      !this.currentBlueprint ||
      !this.buildingStore.worldBuild ||
      !this.hasValidRayHit ||
      this.lastWorldAim !== this.buildingStore.worldAim ||
      this.buildingStore.placingFromInventoryStackId ||
      this.buildingStore.worldBuild.junctionLine
    )
      return;
    this.clearEarthworksDebounce();
    this.evaluateEarthworksNow();
    if (!this.buildingStore.canPlan) return;
    return this.buildingStore.confirmWorksite(
      this.lastPlacementPosition.clone(),
      this.lastPlacementRotation.clone(),
      this.lastEarthworks.regolithNeeded,
      this.foundationId
    );
  }

  // Both the completion loop and the queue action price the exact saved footprint.
  // Re-price inside the payment transaction so a stale button cannot spend more.
  private siteEarthworks(site: Worksite) {
    const b = localBuilding(site, WorldManager.getSpatialOrigin());
    const { x, y, z } = b.position;
    const ground = window.terrainManager?.sampleHeightAtEngine(x, z);
    if (!ground || b.foundationId) return;
    if (b.blueprintId === 'pipe_joint_01')
      return { change: undefined, issue: '', yieldQty: 0, flatten: undefined };
    const boundary = siteBoundary(b, useProductionStore().data, WorldManager.getSpatialOrigin());
    const radius = boundary.radius;
    const terrain = TerrainModificationManager.getInstance();
    terrain.setScene(this.scene);
    const groundShape =
      b.blueprintId === 'industrial_factory_01'
        ? factoryFootprint(useProductionStore().data.units[b.id]?.expanded)
        : boundary.shape;
    const shape = groundShape ? { footprint: groundShape, yaw: boundary.yaw } : undefined;
    const preview = (height: number) =>
      terrain.previewFlattenAtPoint(
        ground.chunkId,
        x,
        z,
        height,
        radius,
        radius + 2.5,
        shape,
        undefined,
        b.blueprintId === DOME
      );
    const quote = preview(y);
    const extra = quote.regolithNeeded - site.fill;
    const change: GroundChange | undefined = extra > 0 ? { extra } : undefined;
    if (change && ground.y !== y && preview(ground.y).regolithNeeded <= site.fill)
      change.levelY = ground.y;
    return {
      change,
      issue: flatteningBlockMessage(quote.blocked),
      yieldQty: quote.regolithYield,
      flatten: (room?: RoomOwner) =>
        terrain.flattenTerrainAtPoint(ground.chunkId, x, z, y, radius, radius + 2.5, shape, room),
    };
  }

  public groundChange(site: Worksite) {
    return this.siteEarthworks(site)?.change;
  }

  public async finishSite(site: Worksite): Promise<string | GroundChange> {
    const b = localBuilding(site, WorldManager.getSpatialOrigin());
    const previous = this.buildingStore.placedBuildings.find((p) => p.id === b.id);
    if (previous) {
      await this.buildingStore.saveFinishedSite(previous, undefined, 0);
      return '';
    }
    const source = BuildRegistry.getById(b.blueprintId);
    if (!source || this.buildingStore.isPlacementPending) return 'Finishing…';
    const { x, y, z } = b.position,
      radius = workRadius(b);
    const ground = window.terrainManager?.sampleHeightAtEngine(x, z);
    if (!ground) return 'Return to site';
    const suit = this.scene.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId)?.position;
    if (
      suit &&
      (b.foundationFootprint
        ? foundationDistance(
            b.foundationFootprint,
            suit.x - x,
            suit.z - z,
            rotationYaw(b.rotation)
          ) < 0.3
        : Math.hypot(suit.x - x, suit.z - z) < radius + 0.3)
    )
      return 'Step clear of site';
    if (b.foundationId && !this.buildingStore.placedBuildings.some((p) => p.id === b.foundationId))
      return 'Support removed';
    const yaw = rotationYaw(b.rotation);
    const bp = {
      ...source,
      footprintRadius: radius,
      foundationFootprint: b.foundationFootprint,
      floorPlan: b.floorPlan,
    };
    const conflict = this.routeConflict,
      error = this.buildingStore.placementError;
    try {
      if (!this.validatePosition(bp, new Vector3(x, y, z), yaw, b.foundationId ?? '', b.id))
        return this.routeConflict || 'Clear site footprint';
    } finally {
      this.routeConflict = conflict;
      this.buildingStore.placementError = error;
    }
    if (b.foundationId) {
      await this.buildingStore.saveFinishedSite(b, undefined, 0);
      return '';
    }
    const plan = this.siteEarthworks(site);
    if (!plan) return 'Return to site';
    if (plan.issue) return plan.issue;
    if (plan.change) return plan.change;
    await this.buildingStore.saveFinishedSite(b, plan.flatten, plan.yieldQty);
    return '';
  }

  private async stackModule(id: string) {
    const buildings = this.buildingStore;
    const production = useProductionStore();
    buildings.isPlacementPending = true;
    buildings.placementError = null;
    try {
      if (!(await production.addPowerpackModule(id))) buildings.placementError = production.message;
    } finally {
      buildings.isPlacementPending = false;
    }
  }

  public confirmPlacementAttempt(): void {
    if (this.buildingStore.isPlacementPending || document.querySelector('[data-elevating]')) return;
    // A height input precedes the next render/raycast. Never confirm the old
    // pose or its price while that new draft is still being quoted.
    if (this.heightQuotePending()) return;
    if (this.buildingStore.worldBuild && this.lastWorldAim !== this.buildingStore.worldAim) return;
    if (this.buildingStore.worldBuild && this.hasValidRayHit) {
      this.refreshDroneRange();
      if (!this.lastWithinPlayerRange) return;
    }
    if (this.stackPreview || this.buildingStore.powerpackTarget) {
      const target = this.buildingStore.powerpackTarget;
      if (
        target &&
        this.stackPreview?.id === target.id &&
        this.buildingStore.canPlace &&
        this.stackPreview.count === powerpackModules(useProductionStore().data.units[target.id])
      )
        void this.stackModule(target.id);
      return;
    }
    if (this.buildingStore.worldBuild?.moving && this.hasValidRayHit) {
      const previous = this.lastEarthworks;
      this.clearEarthworksDebounce();
      this.evaluateEarthworksNow();
      if (previous !== this.lastEarthworks) {
        this.buildingStore.placementError = 'Earthworks changed · review the new price';
        return;
      }
    }
    if (!this.currentBlueprint || !this.hasValidRayHit) {
      console.log('Cannot confirm placement: Position invalid or no blueprint.');
      return;
    }
    // Pipes and excavation can change while the preview is open. Re-evaluate
    // before saving so the no-earthworks exception never applies to a stale run.
    if (this.currentBlueprint.id === 'pipe_joint_01') {
      this.clearEarthworksDebounce();
      this.evaluateEarthworksNow();
      if (!this.buildingStore.canPlace) return;
    }

    const shownEarthworks = this.lastEarthworks;
    const movedSq = Vector3.DistanceSquared(
      this.lastHitGroundPoint,
      this.lastScheduledEarthworksPoint
    );
    if (
      !this.isEarthworksSettled ||
      this.earthworksDebounceTimer !== null ||
      movedSq >= EARTHWORKS_MOVE_THRESHOLD_SQ ||
      this.lastHitChunkId !== this.lastScheduledEarthworksChunkId
    ) {
      this.clearEarthworksDebounce();
      this.evaluateEarthworksNow();
    }
    if (shownEarthworks !== this.lastEarthworks) {
      this.buildingStore.placementError = 'Earthworks changed · review the new price';
      return;
    }

    // A neighbouring dome can die or sprout another branch between a
    // preview and a click. Recheck before charging the player for a spore.
    if (this.currentBlueprint.id === DOME && !this.validatePosition()) {
      this.syncPlacementFeedback(false);
      return;
    }
    if (this.buildingStore.canPlace && this.currentBlueprint) {
      const chunkId = this.lastHitChunkId;
      const groundPoint = this.lastHitGroundPoint.clone();
      const innerRadius = this.currentBlueprint.footprintRadius ?? 2.2;
      const blendRadius = innerRadius + 2.5;
      const groundShape = placementGroundFootprint(this.currentBlueprint);
      const footprint = groundShape
        ? { footprint: groundShape, yaw: this.currentRotationY }
        : undefined;
      const cuts =
        this.currentBlueprint.id === 'pipe_joint_01' && !this.buildingStore.worldBuild?.moving
          ? overlappingPipes(
              groundPoint,
              this.buildingStore.placedBuildings,
              useProductionStore().data.lines ?? []
            ).map((line) => JSON.parse(JSON.stringify(line)))
          : [];
      const blueprint = this.currentBlueprint;
      const yaw = this.currentRotationY;
      const foundation = this.foundationId;
      const quoted = this.lastEarthworks;
      const earthworks = {
        // The room may have refreshed structures, terrain or lines during
        // admission. Price the frozen target again before taking materials.
        revalidate: () => {
          if (
            this.scene.isDisposed ||
            this.currentBlueprint !== blueprint ||
            this.currentRotationY !== yaw ||
            !this.hasValidRayHit ||
            this.foundationId !== foundation ||
            this.lastHitChunkId !== chunkId ||
            !this.lastHitGroundPoint.equals(groundPoint) ||
            (foundation && !this.buildingStore.sitesById.has(foundation))
          )
            return false;
          this.clearEarthworksDebounce();
          this.evaluateEarthworksNow();
          if (!this.buildingStore.canPlace || quoted !== this.lastEarthworks) return false;
          return (
            blueprint.id !== 'pipe_joint_01' ||
            !!this.buildingStore.worldBuild?.moving ||
            JSON.stringify(cuts) ===
              JSON.stringify(
                overlappingPipes(
                  groundPoint,
                  this.buildingStore.placedBuildings,
                  useProductionStore().data.lines ?? []
                )
              )
          );
        },
        regolithNeeded: this.lastEarthworks.regolithNeeded,
        regolithYield: this.lastEarthworks.regolithYield,
        foundationId: this.foundationId,
        ...(cuts.length ? { pipeSplice: cuts } : {}),
        flattenTerrain:
          chunkId && this.currentBlueprint.id !== 'pipe_joint_01'
            ? (room?: RoomOwner) => {
                const modManager = TerrainModificationManager.getInstance();
                modManager.setScene(this.scene);
                modManager.flattenTerrainAtPoint(
                  chunkId,
                  groundPoint.x,
                  groundPoint.z,
                  groundPoint.y,
                  innerRadius,
                  blendRadius,
                  footprint,
                  room
                );
              }
            : undefined,
      };
      const prior = new Set(this.buildingStore.placedBuildings.map((site) => site.id));
      void this.buildingStore
        .confirmPlacement(
          this.lastPlacementPosition.clone(),
          this.lastPlacementRotation.clone(),
          earthworks
        )
        .then(async (placed) => {
          if (!placed || !cuts.length) return;
          const hub = this.buildingStore.placedBuildings.find(
            (site) => !prior.has(site.id) && site.blueprintId === 'pipe_joint_01'
          );
          if (hub) await this.buildingStore.finishPipeSplice(hub.id);
        })
        .catch((error) => {
          if (!this.scene.isDisposed && this.currentBlueprint === blueprint)
            this.buildingStore.placementError =
              error instanceof Error ? error.message : 'Placement failed. Try again.';
        });
    } else {
      console.log('Cannot confirm placement: Position invalid or no blueprint.');
    }
  }

  public cancelPlacementAttempt(): void {
    this.buildingStore.cancelPlacement();
  }

  private requestPointerLock(): void {
    if (!useAppStore().isMobile) requestGamePointer();
  }

  public dispose(): void {
    console.log('🏗️ Disposing BuildingPlacementService...');
    this.stopStoreWatch();
    this.stopPlacement();
    this.ghostMaterialValid?.dispose();
    this.ghostMaterialInvalid?.dispose();
    this.currentBlueprint = null;
    this.placementRay = null;
    if (currentPlacementServiceInstance === this) {
      currentPlacementServiceInstance = null;
    }
    console.log('🏗️ BuildingPlacementService disposed.');
  }
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    console.log('[HMR] Dispose triggered for BuildingPlacementService.ts');
    if (currentPlacementServiceInstance) {
      currentPlacementServiceInstance.dispose();
    }
  });
}
