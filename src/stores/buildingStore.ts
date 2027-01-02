import { factoryFootprint } from '@/models/building/FactoryLayout';
import { activeHours, supportsActiveHours, type ActiveHours } from '@/models/machines/ActiveHours';
import {
  FLOODLIGHT,
  floodlightSettings,
  type FloodlightSettings,
} from '@/models/building/FloodlightSpec';
import { afterCommit, withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import { rememberConstruction, replayConstruction } from './constructionHistoryActions';
import {
  copy,
  describeEdit,
  planIssue,
  type Debits,
  type ConstructionEdit,
  type ConstructionResult,
} from '@/models/machines/ConstructionHistory';
import { fabQuote, type FabCounts, type FabPricing } from '@/models/building/ResidentFabs';
import { moveBlueprint, moveCost, moveIssue, type MoveTarget } from '@/models/machines/Relocation';
import {
  type Worksite,
  dockInUse,
  progressOf,
  workRadius,
  allLines,
  localBuilding,
} from '@/models/machines/Worksite';
import {
  debitConstructionMaterials,
  payManualMaterials,
  normalizedMaterialCost,
} from '@/models/machines/MaterialAccess';
import { obstacles } from '@/services/DistrictObstacles';
import { overlaps, volume } from '@/services/DistrictRoutes';
import { localPosition } from '@/models/machines/Spatial';
import { ROVER_DRIVE } from '@/models/machines/GroundNavigation';
import {
  nextStructureUpgrade,
  structureUpgradeLevel,
  structureUpgrade,
} from '@/models/building/StructureUpgrades';
import { foundationContains } from '@/models/building/FoundationFootprint';
import { domeIssue, domeItems } from '@/models/building/DomeFurniture';
import type { Item as DomeItem } from '@/models/building/InteriorLayout';
import { recipeSlots } from '@/models/machines/RecipeOrders';
import { releaseCoolant } from '@/models/scene/Climate';
import { FabricationCatalog } from '@/models/building/FabricationCatalog';
import {
  type FloorPlan,
  copyPlan,
  planRadius,
  plotCost,
  portCell,
  sideFor,
} from '@/models/building/FloorPlan';
import { nextDaughter } from '@/models/biology/Budding';
import { DOME, validLineage, type Lineage } from '@/models/biology/Biosphere';
import type { PolygonPad } from '@/models/building/PadPolygon';
import { intersectsRun, linePath, type LineDraft, type SiteLine } from '@/models/building/SitePlan';
import { localRoads } from '@/services/RoadWorks';
import { roadBarriers } from '@/services/RoadSurvey';
import type { Point2 } from '@/models/machines/Spatial';
import { defaultLayout, validLayout } from '@/services/CrewRoute';
import {
  normalizeFoundation,
  rotationYaw,
  foundationCost,
  foundationRadius,
  type FoundationFootprint,
} from '@/models/building/FoundationFootprint';
import { useColonyStore } from './colonyStore';
import {
  matchesResource,
  hasRequiredResources,
  planResourceConsumption,
} from '@/models/inventory/ResourceCost';
import { useMaterialStore } from './materialStore';
import { useMachineStore } from './machineStore';
import { useProductionStore } from './productionStore';
import { useRecoveryStore } from './recoveryStore';
import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
import { packedClaimId } from '@/models/machines/Recovery';
import { defineStore } from 'pinia';
import { BuildCategory, BuildResourceCost, IBuildObject } from '@/models/building/BuildObject';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  CraftingRegistry,
  ICraftingRecipe,
  createCraftedItem,
} from '@/models/building/CraftingRecipe';
import {
  useInventoryStore,
  withInventoryCommand,
  type InventoryItemWithPosition,
  planInventoryAddition,
} from './inventoryStore';
import { usePlayerStore } from './playerStore';
import { IInventoryItem } from '@/models/inventory/InventoryItem';
import WorldDropService from '@/services/WorldDropService';
import { gameSaves, buildingSchema } from '@/services/GameSaves';
import type { SaveObjectStore } from '@/services/saves';
import { Vector3, Quaternion } from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';

const STORE_NAME = 'placed-structures';
function getBuildingDb(room?: RoomOwner) {
  return gameSaves().database(buildingSchema, room);
}
function editStructures<T>(edit: (store: SaveObjectStore) => Promise<T>, room?: RoomOwner) {
  return getBuildingDb(room).transaction((tx) => edit(tx.objectStore(STORE_NAME)));
}

export interface PlacedBuildingData {
  floodlight?: FloodlightSettings;
  activeHours?: ActiveHours;
  parentDomeId?: string;
  /** One bit per fully funded daughter. Dismantling never regrows a spent bud. */
  expandedBuds?: number;
  floorPlan?: FloorPlan;
  domeFurniture?: DomeItem[];
  fabInventory?: FabCounts;
  fabPricing?: FabPricing;
  fabReceipt?: string;
  moveReceipt?: string;
  upgradeLevel?: number;
  upgradeReceipt?: string;
  id: string;
  blueprintId: string;
  /** Version 2 stores the supporting surface, independent of the rendered model. */
  anchorVersion?: 2;
  /** Newly built factories start empty. Unmarked saves retain their original production line. */
  factoryLayout?: 1;
  position: { x: number; y: number; z: number };
  /** Planet anchor for atlas navigation; older saves have engine coordinates only. */
  lineage?: Lineage;
  surfaceFrameVersion?: 2;
  legacyCapAnchor?: {
    referenceOrigin?: { x: number; z: number };
    position: { x: number; y: number; z: number };
    globalPosition: { x: number; y: number; z: number };
  };

  globalPosition?: { x: number; y: number; z: number };
  rotation: { x: number; y: number; z: number; w: number };
  placedByPlayerId: string;
  irrigatedLitres?: number;
  foundationId?: string;
  paidMaterials?: Record<string, number>;
  /** Durable receipt until the paid fitting has connected its original pipes. */
  pendingPipeSplice?: SiteLine[];
  lastRemodelPayment?: string;
  /** One paid Terr-C successor per exhausted quarry, even before freight handoff completes. */
  replacesQuarryId?: string;
  foundationFootprint?: FoundationFootprint;
}

function getAvailableResourceCount(inventoryItems: IInventoryItem[], resourceName: string): number {
  return inventoryItems
    .filter((item) => matchesResource(item, resourceName))
    .reduce((sum, item) => sum + item.quantity, 0);
}

function resolvePlayerId(): string {
  const playerStore = usePlayerStore();
  return playerStore.selfPlayerId || 'local_player';
}

export interface EarthworksPreviewState {
  regolithNeeded: number;
  regolithYield: number;
}

/** Compact starter kits fit the shoulder camera and can be carried out by hand. */
export function canPlaceOnFoot(id: string): boolean {
  return id === 'replicator_01' || id === 'power_pylon_01' || id === 'mycelium_bed_01';
}

function releasePlayerControls() {
  if (typeof document !== 'undefined') {
    if (document.pointerLockElement) document.exitPointerLock?.();
    // A select from the outgoing console must not consume the first pan key.
    document.getElementById('canvas')?.focus({ preventScroll: true });
  }
  useInventoryStore().isInventoryOpen = false;
  const machine = useMachineStore();
  if (machine.isOpen) machine.closeMachine();
  // The drone owns keyup as well as keydown, including keys held during launch.
  const player = usePlayerStore();
  const id = player.selfPlayer?.id;
  if (id) {
    player.setForward(id, {
      front: false,
      back: false,
      left: false,
      right: false,
      sprint: false,
      walk: false,
      isMoving: false,
    });
    player.setJump(id, false);
  }
}

export interface BuildingState {
  undoStack: ConstructionEdit[];
  redoStack: ConstructionEdit[];
  worldBuild: {
    marketplace?: boolean;
    moving?: MoveTarget;
    catalogChoice?: string;
    focusId: string;
    blueprintId?: string;
    draft?: LineDraft;
    editId?: string;
    floorBelt?: string;
    junctionLine?: string;
    drawPad?: boolean;
    quarryId?: string;
    quarryReturn?: boolean;
    outline?: PolygonPad;
    floorPlan?: FloorPlan;
    fabPricing?: FabPricing;
  } | null;
  worldAim: Point2 | null;
  isBuildModeActive: boolean;
  availableBlueprints: IBuildObject[];
  availableRecipes: ICraftingRecipe[];
  placedBuildings: PlacedBuildingData[];
  selectedBlueprintId: string | null;
  placingFromInventoryStackId: string | null;
  isPlacing: boolean;
  canPlan: boolean;
  canPlace: boolean;
  isPlacementPending: boolean;
  placementBlock: string;
  placementError: string | null;
  pendingPlacementRefund: InventoryItemWithPosition[] | null;
  earthworksPreview: EarthworksPreviewState;
  activeTab: 'build' | 'craft' | 'plan';
  activeCategory: BuildCategory | 'all';
  searchQuery: string;
  showAffordableOnly: boolean;
  craftBatches: number;
  habitatDraft: string;
  foundationDraft: FoundationFootprint | null;
}

// Set before admission and release only after the room receipt and hydration.
// Child actions still use their explicit parent instead of opening another root.
async function holdPlacement<T>(
  store: { isPlacementPending: boolean },
  work: (room?: RoomOwner) => Promise<T>,
  parent?: RoomOwner
) {
  store.isPlacementPending = true;
  try {
    return await withSharedMutation(work, parent);
  } finally {
    store.isPlacementPending = false;
  }
}

async function saveSiteControls(
  buildings: {
    sitesById: ReadonlyMap<string, PlacedBuildingData>;
    isPlacementPending: boolean;
    placementError: string | null;
  },
  id: string,
  patch: { floodlight: FloodlightSettings } | { activeHours?: ActiveHours },
  parent?: RoomOwner
): Promise<boolean> {
  if (buildings.isPlacementPending) return false;
  const prior = buildings.sitesById.get(id);
  if (!prior) return false;
  const baseline = (site: PlacedBuildingData) =>
    JSON.stringify(
      'floodlight' in patch ? floodlightSettings(site.floodlight) : activeHours(site.activeHours)
    );
  const original = baseline(prior);
  return holdPlacement(
    buildings,
    async (room) => {
      try {
        await editStructures(async (store) => {
          const saved: PlacedBuildingData | undefined = await store.get(id);
          if (!saved || saved.blueprintId !== prior.blueprintId || baseline(saved) !== original)
            throw Error('Settings changed. Reopen the controls and try again.');
          await store.put({ ...saved, ...patch });
        }, room);
        afterCommit(room, () => {
          const current = buildings.sitesById.get(id);
          if (current?.blueprintId === prior.blueprintId) Object.assign(current, patch);
        });
        buildings.placementError = null;
        return true;
      } catch (error) {
        buildings.placementError =
          error instanceof Error ? error.message : 'Could not save settings.';
        return false;
      }
    },
    parent
  );
}

function finishPlacement(state: BuildingState) {
  state.placementBlock = '';
  if (state.worldBuild) delete state.worldBuild.moving;
  state.canPlan = false;
  if (!state.isPlacing) return;

  state.isPlacing = false;
  state.selectedBlueprintId = null;
  state.placingFromInventoryStackId = null;
  state.canPlace = false;
  state.earthworksPreview = { regolithNeeded: 0, regolithYield: 0 };
}

function ownLines(lines: SiteLine[]) {
  return lines.map((line) => ({
    ...line,
    bends: line.bends.map((point) => ({ ...point })),
    ...(line.split && { split: { ...line.split } }),
  }));
}

// A structure is bounded by the building editor. Detach its mutable
// fields before it leaves a live scene or placement preview.
function ownSite(site: PlacedBuildingData): PlacedBuildingData {
  const legacy = site.legacyCapAnchor;
  return {
    ...site,
    position: { ...site.position },
    rotation: { ...site.rotation },
    ...(site.globalPosition && { globalPosition: { ...site.globalPosition } }),
    ...(legacy && {
      legacyCapAnchor: {
        position: { ...legacy.position },
        globalPosition: { ...legacy.globalPosition },
        ...(legacy.referenceOrigin && { referenceOrigin: { ...legacy.referenceOrigin } }),
      },
    }),
    ...(site.pendingPipeSplice && { pendingPipeSplice: ownLines(site.pendingPipeSplice) }),
    ...(site.lineage && { lineage: { ...site.lineage } }),
    ...(site.activeHours && { activeHours: activeHours(site.activeHours) }),
    ...(site.floodlight && { floodlight: floodlightSettings(site.floodlight) }),
    ...(site.floorPlan && { floorPlan: copyPlan(site.floorPlan) }),
    ...(site.domeFurniture && { domeFurniture: domeItems(site) }),
    ...(site.paidMaterials && { paidMaterials: { ...site.paidMaterials } }),
    ...(site.fabInventory && { fabInventory: { ...site.fabInventory } }),
    ...(site.foundationFootprint && {
      foundationFootprint: normalizeFoundation(site.foundationFootprint),
    }),
  };
}

// Refits need a unique completion marker. Checking the existing building ID
// would claim success on rollback and lose paid materials after a crash.
export async function hasSavedConstruction(key: string, room?: RoomOwner) {
  const db = getBuildingDb(room);
  const removal = /^undo-build:[^:]+:(.+)$/.exec(key);
  if (removal) return !(await db.get(STORE_NAME, removal[1]));
  const move = /^(?:undo-)?move:[^:]+:(.+)$/.exec(key);
  if (move) return (await db.get(STORE_NAME, move[1]))?.moveReceipt === key;
  const upgrade = /^upgrade:[^:]+:(.+)$/.exec(key);
  if (upgrade) return (await db.get(STORE_NAME, upgrade[1]))?.upgradeReceipt === key;
  const edit = /^(fab|remodel):[^:]+:(.+)$/.exec(key);
  if (!edit) return !!(await db.get(STORE_NAME, key));
  const saved = await db.get(STORE_NAME, edit[2]);
  return edit[1] === 'fab' ? saved?.fabReceipt === key : saved?.lastRemodelPayment === key;
}

type Fabrics = { floorPlan: FloorPlan } | { domeFurniture: DomeItem[] };
async function saveFabs(site: PlacedBuildingData, patch: Fabrics, room?: RoomOwner) {
  const { cost, inventory } = fabQuote(site, patch);
  const db = getBuildingDb(room);
  const baseline = (b: PlacedBuildingData) =>
    JSON.stringify([
      b.blueprintId,
      b.fabReceipt,
      b.fabInventory,
      b.fabPricing,
      b.paidMaterials,
      b.lastRemodelPayment,
      'floorPlan' in patch ? copyPlan(b.floorPlan) : domeItems(b),
    ]);
  const original = baseline(site);
  const stale =
    'floorPlan' in patch
      ? 'The saved plan has changed. Reload before editing.'
      : 'The saved room has changed. Reload before editing.';
  const paid = Object.keys(cost).length > 0;
  const id = paid
    ? 'fab:' + Date.now() + '-' + Math.random().toString(16).slice(2) + ':' + site.id
    : site.fabReceipt;
  const paidMaterials = { ...site.paidMaterials };
  for (const [name, count] of Object.entries(cost))
    paidMaterials[name] = (paidMaterials[name] ?? 0) + count;
  const update = {
    ...patch,
    fabInventory: inventory,
    ...(paid ? { paidMaterials } : {}),
    ...(id ? { fabReceipt: id } : {}),
  };
  let conflict = false;
  const persist = () =>
    editStructures(async (store) => {
      const previous = await store.get(site.id);
      if (!previous || baseline(previous) !== original) {
        conflict = true;
        throw Error(stale);
      }
      await store.put({ ...previous, ...update });
    }, room);
  if (paid && id) {
    const materials = useMaterialStore();
    const previous = await db.get(STORE_NAME, site.id);
    if (!previous || baseline(previous) !== original) throw Error(stale);
    const playerId =
      usePlayerStore().selfPlayerId || useInventoryStore().currentPlayerId || resolvePlayerId();
    if (
      !(await materials.withConstructionPayment(
        { id, cost, playerId },
        persist,
        (key) => hasSavedConstruction(key, room),
        room
      ))
    ) {
      throw Error(conflict ? stale : materials.message || 'Could not save furniture payment.');
    }
  } else await persist();
  afterCommit(room, () => {
    Object.assign(site, update);
  });
}

async function savePlacedBuildingToDB(
  buildingData: PlacedBuildingData,
  room?: RoomOwner
): Promise<void> {
  const db = getBuildingDb(room);
  await db.put(STORE_NAME, ownSite(buildingData));
}
const pipeSpliceJobs = new Map<string, Promise<boolean>>();

/** A drive changes one existing anchor. Never recreate a packed rig or undo
 * another driver's deployment while waiting for the world save. */
export async function saveMovedExcavator(
  original: PlacedBuildingData,
  target: Required<Pick<PlacedBuildingData, 'position' | 'globalPosition' | 'rotation'>>,
  validate: (sites: readonly PlacedBuildingData[]) => string | null,
  parent?: RoomOwner
) {
  return withSharedMutation(async (room) => {
    target = {
      position: { ...target.position },
      globalPosition: { ...target.globalPosition },
      rotation: { ...target.rotation },
    };
    return editStructures(async (store) => {
      const sites: PlacedBuildingData[] = await store.getAll();
      const saved = sites.find((site) => site.id === original.id);
      const anchor = (site: PlacedBuildingData) => {
        const p = site.globalPosition ?? site.position,
          q = site.rotation;
        return [!!site.globalPosition, p.x, p.y, p.z, q.x, q.y, q.z, q.w, site.foundationId];
      };
      if (
        !saved ||
        saved.blueprintId !== 'excavator_01' ||
        JSON.stringify(anchor(saved)) !== JSON.stringify(anchor(original))
      )
        throw new Error('Terr-C moved or was removed in another session. Reload the site.');
      const blocked = validate(sites);
      if (blocked) throw new Error(blocked);
      // A paid handoff belongs to the old stop. Once freight has cleared and
      // the source drives to a different stop, its next plan must start fresh.
      const old = saved.globalPosition ?? saved.position;
      const next = saved.globalPosition ? target.globalPosition : target.position;
      const successor = sites.find((s) => s.replacesQuarryId === original.id);
      const detach = successor && Math.hypot(old.x - next.x, old.z - next.z) > 0.01;
      if (detach) {
        delete successor.replacesQuarryId;
        await store.put(successor);
      }
      await store.put({ ...saved, ...target, anchorVersion: 2 });
      return detach ? successor.id : undefined;
    }, room);
  }, parent);
}

/** Recheck the saved fleet in the same transaction as the insert. Another tab may
 * already have replaced or dismantled the source since the last local survey. */
export async function saveQuarryReplacement(
  site: PlacedBuildingData,
  validate: (saved: readonly PlacedBuildingData[]) => string | null,
  room?: RoomOwner
): Promise<void> {
  site = ownSite(site);
  return editStructures(async (store) => {
    const saved: PlacedBuildingData[] = await store.getAll();
    if (saved.some((s) => s.replacesQuarryId === site.replacesQuarryId))
      throw new Error('Replacement excavator already saved.');
    const blocked = validate(saved);
    if (blocked) throw new Error(blocked);
    await store.add(site);
  }, room);
}

export async function savedQuarryReplacement(
  previousId: string,
  room?: RoomOwner
): Promise<PlacedBuildingData | undefined> {
  const db = getBuildingDb(room);
  const saved: PlacedBuildingData[] = await db.getAll(STORE_NAME);
  return saved.find((s) => s.replacesQuarryId === previousId && s.blueprintId === 'excavator_01');
}

async function loadPlacedBuildingsFromDB(): Promise<PlacedBuildingData[]> {
  const sites = await getBuildingDb().getAll<PlacedBuildingData>(STORE_NAME, 'buildings');
  for (const site of sites) {
    if (site.floodlight) site.floodlight = floodlightSettings(site.floodlight);
    if (site.activeHours) site.activeHours = activeHours(site.activeHours);
  }
  return sites;
}

async function removePlacedBuildingFromDB(
  site: PlacedBuildingData,
  room?: RoomOwner
): Promise<string | undefined> {
  site = ownSite(site);
  return editStructures(async (store) => {
    // Another tab can move a rig, remodel a tower, or add a supported module
    // between opening the inspector and confirming removal.
    const saved: PlacedBuildingData[] = await store.getAll();
    if (saved.some((s) => s.foundationId === site.id))
      return 'A module still relies on this foundation. Reload and remove it first.';
    const previous = saved.find((s) => s.id === site.id);
    const signature = (s: PlacedBuildingData) => {
      const p = s.globalPosition ?? s.position;
      return JSON.stringify([
        s.blueprintId,
        p.x,
        p.y,
        p.z,
        s.foundationId,
        Object.entries(s.paidMaterials ?? {}).sort(),
        s.fabPricing,
        s.fabReceipt,
        s.fabInventory,
        s.floorPlan,
        s.domeFurniture,
        s.lastRemodelPayment,
      ]);
    };
    if (previous && signature(previous) !== signature(site))
      return 'Structure changed in another session. Cancel recovery and reload before retrying.';
    await store.delete(site.id);
  }, room);
}

export const useBuildingStore = defineStore('building', {
  state: (): BuildingState => ({
    undoStack: [],
    redoStack: [],
    worldBuild: null,
    worldAim: null,
    isBuildModeActive: false,
    availableBlueprints: BuildRegistry.getAllBlueprints(),
    availableRecipes: CraftingRegistry.getAllRecipes().filter(
      (r) => !r.poweredOnly && !r.requiresFactory
    ),
    placedBuildings: [],
    selectedBlueprintId: null,
    placingFromInventoryStackId: null,
    isPlacing: false,
    canPlan: false,
    canPlace: false,
    isPlacementPending: false,
    placementBlock: '',
    placementError: null,
    pendingPlacementRefund: null,
    earthworksPreview: { regolithNeeded: 0, regolithYield: 0 },
    activeTab: 'build',
    activeCategory: 'all',
    searchQuery: '',
    showAffordableOnly: false,
    craftBatches: 1,
    habitatDraft: defaultLayout,
    foundationDraft: null,
  }),

  getters: {
    sitesById: (state) => new Map(state.placedBuildings.map((site) => [site.id, site])),
    powerpackTarget(state): PlacedBuildingData | undefined {
      const aim = state.worldAim;
      if (
        !aim ||
        !state.worldBuild ||
        state.worldBuild.moving ||
        state.placingFromInventoryStackId ||
        !state.isPlacing ||
        state.selectedBlueprintId !== POWERPACK.host
      )
        return;
      const radius = BuildRegistry.getById(POWERPACK.host)?.footprintRadius ?? 0;
      return state.placedBuildings.find(
        (site) =>
          site.blueprintId === POWERPACK.host &&
          Math.hypot(site.position.x - aim.x, site.position.z - aim.z) <= radius
      );
    },
    undoLabel(state): string {
      const entry = state.undoStack[state.undoStack.length - 1];
      return entry
        ? describeEdit(
            entry,
            false,
            BuildRegistry.getById(entry.after.blueprintId)?.name ?? 'Structure'
          )
        : '';
    },
    redoLabel(state): string {
      const entry = state.redoStack[state.redoStack.length - 1];
      return entry
        ? describeEdit(
            entry,
            true,
            BuildRegistry.getById(entry.after.blueprintId)?.name ?? 'Structure'
          )
        : '';
    },
  },
  actions: {
    undoConstruction(): Promise<ConstructionResult | null> {
      return this.applyHistory(false);
    },
    redoConstruction(): Promise<ConstructionResult | null> {
      return this.applyHistory(true);
    },
    async refreshMovedBuilding(site: PlacedBuildingData) {
      const scene = globalThis.scene;
      if (!scene) return;
      try {
        const { default: spawn } = await import('@/services/BuildingSpawnService');
        await spawn.spawnSingleBuilding(scene, this, site);
      } catch {
        this.placementError = 'Move saved. Reload to refresh the model.';
      }
    },
    async applyHistory(redo: boolean, parent?: RoomOwner): Promise<ConstructionResult | null> {
      if (this.isPlacementPending) return null;
      return holdPlacement(
        this,
        async (room) => {
          if (this.isPlacing) return null;
          this.placementError = null;
          try {
            const result = await replayConstruction(
              this,
              redo,
              resolvePlayerId(),
              getBuildingDb(room),
              STORE_NAME,
              (key) => hasSavedConstruction(key, room),
              room
            );
            const site = this.placedBuildings.find((s) => s.id === result.id);
            if (!room && site && !result.planned && !result.removed)
              await this.refreshMovedBuilding(site);
            return result;
          } catch (error) {
            this.placementError =
              error instanceof Error ? error.message : 'Could not save construction.';
            return null;
          }
        },
        parent
      );
    },
    enterWorldBuild(focusId = '', draft?: LineDraft, editId?: string) {
      if (this.isPlacing || this.isPlacementPending || this.worldBuild) return;
      releasePlayerControls();
      this.isBuildModeActive = false;
      this.worldBuild = { focusId, draft, editId };
      this.worldAim = null;
    },
    openConstruction(blueprintId?: string) {
      if (this.isPlacementPending || this.worldBuild) return;
      if (!blueprintId && !this.isPlacing) {
        releasePlayerControls();
        this.isBuildModeActive = false;
        this.worldBuild = { focusId: '', marketplace: true };
        this.worldAim = null;
        return;
      }
      // Transfer an existing ghost intact, including its yaw and exact inventory stack.
      const id = this.isPlacing ? this.selectedBlueprintId : blueprintId;
      if (!id || !this.availableBlueprints.some((bp) => bp.id === id)) return;
      const aim = this.isPlacing && useColonyStore().aim;
      releasePlayerControls();
      this.isBuildModeActive = false;
      this.worldBuild = { focusId: '', blueprintId: id };
      this.worldAim = aim ? { ...aim } : null;
      this.canPlace = false;
    },
    moveSource() {
      const move = this.worldBuild?.moving;
      if (!move) return;
      return move.planned
        ? useProductionStore().data.worksites?.[move.id]?.building
        : this.placedBuildings.find((s) => s.id === move.id);
    },
    placeOnFoot(id: string): boolean {
      if (this.worldBuild?.moving) return false;
      if (this.isPlacementPending || !canPlaceOnFoot(id)) return false;
      if (this.isPlacing && this.selectedBlueprintId !== id) return false;
      const bp = this.availableBlueprints.find((candidate) => candidate.id === id);
      if (
        !bp ||
        (!this.placingFromInventoryStackId && !useMaterialStore().canFund(bp.resourceCost))
      )
        return false;
      this.worldBuild = null;
      this.worldAim = null;
      this.canPlace = false;
      if (!this.isPlacing) this.selectBlueprintToBuild(id);
      return this.isPlacing;
    },
    drawPadInWorld() {
      this.enterWorldBuild();
      if (this.worldBuild) this.worldBuild.drawPad = true;
    },
    exitWorldBuild() {
      if (this.isPlacementPending) return;
      this.cancelPlacement();
      this.worldBuild = null;
      this.worldAim = null;
    },
    configureFoundation(value: FoundationFootprint) {
      if (this.isPlacing || this.isPlacementPending) return;
      this.foundationDraft = normalizeFoundation(value);
    },
    configuredBlueprint(blueprint: IBuildObject): IBuildObject {
      const source = this.moveSource();
      if (source?.factoryLayout === 1 && blueprint.id === source.blueprintId) {
        const expanded = useProductionStore().data.units[source.id]?.expanded ?? false;
        const shape = factoryFootprint(expanded);
        return {
          ...blueprint,
          previewFactoryExpansion: expanded,
          foundationFootprint: shape,
          footprintRadius: Math.hypot(shape.width, shape.depth) / 2,
        };
      }
      if (source && blueprint.id === source.blueprintId)
        return {
          ...blueprint,
          ...(source.blueprintId === POWERPACK.host
            ? {
                previewPowerpackModules: powerpackModules(
                  useProductionStore().data.units[source.id]
                ),
              }
            : {}),
          floorPlan: source.floorPlan,
          foundationFootprint: source.foundationFootprint,
          footprintRadius: workRadius(source),
          ...(structureUpgrade(source)
            ? {
                previewScale: {
                  width: structureUpgrade(source)!.width,
                  height: structureUpgrade(source)!.height,
                },
              }
            : {}),
        };
      const stack = useInventoryStore().items.find(
        (item) => item.stackId === this.placingFromInventoryStackId
      );
      const claimId = packedClaimId(stack?.id);
      const claim = claimId ? useProductionStore().data.recovery?.[claimId] : undefined;
      if (blueprint.id === POWERPACK.host && claim?.blueprintId === POWERPACK.host)
        return { ...blueprint, previewPowerpackModules: powerpackModules(claim.kit) };
      if (
        blueprint.id === 'industrial_factory_01' &&
        claim?.blueprintId === blueprint.id &&
        claim.kit?.expanded
      ) {
        const shape = factoryFootprint(claim.kit.expanded);
        return {
          ...blueprint,
          previewFactoryExpansion: claim.kit.expanded,
          foundationFootprint: shape,
          footprintRadius: Math.hypot(shape.width, shape.depth) / 2,
        };
      }
      const stage =
        claim?.blueprintId === blueprint.id && claim.kit?.upgradeLevel !== undefined
          ? structureUpgrade({ blueprintId: blueprint.id, upgradeLevel: claim.kit.upgradeLevel })
          : undefined;
      if (stage)
        return {
          ...blueprint,
          footprintRadius: (blueprint.footprintRadius ?? 2.2) * stage.width,
          previewScale: { width: stage.width, height: stage.height },
        };
      if (blueprint.id === 'residential_tower_01') {
        const floorPlan = copyPlan(this.worldBuild?.floorPlan);
        if (floorPlan)
          return {
            ...blueprint,
            floorPlan,
            footprintRadius: planRadius(floorPlan),
            resourceCost: plotCost(blueprint.resourceCost, floorPlan, this.worldBuild?.fabPricing),
          };
      }
      if (blueprint.id !== 'terrain_pad_01') return blueprint;
      const shape = normalizeFoundation(
        this.worldBuild?.outline ?? this.foundationDraft ?? undefined
      );
      return {
        ...blueprint,
        description: `Levels a ${shape.width} × ${shape.depth} m ${shape.shape === 'polygon' ? 'custom concrete' : shape.shape === 'rectangle' ? 'rectangular' : 'round / oval'} deck. Snap modules onto its supported surface.`,
        foundationFootprint: shape,
        footprintRadius: foundationRadius(shape),
        resourceCost: foundationCost(blueprint.resourceCost, shape),
      };
    },
    async setFurniturePricing(id: string, mode: FabPricing, parent?: RoomOwner): Promise<boolean> {
      if (this.isPlacementPending) return false;
      const previous = this.sitesById.get(id)?.fabPricing;
      return holdPlacement(
        this,
        async (room) => {
          const site = this.placedBuildings.find((b) => b.id === id);
          if (!site || !['basic', 'components'].includes(mode)) return false;
          if (site.fabPricing !== previous) {
            this.placementError = 'Furniture pricing changed. Review the current choice.';
            return false;
          }
          try {
            const player =
              usePlayerStore().selfPlayerId ||
              useInventoryStore().currentPlayerId ||
              resolvePlayerId();
            await useMaterialStore().constructionLock(
              player,
              async () => {
                if (useProductionStore().data.recovery?.['building:' + id]?.phase === 'reserved')
                  throw Error('Complete or cancel dismantling first.');
                await editStructures(async (store) => {
                  const saved: PlacedBuildingData | undefined = await store.get(id);
                  if (!saved || saved.fabPricing !== site.fabPricing) {
                    throw Error('Furniture pricing changed. Reload before editing.');
                  }
                  await store.put({ ...saved, fabPricing: mode });
                }, room);
                afterCommit(room, () => {
                  site.fabPricing = mode;
                });
              },
              room
            );
            this.placementError = null;
            return true;
          } catch (error) {
            this.placementError =
              error instanceof Error ? error.message : 'Could not save furniture pricing.';
            return false;
          }
        },
        parent
      );
    },
    async upgradeStructure(id: string, parent?: RoomOwner): Promise<boolean> {
      return withSharedMutation(async (room) => {
        const site = this.placedBuildings.find((b) => b.id === id);
        if (!site || this.isPlacementPending) return false;
        const production = useProductionStore();
        if (!production.ready && !(await production.load(undefined, room))) {
          this.placementError = production.message || 'Could not load construction state.';
          return false;
        }
        if (production.data.recovery?.['building:' + id]?.phase === 'reserved') {
          this.placementError = 'Complete or cancel dismantling first.';
          return false;
        }
        const next = nextStructureUpgrade(site);
        if (!next) {
          this.placementError = 'This structure is already at its highest upgrade.';
          return false;
        }
        const blueprint = BuildRegistry.getById(site.blueprintId);
        if (!blueprint) return false;
        const radius = (blueprint.footprintRadius ?? 2.2) * next.width;
        const issue = () => {
          const foot = globalThis.scene?.getMeshByName(
            'playerFoot_' + usePlayerStore().selfPlayerId
          )?.position;
          const expanded = obstacles([{ ...site, upgradeLevel: structureUpgradeLevel(site) + 1 }]);
          const roof = Math.max(site.position.y, ...expanded.map((shape) => shape.top));
          if (
            foot &&
            Math.hypot(foot.x - site.position.x, foot.z - site.position.z) < radius + 0.35 &&
            foot.y >= site.position.y - 1 &&
            foot.y < roof
          )
            return 'Move clear of the structure before upgrading.';
          if (site.foundationId) {
            const pad = this.placedBuildings.find((s) => s.id === site.foundationId);
            if (
              !pad ||
              !foundationContains(
                pad.foundationFootprint,
                site.position.x - pad.position.x,
                site.position.z - pad.position.z,
                rotationYaw(pad.rotation),
                -(radius + 0.75)
              )
            )
              return 'The foundation is too small for this upgrade.';
          }
          const production = useProductionStore().data;
          const origin = WorldManager.getSpatialOrigin();
          const worksites = Object.values(production.worksites ?? {}).map((w) =>
            localBuilding(w, origin)
          );
          for (const other of [...this.placedBuildings, ...worksites]) {
            if (other.id === id || other.id === site.foundationId) continue;
            const motion =
              other.blueprintId === 'hauler_01' ? production.units[other.id]?.motion : undefined;
            const position = motion ? localPosition(motion.position, origin) : other.position;
            const otherRadius = motion
              ? ROVER_DRIVE.radius
              : other.foundationFootprint
                ? foundationRadius(other.foundationFootprint)
                : (BuildRegistry.getById(other.blueprintId)?.footprintRadius ?? 2.2) *
                  (structureUpgrade(other)?.width ?? 1);
            if (
              Math.hypot(site.position.x - position.x, site.position.z - position.z) <
              radius + otherRadius + 0.3
            )
              return 'Clear nearby structures before expanding this building.';
          }
          const nodes = new Map(this.placedBuildings.map((s) => [s.id, s.position]));
          for (const line of allLines(production)) {
            if (line.from === id || line.to === id) continue;
            const a = nodes.get(line.from),
              b = nodes.get(line.to);
            if (a && b && intersectsRun(linePath(line, a, b), line.kind, site.position, radius))
              return 'Reroute the nearby line before expanding this building.';
          }
          if (
            expanded.some((shape) =>
              roadBarriers(localRoads(production.roads)).some((road) =>
                overlaps(volume(shape), volume(road))
              )
            )
          )
            return 'Move the nearby road before expanding this building.';
          return '';
        };
        const problem = issue();
        if (problem) {
          this.placementError = problem;
          return false;
        }
        this.isPlacementPending = true;
        try {
          const db = getBuildingDb(room);
          const original = structureUpgradeLevel(site);
          const receipt =
            'upgrade:' + Date.now() + '-' + Math.random().toString(16).slice(2) + ':' + id;
          const playerId =
            usePlayerStore().selfPlayerId ||
            useInventoryStore().currentPlayerId ||
            resolvePlayerId();
          const materials = useMaterialStore();
          const paid = await materials.withConstructionPayment(
            { id: receipt, playerId, cost: { ...next.cost } },
            async (state) => {
              await editStructures(async (store) => {
                const previous = await store.get(id);
                const recovering = state.recovery?.['building:' + id]?.phase === 'reserved';
                const blocked = recovering ? 'Complete or cancel dismantling first.' : issue();
                if (!previous || structureUpgradeLevel(previous) !== original || blocked) {
                  throw Error(blocked || 'The saved structure changed. Reload and retry.');
                }
                const paidMaterials = { ...previous.paidMaterials };
                for (const [name, quantity] of Object.entries(next.cost))
                  paidMaterials[name] = (paidMaterials[name] ?? 0) + quantity;
                await store.put({
                  ...previous,
                  upgradeLevel: original + 1,
                  upgradeReceipt: receipt,
                  paidMaterials,
                });
              }, room);
            },
            (key) => hasSavedConstruction(key, room),
            room
          );
          if (!paid) throw Error(materials.message || 'Could not pay for the upgrade.');
          const saved = await db.get(STORE_NAME, id);
          afterCommit(room, () => {
            if (saved)
              Object.assign(site, {
                upgradeLevel: saved.upgradeLevel,
                upgradeReceipt: saved.upgradeReceipt,
                paidMaterials: saved.paidMaterials,
              });
          });
          this.placementError = null;
          return true;
        } catch (error) {
          this.placementError =
            error instanceof Error ? error.message : 'Could not save the upgrade.';
          return false;
        } finally {
          this.isPlacementPending = false;
        }
      }, parent);
    },
    async configureActiveHours(
      id: string,
      value?: ActiveHours,
      parent?: RoomOwner
    ): Promise<boolean> {
      const site = this.sitesById.get(id);
      const next = activeHours(value);
      if (!site || !supportsActiveHours(site) || (value && !next)) return false;
      return saveSiteControls(this, id, { activeHours: next }, parent);
    },
    async configureFloodlight(
      id: string,
      value: FloodlightSettings,
      parent?: RoomOwner
    ): Promise<boolean> {
      if (this.sitesById.get(id)?.blueprintId !== FLOODLIGHT.id) return false;
      return saveSiteControls(this, id, { floodlight: floodlightSettings(value) }, parent);
    },
    async refurnish(id: string, draft: DomeItem[], parent?: RoomOwner): Promise<boolean> {
      if (this.isPlacementPending) return false;
      const prior = this.sitesById.get(id);
      if (!prior) return false;
      const issue = domeIssue(prior, draft);
      if (issue) {
        this.placementError = issue;
        return false;
      }
      const next = domeItems({ blueprintId: prior.blueprintId, domeFurniture: draft });
      const baseline = (site: PlacedBuildingData) =>
        JSON.stringify([site.fabPricing, site.fabReceipt, site.fabInventory, domeItems(site)]);
      const original = baseline(prior);
      return holdPlacement(
        this,
        async (room) => {
          const site = this.sitesById.get(id);
          if (!site || baseline(site) !== original) {
            this.placementError = 'The room changed. Review the current furniture and try again.';
            return false;
          }
          try {
            await saveFabs(site, { domeFurniture: next }, room);
            this.placementError = null;
            return true;
          } catch (e) {
            this.placementError =
              e instanceof Error
                ? e.message
                : 'Could not save furniture. Check local storage and retry.';
            return false;
          }
        },
        parent
      );
    },
    async remodel(id: string, draft: FloorPlan, parent?: RoomOwner): Promise<boolean> {
      return withSharedMutation(async (room) => {
        const site = this.placedBuildings.find((b) => b.id === id);
        const next = copyPlan(draft);
        const outline = (plan: FloorPlan) => plan.floors[0].replace(/[^.]/g, '#');
        if (
          this.isPlacementPending ||
          !site?.floorPlan ||
          !next ||
          outline(next) !== outline(site.floorPlan)
        )
          return false;
        // A saved passage owns a specific landing. Repainting its room is fine,
        // but moving the outer wall or removing the floor would orphan the link.
        for (const route of useProductionStore().data.transitPlans ?? []) {
          if (route.from !== id && route.to !== id) continue;
          const departure = route.from === id;
          const level = departure ? route.levelA : route.levelB;
          const peer = this.placedBuildings.find(
            (b) => b.id === (departure ? route.to : route.from)
          );
          if (!peer || level < 0 || !site.floorPlan.floors[level]) continue;
          const heading = Math.atan2(
            peer.position.x - site.position.x,
            peer.position.z - site.position.z
          );
          const side = sideFor(heading - rotationYaw(site.rotation));
          if (
            !next.floors[level] ||
            portCell(next.floors[level], side) !== portCell(site.floorPlan.floors[level], side)
          ) {
            this.placementError =
              'Keep the floor ' +
              (level + 1) +
              ' landing or change its route in Passages & roads first.';
            return false;
          }
        }
        this.isPlacementPending = true;
        try {
          await saveFabs(site, { floorPlan: next }, room);
          this.placementError = null;
          return true;
        } catch (e) {
          this.placementError =
            e instanceof Error ? e.message : 'Could not save rooms. Check local storage and retry.';
          return false;
        } finally {
          this.isPlacementPending = false;
        }
      }, parent);
    },
    async saveIrrigation(
      ids: string[],
      parent?: RoomOwner,
      planned?: Pick<PlacedBuildingData, 'id' | 'blueprintId' | 'irrigatedLitres'>[]
    ) {
      return withSharedMutation(async (room) => {
        const selected = new Set(ids);
        const patches = (planned ?? this.placedBuildings)
          .filter((site) => selected.has(site.id))
          .map(({ id, irrigatedLitres, blueprintId }) => ({ id, irrigatedLitres, blueprintId }));
        await editStructures(async (store) => {
          for (const { id, irrigatedLitres, blueprintId } of patches) {
            const latest = await store.get<PlacedBuildingData>(id);
            if (!latest || latest.blueprintId !== blueprintId)
              throw Error('Structure changed. Reload before irrigating.');
            if (irrigatedLitres !== undefined && irrigatedLitres > (latest.irrigatedLitres ?? 0))
              await store.put({ ...latest, irrigatedLitres });
          }
        }, room);
      }, parent);
    },
    async saveAnchor(ids: string[], kind: 'chart' | 'height', parent?: RoomOwner) {
      return withSharedMutation(async (room) => {
        const selected = new Set(ids);
        const patches = this.placedBuildings.filter((site) => selected.has(site.id)).map(ownSite);
        await editStructures(async (store) => {
          for (const site of patches) {
            const latest = await store.get<PlacedBuildingData>(site.id);
            if (
              !latest ||
              latest.blueprintId !== site.blueprintId ||
              latest.moveReceipt !== site.moveReceipt ||
              latest.foundationId !== site.foundationId
            )
              throw Error('Structure changed. Reload before repairing anchors.');
            if (kind === 'chart') {
              if (
                !site.globalPosition ||
                !latest.globalPosition ||
                latest.legacyCapAnchor?.referenceOrigin
              )
                continue;
              latest.globalPosition = { ...site.globalPosition, y: latest.globalPosition.y };
              latest.surfaceFrameVersion = site.surfaceFrameVersion;
              latest.legacyCapAnchor = site.legacyCapAnchor;
            } else {
              latest.position.y = site.position.y;
              if (latest.globalPosition) latest.globalPosition.y = site.position.y;
              if (site.anchorVersion) latest.anchorVersion = site.anchorVersion;
            }
            await store.put(latest);
          }
        }, room);
      }, parent);
    },

    // A lateral bud is funded by the parent's saved nutrient reserve. Save
    // its spent slot and the new anchor atomically in the structures DB.
    async spreadDomes(enabled: (id: string) => boolean, parent?: RoomOwner) {
      return withSharedMutation(async (room) => {
        const terrain = globalThis.terrainManager;
        if (!terrain || this.isPlacementPending || this.isPlacing) return;
        const state = await useProductionStore().commandState(room);
        if (!state.biology) return;
        for (const parent of this.placedBuildings) {
          if (parent.blueprintId !== DOME || !enabled(parent.id)) continue;
          const sprout = nextDaughter(
            parent,
            this.placedBuildings,
            state,
            (x, z) => terrain.sampleHeightAtEngine(x, z)?.y
          );
          if (!sprout) continue;
          this.isPlacementPending = true;
          try {
            const mask = await editStructures(async (store) => {
              const saved: PlacedBuildingData | undefined = await store.get(parent.id);
              if (!saved || (saved.expandedBuds ?? 0) !== (parent.expandedBuds ?? 0)) {
                return;
              }
              const mask = (saved.expandedBuds ?? 0) | sprout.bit;
              await Promise.all([
                store.add(sprout.child),
                store.put({ ...saved, expandedBuds: mask }),
              ]);
              return mask;
            }, room);
            if (mask === undefined) return;
            afterCommit(room, () => {
              parent.expandedBuds = mask;
              this.placedBuildings.push(sprout.child);
            });
            return sprout.child.id;
          } catch (error) {
            console.warn('Could not save daughter dome. The bud will retry.', error);
            return;
          } finally {
            this.isPlacementPending = false;
          }
        }
      }, parent);
    },
    retireConstruction(id: string) {
      this.redoStack = [];
      this.undoStack = this.undoStack.filter((entry) => entry.after.id !== id);
    },
    async initializeBuildingStore() {
      this.undoStack = [];
      this.redoStack = [];
      this.placedBuildings = await loadPlacedBuildingsFromDB();
      console.log('Building store initialized, loaded buildings:', this.placedBuildings);
      const inventory = useInventoryStore();
      const owner = usePlayerStore().selfPlayerId || inventory.currentPlayerId;
      // Game starts both loads concurrently. Join inventory initialization before receipt recovery.
      if (owner) await inventory.initializeInventory(owner);
      if (inventory.isInitialized && inventory.currentPlayerId) {
        const recovered = await useMaterialStore().recoverConstructionPayments(
          inventory.currentPlayerId,
          hasSavedConstruction
        );
        if (!recovered) this.placementError = useMaterialStore().message;
      }
    },

    async finishPipeSplice(id: string): Promise<boolean> {
      const running = pipeSpliceJobs.get(id);
      if (running) return running;
      const job = this.completePipeSplice(id);
      pipeSpliceJobs.set(id, job);
      try {
        return await job;
      } finally {
        pipeSpliceJobs.delete(id);
      }
    },
    async completePipeSplice(id: string, parent?: RoomOwner): Promise<boolean> {
      return withSharedMutation(async (room) => {
        const site = this.placedBuildings.find((building) => building.id === id);
        const expected = site?.pendingPipeSplice;
        if (!site || !expected?.length) return true;
        const production = useProductionStore();
        if (!production.ready) return false;
        const lines = production.data.lines ?? [];
        const complete = expected.every(
          (old) =>
            lines.some((line) => line.id === old.id && line.from === old.from && line.to === id) &&
            lines.some((line) => line.from === id && line.to === old.to && line.item === old.item)
        );
        if (!complete) {
          const { useSitePlanStore } = await import('./sitePlanStore');
          const plan = useSitePlanStore();
          if (!(await plan.insertPipeJunction(expected, id, room))) {
            this.placementError =
              plan.message + ' Original pipes retained; retry the installed junction.';
            return false;
          }
        }
        try {
          await editStructures(async (store) => {
            const latest = await store.get(id);
            if (
              !latest ||
              (latest.pendingPipeSplice &&
                JSON.stringify(latest.pendingPipeSplice) !== JSON.stringify(expected))
            ) {
              throw Error('Junction receipt changed.');
            }
            if (latest.pendingPipeSplice) {
              delete latest.pendingPipeSplice;
              await store.put(latest);
            }
          }, room);
          if (JSON.stringify(site.pendingPipeSplice) === JSON.stringify(expected))
            delete site.pendingPipeSplice;
          return true;
        } catch {
          this.placementError =
            'Junction connected; its recovery receipt will be cleared on reload.';
          return false;
        }
      }, parent);
    },
    async recoverPipeSplices() {
      for (const site of this.placedBuildings.filter((item) => item.pendingPipeSplice?.length))
        await this.finishPipeSplice(site.id);
    },

    registerBlueprint(bp: IBuildObject) {
      BuildRegistry.registerBlueprint(bp);
      const existingIndex = this.availableBlueprints.findIndex((item) => item.id === bp.id);
      if (existingIndex >= 0) {
        this.availableBlueprints.splice(existingIndex, 1, bp);
      } else {
        this.availableBlueprints.push(bp);
      }
    },

    registerRecipe(recipe: ICraftingRecipe) {
      CraftingRegistry.registerRecipe(recipe);
      const existingIndex = this.availableRecipes.findIndex((item) => item.id === recipe.id);
      if (existingIndex >= 0) {
        this.availableRecipes.splice(existingIndex, 1, recipe);
      } else {
        this.availableRecipes.push(recipe);
      }
    },

    hasPlacedBuilding(blueprintId: string): boolean {
      return this.placedBuildings.some((building) => building.blueprintId === blueprintId);
    },

    getResourceCount(resourceName: string): number {
      const inventoryStore = useInventoryStore();
      return getAvailableResourceCount(inventoryStore.items, resourceName);
    },

    canAffordCost(cost: BuildResourceCost): boolean {
      const inventoryStore = useInventoryStore();
      return hasRequiredResources(inventoryStore.items, cost);
    },

    canCraftRecipe(
      recipeId: string,
      batches = 1,
      stationId?: string
    ): { ok: boolean; reason?: string } {
      const selected = CraftingRegistry.getById(recipeId);
      if (selected?.poweredOnly || selected?.requiresFactory)
        return { ok: false, reason: 'Requires a powered industrial factory bay.' };
      const retired = CraftingRegistry.getById(recipeId)?.retired;
      if (retired) return { ok: false, reason: retired };
      if (!Number.isInteger(batches) || batches < 1 || batches > 100)
        return { ok: false, reason: 'Choose 1–100 whole batches.' };
      const recipe = this.availableRecipes.find((r) => r.id === recipeId);
      if (!recipe) {
        return { ok: false, reason: `Recipe "${recipeId}" not found.` };
      }

      const requirement = FabricationCatalog.handRequirement(
        recipe,
        useColonyStore().level,
        (id) => this.hasPlacedBuilding(id),
        (id) => this.availableBlueprints.find((bp) => bp.id === id)?.name ?? id
      );
      if (requirement) return { ok: false, reason: requirement };
      const materials = useMaterialStore();
      if (stationId) {
        const station = materials.craftStation(stationId);
        if (
          !station ||
          !recipeSlots(recipe, station, useProductionStore().data.units[stationId]).length
        )
          return { ok: false, reason: 'Recipe requires different machinery.' };
      }
      const cost = FabricationCatalog.bill(recipe, batches);
      if (!materials.canFund(cost, stationId)) {
        return {
          ok: false,
          reason: 'Insufficient resources.',
        };
      }

      const inventoryStore = useInventoryStore();
      const outputItem = createCraftedItem(recipe.outputItemId, recipe.outputQuantity * batches);
      const paid = materials.craftPayment(cost, stationId);
      if (
        !paid ||
        planInventoryAddition(paid, outputItem, inventoryStore.maxInventorySize).added !==
          outputItem.quantity
      ) {
        return {
          ok: false,
          reason: 'Inventory is full.',
        };
      }

      return { ok: true };
    },

    async craftRecipe(
      recipeId: string,
      batches = 1,
      parent?: RoomOwner,
      stationId?: string
    ): Promise<{ success: boolean; message: string }> {
      return withSharedMutation(async (room) => {
        const inventory = useInventoryStore();
        const playerId = resolvePlayerId();
        const preliminary = this.canCraftRecipe(recipeId, batches, stationId);
        if (!preliminary.ok)
          return { success: false, message: preliminary.reason ?? 'Cannot craft this order.' };
        const selected = this.availableRecipes.find((r) => r.id === recipeId);
        if (!selected) return { success: false, message: 'Recipe unavailable.' };
        if (stationId) {
          const production = useProductionStore(),
            materials = useMaterialStore();
          let message = '';
          const success = await production.transact(
            (draft) => {
              const station = this.placedBuildings.find((site) => site.id === stationId);
              if (
                !station ||
                draft.production.recovery?.['building:' + stationId]?.phase === 'reserved' ||
                !recipeSlots(selected, station, draft.production.units[stationId]).length
              )
                throw Error('Recipe requires different machinery.');
              const requirement = FabricationCatalog.handRequirement(
                selected,
                draft.colony.level,
                (id) => this.hasPlacedBuilding(id),
                (id) => this.availableBlueprints.find((bp) => bp.id === id)?.name ?? id
              );
              if (requirement) throw Error(requirement);
              const cost = FabricationCatalog.bill(selected, batches);
              payManualMaterials(
                draft,
                cost,
                materials.sources(undefined, draft.colony.data.disabled),
                station
              );
              const output = createCraftedItem(
                selected.outputItemId,
                selected.outputQuantity * batches
              );
              const prepared = planInventoryAddition(
                draft.items,
                output,
                inventory.maxInventorySize
              );
              if (prepared.added !== output.quantity) throw Error('Inventory is full.');
              draft.items = prepared.items;
              if (cost['Frozen CO2'])
                draft.colony.stage({
                  atmosphere: releaseCoolant(
                    draft.colony.data.atmosphere,
                    cost['Frozen CO2'],
                    materials.center()
                  ),
                });
              message = `Crafted ${output.quantity}x ${output.name}.`;
              return message;
            },
            false,
            room
          );
          return { success, message: success ? message : production.message };
        }
        const totalCost = FabricationCatalog.bill(selected, batches);
        if (
          !hasRequiredResources(inventory.items, totalCost) &&
          !(await useMaterialStore().stage(totalCost, room))
        )
          return { success: false, message: useMaterialStore().message };
        return inventory.withExclusiveAccess(
          playerId,
          async (commit, { editColony }, items) => {
            const check = this.canCraftRecipe(recipeId, batches);
            if (!check.ok)
              return { success: false, message: check.reason ?? 'Cannot craft recipe.' };
            const recipe = this.availableRecipes.find((entry) => entry.id === recipeId);
            if (!recipe) return { success: false, message: 'Recipe unavailable.' };
            const cost = FabricationCatalog.bill(recipe, batches);
            const paid = planResourceConsumption(items, cost);
            if (!paid) return { success: false, message: 'Insufficient resources.' };
            const output = createCraftedItem(recipe.outputItemId, recipe.outputQuantity * batches);
            const prepared = planInventoryAddition(paid, output, inventory.maxInventorySize);
            if (prepared.added !== output.quantity)
              return { success: false, message: 'Inventory is full.' };
            if (!(await commit(prepared.items)))
              return {
                success: false,
                message:
                  'Could not save crafting. Materials were not charged. Check browser storage and retry.',
              };
            if (cost['Frozen CO2'])
              await useColonyStore().ventCoolant(
                cost['Frozen CO2'],
                useMaterialStore().center(),
                editColony
              );
            return { success: true, message: `Crafted ${output.quantity}x ${output.name}.` };
          },
          room
        );
      }, parent);
    },

    toggleBuildMode() {
      if (this.isBuildModeActive) this.exitBuildMode();
      else this.enterBuildMode();
    },

    enterBuildMode() {
      if (!this.isBuildModeActive && !this.isPlacing && !this.worldBuild) {
        releasePlayerControls();
        this.isBuildModeActive = true;
        console.log('Build menu opened');
      }
    },

    exitBuildMode() {
      if (this.isBuildModeActive) {
        this.isBuildModeActive = false;
        console.log('Build menu closed');
      }
      if (this.isPlacing) {
        this.cancelPlacement();
      }
    },

    selectBlueprintToBuild(blueprintId: string) {
      if (this.isPlacementPending) return;
      if (!this.pendingPlacementRefund) this.placementError = null;
      const source = this.availableBlueprints.find((bp) => bp.id === blueprintId);
      const blueprint = source ? this.configuredBlueprint(source) : undefined;
      if (!blueprint) {
        console.error(`Blueprint with ID ${blueprintId} not found.`);
        return;
      }

      // World mode can preview an unfunded design. Confirmation still requires the full payment.
      if (
        this.worldBuild ||
        hasRequiredResources(useInventoryStore().items, blueprint.resourceCost) ||
        useMaterialStore().canFund(blueprint.resourceCost)
      ) {
        console.log(`Previewing ${blueprint.name}.`);
        this.selectedBlueprintId = blueprintId;
        this.placingFromInventoryStackId = null;
        this.isPlacing = true;
        this.isBuildModeActive = false;
        this.canPlace = false;
      } else {
        console.log(`Insufficient resources to build ${blueprint.name}.`);
      }
    },

    startPlacementFromInventory(stackId: string, blueprintId: string): boolean {
      // A slab is cast on site and always pays for its measured area.
      if (this.isPlacementPending || this.isPlacing || blueprintId === 'terrain_pad_01')
        return false;
      if (!this.pendingPlacementRefund) this.placementError = null;
      const blueprint = this.availableBlueprints.find((bp) => bp.id === blueprintId);
      if (!blueprint) {
        console.error(`Blueprint with ID ${blueprintId} not found.`);
        return false;
      }

      const inventoryStore = useInventoryStore();
      const stack = inventoryStore.items.find((item) => item.stackId === stackId);
      if (!stack || stack.quantity < 1) {
        console.warn(`Inventory stack ${stackId} is missing or empty.`);
        return false;
      }

      if (packedClaimId(stack.id) && !useProductionStore().ready) {
        this.placementError = 'Wait for saved structures to load before placing this kit.';
        return false;
      }

      if (stack.placeableBlueprintId !== blueprintId) {
        console.warn(
          `Inventory stack ${stackId} blueprint mismatch: expected ${blueprintId}, got ${stack.placeableBlueprintId}.`
        );
        return false;
      }

      if (!this.worldBuild && !canPlaceOnFoot(blueprintId)) this.openConstruction(blueprintId);
      this.selectedBlueprintId = blueprintId;
      this.placingFromInventoryStackId = stackId;
      this.isPlacing = true;
      this.isBuildModeActive = false;
      this.canPlace = false;
      this.earthworksPreview = { regolithNeeded: 0, regolithYield: 0 };
      inventoryStore.isInventoryOpen = false;
      return true;
    },

    setPlacementStatus(canPlace: boolean) {
      if (this.isPlacing) {
        this.canPlace = canPlace;
      }
    },

    setEarthworksPreview(regolithNeeded: number, regolithYield: number) {
      if (this.isPlacing) {
        this.earthworksPreview = { regolithNeeded, regolithYield };
      }
    },

    cancelPlacement() {
      if (!this.isPlacementPending) finishPlacement(this);
    },
    plantedLineage(id: string, items: InventoryItemWithPosition[]) {
      if (id !== DOME) return {};
      const source = items.find((i) =>
        this.placingFromInventoryStackId
          ? i.stackId === this.placingFromInventoryStackId
          : i.id === 'dome_spore'
      );
      const genes = source?.lineage;
      return genes && validLineage(genes) ? { lineage: { ...genes } } : {};
    },

    async confirmWorksite(
      position: Vector3,
      rotation: Quaternion,
      fill: number,
      foundationId?: string
    ): Promise<string | undefined> {
      if (
        !this.worldBuild ||
        this.worldBuild.moving ||
        !this.isPlacing ||
        this.isPlacementPending ||
        this.placingFromInventoryStackId ||
        this.pendingPlacementRefund
      )
        return;
      const source = this.availableBlueprints.find((b) => b.id === this.selectedBlueprintId);
      if (!source || source.id === DOME) return;
      const bp = this.configuredBlueprint(source);
      const fabPricing = this.worldBuild?.fabPricing ?? 'basic';
      const global = WorldManager.toGlobal(position);
      const id = 'site_' + bp.id + '_' + Date.now() + '_' + Math.random().toString(16).slice(2);
      const b: PlacedBuildingData = {
        id,
        blueprintId: bp.id,
        anchorVersion: 2,
        surfaceFrameVersion: 2,
        placedByPlayerId: resolvePlayerId(),
        position: { x: position.x, y: position.y, z: position.z },
        globalPosition: { x: global.x, y: global.y, z: global.z },
        rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
        paidMaterials: { ...bp.resourceCost },
        foundationId,
        ...(bp.id === 'industrial_factory_01' ? { factoryLayout: 1 as const } : {}),
        ...(bp.id === 'residential_tower_01' ? { fabPricing } : {}),
        ...(bp.floorPlan ? { floorPlan: copyPlan(bp.floorPlan) } : {}),
        ...(bp.foundationFootprint
          ? { foundationFootprint: normalizeFoundation(bp.foundationFootprint) }
          : {}),
      };
      const required = normalizedMaterialCost(bp.resourceCost);
      if (fill) required.regolith = (required.regolith ?? 0) + fill;
      const site: Worksite = {
        building: b,
        required,
        fill,
        delivered: {},
        ...(bp.floorPlan ? { fabVersion: 1 as const } : {}),
        ...(bp.id === 'habitat_dome_01' ? { layout: this.habitatDraft } : {}),
      };
      const production = useProductionStore();
      this.isPlacementPending = true;
      try {
        if (!(await production.supplyWorksite(id, site))) {
          this.placementError = production.message;
          return;
        }
        const request = production.data.buildFreight?.find((d) => d.siteId === id);
        rememberConstruction(this, {
          after: b,
          plan: { site, request },
          debits: { personal: [], storage: [] },
          blocked: planIssue(production.data, request),
        });
        finishPlacement(this);
        this.placementError = null;
        return id;
      } finally {
        this.isPlacementPending = false;
      }
    },

    // The production ledger and building database have different lifetimes.
    // Seal first, then insert by stable id. A reload can finish either half.
    async saveFinishedSite(
      building: PlacedBuildingData,
      flatten: ((room?: RoomOwner) => void) | undefined,
      yieldQty: number,
      parent?: RoomOwner
    ) {
      return withSharedMutation(async (room) => {
        if (this.isPlacementPending) return;
        const production = useProductionStore(),
          id = building.id;
        const site = production.data.worksites?.[id];
        if (!site || !progressOf(site).complete) return;
        this.isPlacementPending = true;
        try {
          if (
            !site.sealing &&
            !(await production.transact(
              ({ production: state }) => {
                const job = state.worksites?.[id];
                if (!job || !progressOf(job).complete || dockInUse(state, id))
                  throw Error('Finishing deliveries');
                job.sealing = true;
                return '';
              },
              true,
              room
            ))
          )
            return;
          const snapshot = ownSite(building);
          const saved = await withInventoryCommand(
            async ({ editColony }) => {
              const existing = await editStructures(async (store) => {
                const previous = await store.get(id);
                if (!previous) await store.add(snapshot);
                return previous;
              }, room);
              if (!existing && site.layout && validLayout(site.layout)) {
                const ok = await useColonyStore().setSite(
                  'layouts',
                  id,
                  site.layout,
                  editColony,
                  room
                );
                if (!ok)
                  this.placementError =
                    'Dome saved with default rooms. Retry the layout in its console.';
              }
              return existing;
            },
            undefined,
            room
          );
          if (!saved) flatten?.(room);
          afterCommit(room, () => {
            this.retireConstruction(id);
            if (!this.placedBuildings.some((b) => b.id === id)) this.placedBuildings.push(building);
          });
          if (!saved && yieldQty)
            await WorldDropService.grantOrDropRegolith(
              {
                scene: globalThis.scene ?? null,
                playerId: building.placedByPlayerId,
                quantity: yieldQty,
                aroundPosition: new Vector3(
                  building.position.x,
                  building.position.y,
                  building.position.z
                ),
                footprintRadius: BuildRegistry.getById(building.blueprintId)?.footprintRadius,
              },
              room
            );
          await production.transact(
            ({ production: state }) => {
              delete state.worksites?.[id];
              return 'Construction complete.';
            },
            true,
            room
          );
        } finally {
          this.isPlacementPending = false;
        }
      }, parent);
    },

    async relocate(
      move: MoveTarget,
      position: Vector3,
      rotation: Quaternion,
      earthworks: {
        regolithNeeded: number;
        regolithYield: number;
        foundationId?: string;
        revalidate?: () => boolean;
        flattenTerrain?: (room?: RoomOwner) => void;
      },
      parent?: RoomOwner
    ) {
      if (this.isPlacementPending) return false;
      const original = this.moveSource();
      const receipt = original?.moveReceipt;
      const finishMove = () => {
        if (
          this.worldBuild?.moving?.id === move.id &&
          this.selectedBlueprintId === original?.blueprintId
        )
          finishPlacement(this);
      };
      return holdPlacement(
        this,
        async (room) => {
          const source = this.moveSource();
          if (
            !source ||
            source.blueprintId !== this.selectedBlueprintId ||
            move.id !== source.id ||
            source.moveReceipt !== receipt ||
            (earthworks.revalidate && !earthworks.revalidate()) ||
            !this.canPlace
          )
            return false;
          const production = useProductionStore(),
            materials = useMaterialStore();
          const { id } = move;
          const origin = WorldManager.getSpatialOrigin();
          const global = WorldManager.toGlobal(position);
          const pose = {
            position: { x: position.x, y: position.y, z: position.z },
            globalPosition: { x: global.x, y: global.y, z: global.z },
            rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
            foundationId: earthworks.foundationId,
            anchorVersion: 2 as const,
            surfaceFrameVersion: 2 as const,
          };
          const before = copy(source);
          if (source.placedByPlayerId !== resolvePlayerId()) {
            this.placementError = 'Select your own structure to move.';
            return false;
          }
          const here =
            source.globalPosition ??
            WorldManager.toGlobal(
              new Vector3(source.position.x, source.position.y, source.position.z)
            );
          if (
            Math.hypot(here.x - global.x, here.z - global.z) < 0.01 &&
            Math.abs(here.y - global.y) < 0.001 &&
            Math.abs(
              source.rotation.x * rotation.x +
                source.rotation.y * rotation.y +
                source.rotation.z * rotation.z +
                source.rotation.w * rotation.w
            ) > 0.9999999
          ) {
            this.placementError = 'Choose a different position, height or angle.';
            return false;
          }
          let debits: Debits = { personal: [], storage: [] };
          const fill = earthworks.regolithNeeded;
          const issue = moveIssue(
            production.data,
            this.placedBuildings,
            move,
            origin,
            position,
            pose.rotation
          );
          if (issue) {
            this.placementError = issue;
            return false;
          }
          try {
            const placement = globalThis.scene
              ? await import('@/services/BuildingPlacementService')
              : null;
            const validateDestination = () => {
              const block = placement?.historyPlacementIssue({ ...source, ...pose }, true);
              if (block) throw Error(block);
            };
            if (move.planned) {
              const previous = copy(production.data.worksites![id]);
              const ok = await production.transact(
                (draft) => {
                  const state = draft.production;
                  const job = state.worksites?.[id];
                  const problem = moveIssue(
                    state,
                    this.placedBuildings,
                    move,
                    origin,
                    position,
                    pose.rotation
                  );
                  if (!job || problem) throw Error(problem || 'Site changed.');
                  if (JSON.stringify(job) !== JSON.stringify(previous))
                    throw Error('Site changed. Reopen Manage.');
                  validateDestination();
                  debits = debitConstructionMaterials(
                    draft,
                    moveCost(fill, job),
                    materials.sources()
                  );
                  moveBlueprint(state, job, fill, pose);
                  return 'Blueprint moved.';
                },
                undefined,
                room
              );
              if (!ok) throw Error(production.message);
              const moved = await production.commandState(room);
              const site = moved.worksites![id];
              const request = moved.buildFreight?.find((r) => r.siteId === id);
              afterCommit(room, () => {
                rememberConstruction(this, {
                  before,
                  after: site.building,
                  plan: { site, previous, request },
                  debits,
                  blocked: planIssue(moved, request),
                });
                delete production.siteGround[id];
                delete production.siteMessages[id];
              });
            } else {
              const colony = useColonyStore().data;
              if (
                colony.mines[id] ||
                colony.flights[id]?.waiting ||
                (colony.aidState === 'reserved' && colony.aidPadId === id)
              )
                throw Error('Finish the active operation before moving.');
              // The building already exists. Match this specific move during crash recovery.
              const key =
                'move:' + Date.now() + '-' + Math.random().toString(16).slice(2) + ':' + id;
              const update = { ...pose, moveReceipt: key };
              const surveys = {};
              const ok = await materials.withConstructionPayment(
                {
                  id: key,
                  playerId: resolvePlayerId(),
                  cost: moveCost(fill),
                  surveys,
                  validate: (state) =>
                    moveIssue(
                      state,
                      this.placedBuildings,
                      move,
                      origin,
                      position,
                      pose.rotation,
                      surveys
                    ),
                  capture: (receipt) => {
                    debits = receipt;
                  },
                },
                async (state) => {
                  const problem = moveIssue(
                    state,
                    this.placedBuildings,
                    move,
                    origin,
                    position,
                    pose.rotation
                  );
                  if (problem) throw Error(problem);
                  validateDestination();
                  await editStructures(async (store) => {
                    const previous = await store.get(id);
                    if (
                      !previous ||
                      previous.moveReceipt !== source.moveReceipt ||
                      previous.blueprintId !== source.blueprintId ||
                      previous.fabReceipt !== source.fabReceipt
                    )
                      throw Error('Structure changed. Reopen Manage.');
                    await store.put({ ...previous, ...update });
                  }, room);
                },
                (key) => hasSavedConstruction(key, room),
                room
              );
              if (!ok) throw Error(materials.message);
              afterCommit(room, () => {
                Object.assign(source, update);
                rememberConstruction(this, { before, after: source, debits }, earthworks);
                finishMove();
                this.placementError = null;
              });
              try {
                earthworks.flattenTerrain?.(room);
              } catch (error) {
                room?.fail(error);
                this.placementError = 'Move saved. Inspect the foundation.';
              }
              if (!room) await this.refreshMovedBuilding(source);
              const scene = globalThis.scene;
              if (earthworks.regolithYield)
                await WorldDropService.grantOrDropRegolith(
                  {
                    scene: scene ?? null,
                    playerId: resolvePlayerId(),
                    quantity: earthworks.regolithYield,
                    aroundPosition: position,
                    footprintRadius: workRadius(source),
                  },
                  room
                );
              return true;
            }
            afterCommit(room, () => {
              finishMove();
              this.placementError = null;
            });
            return true;
          } catch (e) {
            this.placementError = e instanceof Error ? e.message : 'Move failed.';
            return false;
          }
        },
        parent
      );
    },

    async confirmPlacement(
      position: Vector3,
      rotation: Quaternion,
      earthworks?: {
        regolithNeeded: number;
        regolithYield: number;
        foundationId?: string;
        revalidate?: () => boolean;
        flattenTerrain?: (room?: RoomOwner) => void;
        pipeSplice?: SiteLine[];
      },
      parent?: RoomOwner
    ): Promise<boolean> {
      if (this.isPlacementPending || !this.isPlacing || !this.canPlace || !this.selectedBlueprintId)
        return false;
      const id = this.selectedBlueprintId;
      const kitId = this.placingFromInventoryStackId;
      const moving = this.worldBuild?.moving && { ...this.worldBuild.moving };
      const playerId = resolvePlayerId();
      const fabPricing = this.worldBuild?.fabPricing ?? 'basic';
      const layout = this.habitatDraft;
      const source = this.availableBlueprints.find((bp) => bp.id === id);
      if (!source) return false;
      const inventory = useInventoryStore();
      const quote = () => {
        const design = this.configuredBlueprint(source);
        const kit = kitId && inventory.items.find((item) => item.stackId === kitId);
        const world = WorldManager.toGlobal(position);
        return JSON.stringify([
          world.x,
          world.y,
          world.z,
          design.resourceCost,
          design.floorPlan,
          design.foundationFootprint,
          design.footprintRadius,
          design.previewPowerpackModules,
          kit && kit.id,
          this.habitatDraft,
          this.worldBuild?.fabPricing,
          this.worldBuild?.moving,
          this.worldBuild?.junctionLine,
        ]);
      };
      const original = quote();
      const current = () =>
        this.isPlacing &&
        this.selectedBlueprintId === id &&
        this.placingFromInventoryStackId === kitId &&
        playerId === resolvePlayerId();
      const check = earthworks?.revalidate;
      const revalidate = () => {
        if (current() && this.canPlace && original === quote() && (!check || check())) return true;
        this.placementError = 'Site or price changed. Review the preview and retry.';
        return false;
      };
      position = new Vector3(position.x, position.y, position.z);
      rotation = new Quaternion(rotation.x, rotation.y, rotation.z, rotation.w);
      if (earthworks)
        earthworks = {
          ...earthworks,
          revalidate,
          pipeSplice: earthworks.pipeSplice && ownLines(earthworks.pipeSplice),
        };
      if (moving)
        return earthworks ? this.relocate(moving, position, rotation, earthworks, parent) : false;

      return holdPlacement(
        this,
        async (room) => {
          if (!revalidate()) return false;
          const blueprint = this.configuredBlueprint(source);
          const stagedCost: BuildResourceCost = kitId ? {} : FabricationCatalog.bill(blueprint);
          if (earthworks?.regolithNeeded)
            stagedCost.Regolith = (stagedCost.Regolith ?? 0) + earthworks.regolithNeeded;
          const recoveredFrom = packedClaimId(inventory.items.find((i) => i.stackId === kitId)?.id);
          // Pack-only payments need the same durable recovery receipt as mixed
          // payments. The journal is reconciled before a retry and on reload.

          const global = WorldManager.toGlobal(position);
          const chart = (
            WorldManager as typeof WorldManager & { terrainChart?: 'raster' | 'north' | 'south' }
          ).terrainChart;
          const building: PlacedBuildingData = {
            id: `${blueprint.id}_${Date.now()}_${Math.random().toString(16).slice(2)}`,
            blueprintId: blueprint.id,
            anchorVersion: 2,
            surfaceFrameVersion: 2,
            ...this.plantedLineage(blueprint.id, inventory.items),
            ...(blueprint.id === 'industrial_factory_01' ? { factoryLayout: 1 as const } : {}),
            position: { x: position.x, y: position.y, z: position.z },
            globalPosition: { x: global.x, y: global.y, z: global.z },
            ...(chart ? { geographicChart: chart } : {}),
            rotation: { x: rotation.x, y: rotation.y, z: rotation.z, w: rotation.w },
            placedByPlayerId: playerId,
            paidMaterials: kitId
              ? { [inventory.items.find((i) => i.stackId === kitId)?.name ?? blueprint.name]: 1 }
              : FabricationCatalog.bill(blueprint),
            ...(earthworks?.pipeSplice?.length
              ? { pendingPipeSplice: ownLines(earthworks.pipeSplice) }
              : {}),
            foundationId: earthworks?.foundationId,
            ...(blueprint.id === 'residential_tower_01' ? { fabPricing } : {}),
            ...(blueprint.floorPlan ? { floorPlan: copyPlan(blueprint.floorPlan) } : {}),
            ...(blueprint.foundationFootprint
              ? { foundationFootprint: normalizeFoundation(blueprint.foundationFootprint) }
              : {}),
          };
          let debits: Debits = { personal: [], storage: [] };
          const placed = await useMaterialStore().withConstructionPayment(
            {
              capture: (receipt) => {
                debits = receipt;
              },
              id: building.id,
              playerId,
              cost: stagedCost,
              ...(kitId
                ? { kit: { stackId: kitId, blueprintId: blueprint.id, recoveredFrom } }
                : {}),
            },
            (state) => {
              if (recoveredFrom) {
                const kit = state.recovery?.[recoveredFrom]?.kit;
                if (kit?.deployedAs !== building.id)
                  throw new Error('Could not verify the original packed structure.');
                building.paidMaterials = { ...kit.paidMaterials };
                if (kit.upgradeLevel !== undefined) building.upgradeLevel = kit.upgradeLevel;
              }
              return savePlacedBuildingToDB(building, room);
            },
            (key) => hasSavedConstruction(key, room),
            room
          );
          if (!placed) {
            this.placementError = useMaterialStore().message;
            try {
              const held = (await inventory.readConstructionPayments(room))[building.id];
              if (held) this.pendingPlacementRefund = held.personal;
            } catch {
              // An uncertain acknowledgment requires a reload. Never refund
              // from memory when the structure may already be durable.
              this.placementError = 'Reload saved state to verify this construction payment.';
            }
            return false;
          }
          afterCommit(room, () => {
            this.pendingPlacementRefund = null;
            this.placedBuildings.push(building);
            rememberConstruction(
              this,
              {
                after: { ...building, pendingPipeSplice: undefined },
                debits,
                ...(recoveredFrom
                  ? { blocked: 'Packed structures must be recovered using Dismantle.' }
                  : {}),
              },
              earthworks
            );
            this.placementError = null;
          });
          if (
            blueprint.id === 'habitat_dome_01' &&
            !kitId &&
            layout !== defaultLayout &&
            validLayout(layout)
          ) {
            const colony = useColonyStore();
            if (!(await colony.setSite('layouts', building.id, layout, undefined, room)))
              this.placementError =
                'Dome saved with default rooms. Retry the layout in its console.';
          }
          afterCommit(room, () => {
            if (current()) finishPlacement(this);
          });
          try {
            earthworks?.flattenTerrain?.(room);
          } catch (error) {
            room?.fail(error);
            console.error('Structure saved, but its earthworks failed:', error);
            this.placementError =
              'Structure saved, but terrain preparation failed. Inspect its foundation.';
          }
          if (earthworks && earthworks.regolithYield > 0)
            await WorldDropService.grantOrDropRegolith(
              {
                scene: globalThis.scene ?? null,
                playerId,
                quantity: earthworks.regolithYield,
                aroundPosition: position,
                footprintRadius: blueprint.footprintRadius,
              },
              room
            );
          return true;
        },
        parent
      );
    },

    clearPlacedBlueprint() {
      if (!this.isPlacing) {
        this.selectedBlueprintId = null;
      }
    },

    async removeBuilding(
      buildingInstanceId: string,
      reservation?: string,
      parent?: RoomOwner
    ): Promise<boolean> {
      return withSharedMutation(async (room) => {
        const site = this.placedBuildings.find((s) => s.id === buildingInstanceId);
        if (!site) return true;
        // All removal paths must reserve the structure before deleting its anchor.
        const recovery = useRecoveryStore();
        const p = useProductionStore();
        const state = await p.commandState(room);
        const claim = state.recovery?.['building:' + buildingInstanceId];
        if (!recovery.busy || claim?.phase !== 'reserved' || reservation !== claim.id) {
          const removed = await recovery.dismantle(site.id, room);
          if (!removed) this.placementError = recovery.message;
          return removed;
        }
        const issue = recovery.blocked(site.id, claim.kit ? 'pack' : 'salvage', state);
        if (issue) {
          this.placementError = issue;
          return false;
        }
        try {
          const blocked = await removePlacedBuildingFromDB(site, room);
          if (blocked) {
            this.placementError = blocked;
            return false;
          }
        } catch {
          this.placementError = 'Removal was not saved. Structure and recovery claim retained.';
          return false;
        }
        afterCommit(room, () => {
          const index = this.placedBuildings.findIndex((s) => s.id === buildingInstanceId);
          if (index >= 0) this.placedBuildings.splice(index, 1);
          this.retireConstruction(buildingInstanceId);
        });
        return true;
      }, parent);
    },
  },
});
