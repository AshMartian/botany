import { withSharedActivity } from '@/services/shared/SharedActivity';
import { sharedActive } from '@/services/shared/WorldScope';
import { sharedStatus } from '@/services/shared/SharedActions';
import { isPioneerPadReserved } from '@/models/starship/LandingPads';
import { flatteningBlockMessage } from '@/models/terrain/TerrainEarthworks';
import TerrainModificationManager from '@/models/terrain/TerrainModificationManager';
import WorldDropService from '@/services/WorldDropService';
import { Vector3 } from '@babylonjs/core';
import { localRoads } from '@/services/RoadWorks';
import { roadBarriers } from '@/services/RoadSurvey';
import { siteBoundary, structureConflicts } from '@/models/building/StructureBoundaries';
import {
  footprintPolygon,
  foundationContains,
  rotationYaw,
} from '@/models/building/FoundationFootprint';
import { factoryFootprint } from '@/models/building/FactoryLayout';
import { obstacles } from '@/services/DistrictObstacles';
import { volume, overlaps } from '@/services/DistrictRoutes';
import { runDuringActiveHours } from '@/models/machines/ActiveHours';
import { gameSaves } from '@/services/GameSaves';
import { afterCommit, withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import {
  conveyorAvailability,
  liveConveyorContext,
  networkSpan,
  surveySignature,
  type ConveyorSurvey,
} from '@/models/machines/ConveyorNetwork';
import { explicitConveyor } from '@/models/building/ConveyorGeometry';
import { terrCWorkSite } from '@/models/machines/TerrCLocal';
import { METHANE_GENERATOR, generatorRoom } from '@/models/machines/MethaneGenerator';
import { quarryPlanIssue, type QuarryPlan } from '@/models/terrain/QuarryPlan';
import { AutomationRegistry } from '@/models/machines/AutomationSDK';
import { newAutoBeltIssue } from '@/models/machines/BeltRoutePolicy';
import { checkTarget, refreshStorageGoal } from '@/models/machines/StorageGoals';
import { goalRemovalBlock, stopGoal, validGoalRecipe } from '@/models/machines/ProductionGoals';
import { finishBoreRecall, releaseBoreTruck } from '@/models/machines/BoreFreight';
import { chargeSurveyAtStations, advanceFieldScouts } from '@/services/SurveyOperations';
import { isRefineryRecipe } from '@/models/building/CraftingRecipe';
import {
  starterRefinery,
  releaseIdleOrder,
  refiningRecipe,
  validAutomation,
  type RefinerySettings,
  type Metal,
  metals,
} from '@/models/machines/Refinery';
import { editProcessorOrder, type QueueEdit } from '@/models/machines/ProcessorQueue';
import { extendConstructionNetwork } from '@/models/machines/ConstructionNetwork';
import { v4 as makeRunId } from 'uuid';
import { quoteLine, validLine, type LineDraft } from '@/models/building/SitePlan';
import {
  outstanding,
  dockInUse,
  workAt,
  moveOrder,
  dependsOn,
  commissionLines,
  allLines,
  planningSites,
  orderId,
  reviseGround,
  type GroundRepair,
  type GroundChange,
  type ConstructionOrder,
  type Worksite,
} from '@/models/machines/Worksite';
import {
  buildBelt,
  planBuildStaging,
  refreshBuildStock,
  eligibleHauler,
  deliveryView,
  finishBuildFreight,
  sameCost,
  startBuildFreight,
} from '@/models/machines/BuildFreight';
import { planProcessorOrders } from '@/models/machines/ProcessorPlanning';
import { enqueueSupply, type SupplyStep } from '@/models/machines/ConstructionSupply';
import {
  resizeJunctions,
  tuneJunction,
  type JunctionSide,
} from '@/models/machines/FactoryJunctions';
import type { Split as FactoryShare } from '@/models/machines/BranchFlow';
import { refineryWater, settleRefineryDraw } from '@/models/machines/RefineryWater';
import type { Circuit, Site } from '@/models/machines/Irrigation';
import { prepareSoy } from './soySetup';
import { productionPower } from '@/models/machines/TransferFlow';
import { starterLine, type FactoryStarter } from '@/models/machines/FactoryStarters';
import { operator } from '@/models/machines/ToolControl';
import { pilotedExcavator } from '@/models/machines/ExcavatorDrive';
import { toRaw } from 'vue';
import {
  advanceQuarryOrders,
  commissionQuarries,
  cancelOrder,
} from '@/models/machines/QuarryOrders';
import { useQuarryStore, retireQuarries } from './quarryStore';
import { atClimateTarget } from '@/models/scene/Climate';
import { organicRoom } from '@/models/machines/OrganicInlet';
import { bufferMismatch, servesMeals } from '@/models/machines/PlanetIndustry';
import * as flowers from './flowerActions';
import { agePack, ageReserve, transferFood } from './foodStock';
import * as soy from './soyActions';
import type { Dials, Pioneer } from '@/models/biology/FlowerGenes';
import { manageGarden, type GardenAction } from '@/models/biology/Garden';
import { DOME, LAB, pickSpore, researchers } from '@/models/biology/Biosphere';
import { worksiteDelivery } from '@/models/machines/WorksiteDelivery';
import { useMaterialStore } from './materialStore';
import { oreTargetAt } from '@/models/machines/OreTargets';
import {
  dispatchFactoryEnergy,
  GRID_BATTERY,
  hasGridBattery,
} from '@/models/machines/FactoryEnergy';
import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
import { releaseBelt } from '@/models/machines/FactoryFlow';
import {
  defaultPose,
  factoryBayCount,
  moduleCount,
  floorExtension,
  MAX_FLOOR_MODULES,
  type FactoryExpansion,
  occupiesBay,
  onBelt,
  placementError,
  type MachinePose,
} from '@/models/building/FactoryLayout';
import { hasRequiredResources } from '@/models/inventory/ResourceCost';
import {
  BELT_COST,
  EXPANSION_COST,
  beltError,
  recipeFitsBelts,
  type FactoryBay,
  bayCatalog,
  bayTypes,
  recipeFitsBay,
  emptyBays,
  type BayKind,
} from '@/models/machines/FactoryBays';
import {
  consumeItems,
  storageDistance,
  debitConstructionMaterials,
  materialCounts,
  normalizedMaterialCost,
  materialId,
} from '@/models/machines/MaterialAccess';
import { mealReservations } from '@/services/Dining';
import { useColonyStore, stageTick } from './colonyStore';
import { distantPad, servesDepot } from '@/models/machines/TradeRoutes';
import { newTrade, tradeOffer, type Shipment } from '@/models/machines/Trade';
import {
  finishAutoDelivery,
  onFreightRoad,
  stopInUse,
  setManualFreight,
  switchAutopilot,
} from '@/models/machines/FreightOrders';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { defineStore } from 'pinia';
import { useInventoryStore, planInventoryAddition, type ProductionDraft } from './inventoryStore';
import { useBuildingStore } from './buildingStore';
import { usePlayerStore } from './playerStore';
import { useMachineStore, routeIrrigation } from './machineStore';
import { CraftingRegistry, recipeFitsProcessor } from '@/models/building/CraftingRecipe';
import {
  advanceProduction,
  migrateReplicatorRepeat,
  bufferCapacity,
  newProduction,
  productionItem,
  productionItemIds,
  PRODUCTION_BLUEPRINTS,
  usedCapacity,
  unitFor,
  type ProductionNavigation,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';

interface FactoryEarthworks {
  cost: Record<string, number>;
  fill: number;
  yieldQty: number;
  radius: number;
  issue?: string;
  loading?: boolean;
  flatten?: (room?: RoomOwner) => void;
}
function quoteFactoryEarthworks(site: ProductionSite, expanded: FactoryExpansion): FactoryEarthworks {
  const shape = factoryFootprint(expanded);
  const radius = Math.hypot(shape.width, shape.depth) / 2;
  const result: FactoryEarthworks = { cost: { ...EXPANSION_COST }, fill: 0, yieldQty: 0, radius };
  if (site.foundationId || !globalThis.terrainManager) return result;
  const { x, y, z } = site.position;
  const ground = globalThis.terrainManager.sampleHeightAtEngine(x, z);
  if (!ground || !globalThis.scene || globalThis.scene.isDisposed) {
    result.issue = 'Wait for the ground beside the factory to load.';
    result.loading = true;
    return result;
  }
  const terrain = TerrainModificationManager.getInstance();
  terrain.setScene(globalThis.scene);
  const footprint = { footprint: shape, yaw: rotationYaw(site.rotation) };
  const plan = terrain.previewFlattenAtPoint(ground.chunkId, x, z, y, radius, radius + 2.5, footprint);
  if (plan.blocked) {
    result.issue = flatteningBlockMessage(plan.blocked);
    result.loading = plan.blocked === 'loading';
    return result;
  }
  result.fill = plan.regolithNeeded;
  result.yieldQty = plan.regolithYield;
  if (result.fill) result.cost.Regolith = result.fill;
  result.flatten = (room) => {
    terrain.flattenTerrainAtPoint(ground.chunkId, x, z, y, radius, radius + 2.5, footprint, room);
  };
  return result;
}

function factorySlots(production: ProductionState, site: ProductionSite, index = 0) {
  if (site.blueprintId !== 'industrial_factory_01' || site.factoryLayout !== 1)
    throw Error('Choose a factory with machine bays.');
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= factoryBayCount(production.units[site.id]?.expanded)
  )
    throw Error('Choose a valid bay.');
  if (production.recovery?.['building:' + site.id]?.phase === 'reserved')
    throw Error('Dismantling is pending. Complete or cancel it first.');
  const unit = unitFor(production, site.id);
  if (unit.recipeId !== undefined || unit.batches || unit.progress)
    throw Error('Factory order needs recovery.');
  return (unit.bays ??= emptyBays(unit.expanded));
}

// Check the live suit inside the transaction, even for orders placed remotely
// from the network panel. Older local anchors have no saved global position.
export function suitPosition(site: ProductionSite) {
  const foot = globalThis.scene?.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
  if (!foot) return;
  const anchor = site.globalPosition ?? site.position;
  const position = site.globalPosition ? WorldManager.toGlobal(foot.position) : foot.position;
  const dy = position.y - anchor.y;
  if (dy < -1.78 || dy > 5.6) return; // A tunnel below or the roof above the mill.
  const dx = position.x - anchor.x,
    dz = position.z - anchor.z;
  const q = site.rotation;
  const yaw = q ? Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z)) : 0;
  const c = Math.cos(yaw),
    s = Math.sin(yaw);
  return { x: dx * c - dz * s, z: dx * s + dz * c, y: dy };
}

function checkPlacement(
  site: ProductionSite,
  bays: (FactoryBay | null)[],
  index: number,
  pose: MachinePose,
  expanded: FactoryExpansion = false
) {
  const error = placementError(bays, index, pose, expanded);
  if (error) throw Error(error);
  const suit = suitPosition(site);
  if (suit && occupiesBay(index, suit.x, suit.z, pose))
    throw Error('Move clear of bay ' + (index + 1) + ' before installing this machine.');
  return { x: pose.x, z: pose.z, turn: pose.turn };
}

function checkBeltClearance(
  site: ProductionSite,
  bays: (FactoryBay | null)[],
  from: number,
  to: number
) {
  const suit = suitPosition(site);
  if (suit && suit.y <= 2.05 && onBelt(suit.x, suit.z, from, to, bays))
    throw Error('Move clear of the planned belt first.');
}

export function payConstruction(draft: ProductionDraft, cost: Record<string, number>) {
  debitConstructionMaterials(draft, cost, useMaterialStore().sources());
}

function refundFactory(draft: ProductionDraft, cost: Record<string, number>) {
  let items = draft.items;
  for (const [material, q] of Object.entries(cost)) {
    const plan = planInventoryAddition(
      items,
      productionItem(materialId(material), q),
      useInventoryStore().maxInventorySize
    );
    if (plan.added !== q) throw Error('Clear inventory space for the full refund.');
    items = plan.items;
  }
  draft.items = items;
}

// A second phase (notably dismantling) needs to read the first phase's
// reservation while the visible store still shows the last confirmed state.
const staged = new WeakMap<RoomOwner, ProductionState>();
export const useProductionStore = defineStore('production', {
  state: () => ({
    data: newProduction(),
    siteMessages: {} as Record<string, string>,
    siteGround: {} as Record<string, GroundChange | undefined>,
    ready: false,
    pending: 0,
    message: '',
  }),
  getters: { busy: (state) => state.pending > 0 },
  actions: {
    async commandState(room?: RoomOwner): Promise<ProductionState> {
      if (!room) return this.data;
      return gameSaves().withRoomOwner(room, async () => staged.get(room) ?? this.data);
    },
    async transact(
      operation: (draft: ProductionDraft) => string,
      quiet = false,
      room?: RoomOwner
    ): Promise<boolean> {
      this.pending++;
      if (!quiet) this.message = '';
      try {
        // Include publication in the owning command. An acknowledgement
        // replay can hydrate newer production before its root resolves.
        return await withSharedMutation(async (owner) => {
          const result = await useInventoryStore().productionTransaction(
            usePlayerStore().selfPlayerId || 'local_player',
            operation,
            owner
          );
          if (result.success && result.production) {
            const state = result.production;
            if (owner) staged.set(owner, state);
            afterCommit(owner, () => {
              this.data = state;
            });
          }
          if (!result.success) this.message = result.message;
          else if (!quiet)
            afterCommit(owner, () => {
              this.message = result.message;
            });
          return result.success;
        }, room);
      } catch (error) {
        this.message = error instanceof Error ? error.message : 'Production was not saved.';
        return false;
      } finally {
        this.pending--;
      }
    },
    async load(savedSites?: readonly Site[], room?: RoomOwner): Promise<boolean> {
      const player = usePlayerStore().selfPlayerId;
      const capacity = useInventoryStore().maxInventorySize;
      this.ready = await this.transact(
        (draft) => {
          if (savedSites && player) prepareSoy(draft, savedSites, player, capacity);
          for (const site of useBuildingStore().placedBuildings) {
            const unit = draft.production.units[site.id];
            if (site.blueprintId === 'replicator_01' && unit) migrateReplicatorRepeat(unit);
          }
          return flowers.recoverSpecies(draft);
        },
        undefined,
        room
      );
      return this.ready;
    },
    async surveyOre(): Promise<boolean> {
      this.message =
        'Equip a Portable Scanner and press F in the field. Saved veins remain available here.';
      return false;
    },
    async setStorageGoal(id: string, recipeId: string, depotId: string, target: number) {
      return this.transact(({ production, colony }) => {
        const bench = this.site(id),
          depot = this.site(depotId);
        if (bench.blueprintId !== 'replicator_01') throw Error('Choose a Replicator.');
        const recipe = CraftingRegistry.getById(recipeId);
        if (!recipe || !validGoalRecipe(recipeId, colony.level))
          throw Error('Choose an unlocked Replicator recipe.');
        const unit = unitFor(production, id);
        const g = unit.goal;
        if ((g?.storage || g?.remaining) && (g.recipeId !== recipeId || !g.storage))
          throw Error('Stop the current goal first.');
        checkTarget(production, bench, depot, recipe.outputItemId, target);
        unit.goal = {
          recipeId,
          batches: 1,
          remaining: 1,
          storage: { id: depot.id, target },
          routes: [],
          status: 'Checking stock',
        };
        refreshStorageGoal(production, id, unit.goal);
        return 'Storage target set.';
      });
    },
    async setProductionGoal(id: string, recipeId?: string, batches = 1) {
      return this.transact(({ production, colony }) => {
        if (this.site(id).blueprintId !== 'replicator_01') throw Error('Choose a Replicator.');
        const u = unitFor(production, id);
        if (recipeId === undefined) {
          const active = u.goal?.storage || u.goal?.remaining;
          stopGoal(production, id);
          return active ? 'Goal stopped. Running batches finish.' : 'Goal cleared.';
        }
        if (!validGoalRecipe(recipeId, colony.level))
          throw Error('Choose an unlocked Replicator recipe.');
        if (!Number.isInteger(batches) || batches < 1 || batches > 100)
          throw Error('Choose 1–100 batches.');
        if (u.goal?.remaining || u.goal?.storage) throw Error('Stop your current goal first.');
        u.goal = { recipeId, batches, remaining: batches, routes: [], status: 'Finding supplies' };
        return 'Production goal started.';
      });
    },
    async assignOre(id: string, depositId: string | null): Promise<boolean> {
      return this.transact(({ production }) => {
        const site = this.site(id);
        if (site.blueprintId !== 'excavator_01') throw new Error('Choose a Terr-C excavator.');
        const unit = unitFor(production, id);
        if (unit.mine && depositId === null) return 'Current mine plan retained.';
        if (unit.mine && (unit.mine.enabled || unit.mine.lift || unit.terrC))
          throw Error('Pause the mine, return home and remove its lift before assigning ore.');
        if (unit.mine) {
          delete unit.mine;
          delete unit.quarryPlan;
        }
        if (
          unit.drill?.item ||
          unit.drill?.travel ||
          unit.terrC?.cargo ||
          (unit.terrC && unit.terrC.phase !== 'working')
        )
          throw Error(
            'Wait for Terr-C to return and unload before changing its collection target.'
          );
        if (unit.goalDrill)
          throw Error('Stop the Replicator goal before changing this work order.');
        if (unit.borer) throw new Error('Recover TBM-1 before resuming surface excavation.');
        if (depositId === null) {
          if (unit.oreDepositId) cancelOrder(production, id);
          delete unit.drill;
          delete unit.oreDepositId;
          unit.progress = 0;
          unit.status = 'Local regolith work order saved';
          return 'Local regolith work resumed. Ore reserves and previous excavation retained.';
        }
        const row = oreTargetAt(
          terrCWorkSite(site, unit),
          production.ore,
          depositId,
          unit.oreDepositId
        );
        if (!row) throw new Error('Survey the underground deposit first.');
        if (row.state === 'exhausted')
          throw new Error('This ore reserve is exhausted. Survey a replacement vein.');
        if (row.state === 'away') throw new Error('Survey a local vein in this terrain region.');
        if (!row.assignable)
          throw new Error(
            'Place Terr-C 6–24 m beside the vein marker and within 24 m vertically. Keep its foundation clear of the deposit.'
          );
        if (unit.oreDepositId === row.deposit.id) return 'Current vein retained. Work continues.';
        cancelOrder(production, id);
        unit.oreCursor = 0;
        delete unit.drill;
        unit.oreDepositId = row.deposit.id;
        unit.progress = 0;
        unit.status = 'Ore work order saved · preparing work cycle';
        return 'Ore work order saved. Terr-C will bore access and fill its output buffer; route Terr-D to Storage.';
      });
    },
    site(id: string) {
      const site = useBuildingStore().placedBuildings.find((site) => site.id === id);
      if (this.data.recovery?.['building:' + id]?.phase === 'reserved')
        throw new Error('Dismantling is pending. Complete or cancel it first.');
      if (!site || !(PRODUCTION_BLUEPRINTS as readonly string[]).includes(site.blueprintId))
        throw new Error('Production machine unavailable.');
      return site;
    },
    canDismantle(id: string): boolean {
      const unit = this.data.units[id];
      if (goalRemovalBlock(this.data, id)) return false;
      if (
        unit?.mine ||
        unit?.terrC ||
        unit?.borer ||
        Object.values(this.data.units).some((u) => u.borer?.truckId === id)
      )
        return false;
      const inTransit = stopInUse(this.data, id);
      return (
        this.ready &&
        !this.busy &&
        !Object.values(this.data.units).some((u) => u.service?.padId === id) &&
        !inTransit &&
        !Object.values(this.data.trades ?? {}).some(
          (o) =>
            o.escrow && (o.sourceId === id || o.destinationId === id || o.shipment?.padId === id)
        ) &&
        (!unit ||
          (!unit.cargo &&
            !unit.bays?.some(Boolean) &&
            !unit.belts?.length &&
            usedCapacity(unit) === 0))
      );
    },
    async configureQuarry(id: string, plan: QuarryPlan): Promise<boolean> {
      return this.transact(({ production, colony }) => {
        if (this.site(id).blueprintId !== 'excavator_01') throw Error('Choose a Terr-C excavator.');
        const error = quarryPlanIssue(plan);
        if (error) throw Error(error);
        const unit = unitFor(production, id);
        if (unit.mine?.lift)
          throw Error('Return home, empty and remove the lift before changing this mine plan.');
        if ((plan.mine || unit.mine) && unit.terrC)
          throw Error('Return Terr-C home before changing its mine plan.');
        if (
          unit.drill?.item ||
          unit.drill?.travel ||
          unit.terrC?.cargo ||
          (unit.terrC && unit.terrC.phase !== 'working')
        )
          throw Error(
            'Wait for Terr-C to return and unload before changing its collection target.'
          );
        if (unit.goalDrill)
          throw Error('Stop the Replicator goal before changing this work order.');
        if (unit.borer) throw Error('Recover TBM-1 before resuming surface excavation.');
        if (unit.oreDepositId) cancelOrder(production, id);
        delete unit.drill;
        delete unit.oreDepositId;
        unit.quarryPlan = structuredClone(plan);
        if (plan.mine) unit.mine = { enabled: true, frontier: 0 };
        else delete unit.mine;
        unit.excavationPlan = { mode: 'quarry', yaw: plan.yaw, pitch: 0 };
        unit.progress = 0;
        unit.excavationWorkState = 'working';
        delete unit.excavationScoop;
        delete unit.excavationResourceKey;
        delete unit.excavationWorkKey;
        delete unit.excavationOrderStamp;
        unit.status = 'Planned quarry · preparing workface';
        if (colony.data.disabled[id]) {
          delete colony.data.disabled[id];
          colony.stage();
        }
        return 'Quarry started. Existing cuts, stock and depletion retained.';
      });
    },
    async configureExcavation(
      id: string,
      plan: { mode: 'quarry' | 'tunnel'; yaw: number; pitch: number }
    ): Promise<boolean> {
      return this.transact(({ production }) => {
        if (this.site(id).blueprintId !== 'excavator_01')
          throw new Error('Choose a Terr-C excavator.');
        if (
          !['quarry', 'tunnel'].includes(plan.mode) ||
          !Number.isFinite(plan.yaw) ||
          !Number.isFinite(plan.pitch)
        )
          throw new Error('Choose a valid work order.');
        const unit = unitFor(production, id);
        if (unit.mine) throw Error('Use Dig boundary to change or stop this mine plan.');
        if (
          unit.drill?.item ||
          unit.drill?.travel ||
          unit.terrC?.cargo ||
          (unit.terrC && unit.terrC.phase !== 'working')
        )
          throw Error(
            'Wait for Terr-C to return and unload before changing its collection target.'
          );
        if (unit.goalDrill)
          throw Error('Stop the Replicator goal before changing this work order.');
        if (unit.borer) throw new Error('Recover TBM-1 before resuming surface excavation.');
        if (plan.mode === 'tunnel' && !unit.oreDepositId) cancelOrder(production, id);
        unit.excavationPlan = {
          mode: plan.mode,
          yaw: ((plan.yaw % 360) + 360) % 360,
          pitch: Math.max(0, Math.min(60, plan.pitch)),
        };
        unit.excavationCursor = 0;
        delete unit.excavationScoop;
        return 'Excavation work order saved. Existing cuts and depletion retained.';
      });
    },
    async repair(id: string, parent?: RoomOwner): Promise<boolean> {
      return withSharedMutation(async (room) => {
        if (
          !hasRequiredResources(useInventoryStore().items, { 'Maintenance Kit': 1 }) &&
          !(await useMaterialStore().stage({ 'Maintenance Kit': 1 }, room))
        ) {
          this.message = useMaterialStore().message;
          return false;
        }
        return this.transact(
          (draft) => {
            this.site(id);
            const unit = unitFor(draft.production, id);
            if ((unit.condition ?? 100) >= 100)
              throw new Error('Machine condition is already full.');
            draft.items = consumeItems(draft.items, { 'Maintenance Kit': 1 });
            unit.condition = Math.min(100, (unit.condition ?? 100) + 25);
            return 'Condition restored by 25. One manufactured kit consumed.';
          },
          undefined,
          room
        );
      }, parent);
    },
    async replaceBattery(id: string, parent?: RoomOwner): Promise<boolean> {
      return withSharedMutation(async (room) => {
        if (
          !hasRequiredResources(useInventoryStore().items, { 'Power Core': 1 }) &&
          !(await useMaterialStore().stage({ 'Power Core': 1 }, room))
        ) {
          this.message = useMaterialStore().message;
          return false;
        }
        return this.transact(
          (draft) => {
            if (this.site(id).blueprintId !== 'hauler_01') throw new Error('Choose a rover.');
            const u = unitFor(draft.production, id);
            if ((u.energyWh ?? 200) >= 200) throw new Error('Battery is already full.');
            draft.items = consumeItems(draft.items, { 'Power Core': 1 });
            u.energyWh = 200;
            delete u.service;
            if (u.motion) {
              u.motion.path = [];
              u.motion.waypoint = 0;
              u.motion.phase = u.cargo ? 'to-destination' : 'to-source';
            }
            return 'Battery replaced. One Power Core consumed; cargo retained.';
          },
          undefined,
          room
        );
      }, parent);
    },
    async configureTrade(
      padId: string,
      offerId: string,
      sourceId: string,
      destinationId: string,
      repeat: boolean,
      shipment?: Shipment
    ): Promise<boolean> {
      return this.transact(({ production, colony }) => {
        if (isPioneerPadReserved(padId) || (shipment && isPioneerPadReserved(shipment.padId)))
          throw Error('Pioneer is using this landing pad. Choose a free pad.');
        const sites = useBuildingStore().placedBuildings,
          pad = sites.find((s) => s.id === padId && s.blueprintId === 'landing_pad_01'),
          origin = WorldManager.getSpatialOrigin();
        if (colony.data.flights[padId]?.waiting || colony.data.flights[padId]?.enabled)
          throw new Error('Finish or pause starter aid before scheduling paid trade.');
        if (
          !pad ||
          !tradeOffer(offerId, shipment) ||
          (shipment && !productionItemIds().includes(shipment.item))
        )
          throw new Error('Check the flight and cargo.');
        const receiver = shipment ? sites.find((s) => s.id === shipment.padId) : pad;
        if (!receiver || (shipment && !distantPad(pad, receiver, origin)))
          throw Error('Choose another landing pad beyond local storage range.');
        for (const [end, id] of [
          [pad, sourceId],
          [receiver, destinationId],
        ] as const) {
          const depot = sites.find((s) => s.id === id);
          if (
            !depot ||
            !servesDepot(end, depot, origin) ||
            [end.id, id].some((k) => production.recovery?.['building:' + k]?.phase === 'reserved')
          )
            throw new Error('Choose Storage Zones within 80 m of their pad.');
        }
        if (production.trades?.[padId]?.escrow)
          throw new Error('Recover or deliver the current manifest before changing this order.');
        const previous = production.trades?.[padId];
        (production.trades ??= {})[padId] = {
          ...newTrade(offerId, sourceId, destinationId, repeat, shipment),
          completed: previous?.completed ?? 0,
        };
        if (shipment) return 'Shipment scheduled.';
        return 'Paid trade saved. Each flight reserves a new export manifest.';
      });
    },
    async pauseTrade(id: string): Promise<boolean> {
      return this.transact(({ production, colony }) => {
        const o = production.trades?.[id];
        if (!o) throw new Error('Trade unavailable.');
        if (!o.enabled && (isPioneerPadReserved(id) || (o.shipment && isPioneerPadReserved(o.shipment.padId))))
          throw Error('Pioneer is using this landing pad.');
        if (!o.enabled && (colony.data.flights[id]?.enabled || colony.data.flights[id]?.waiting))
          throw Error('Finish or pause starter aid before resuming paid trade.');
        o.enabled = !o.enabled;
        return o.enabled ? 'Trade resumed.' : 'Trade paused. Reserved cargo retained.';
      });
    },
    async recoverTrade(id: string): Promise<boolean> {
      return this.transact((draft) => {
        const o = draft.production.trades?.[id];
        if (!o?.escrow) throw new Error('No manifest to recover.');
        if (o.shipment) {
          const source = unitFor(draft.production, o.sourceId);
          if (
            !useBuildingStore().placedBuildings.some(
              (s) => s.id === o.sourceId && s.blueprintId === 'storage_depot_01'
            ) ||
            usedCapacity(source) + o.shipment.quantity > bufferCapacity('storage_depot_01')
          )
            throw Error('Make room at the sending depot to recall this shipment.');
          const { item, quantity } = o.shipment;
          source.stock[item] = (source.stock[item] ?? 0) + quantity;
          delete o.escrow;
          o.phase = 'complete';
          o.enabled = false;
          o.elapsed = 0;
          return (o.status = 'Shipment returned to sending depot');
        }
        let items = draft.items;
        for (const [item, q] of Object.entries(o.escrow.stock)) {
          const plan = planInventoryAddition(
            items,
            productionItem(item, q),
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== q)
            throw new Error('Clear inventory space; the complete manifest remains held.');
          items = plan.items;
        }
        draft.items = items;
        if (o.escrow.kind === 'import') o.completed++;
        delete o.escrow;
        o.phase = 'complete';
        o.enabled = false;
        o.elapsed = 0;
        return 'Manifest recovered. No export refund is granted for completed imports.';
      });
    },
    async buildStarterLine(id: string, choice: FactoryStarter) {
      return this.transact((draft) => {
        const site = this.site(id);
        const bays = factorySlots(draft.production, site);
        const unit = draft.production.units[id];
        if (bays.some(Boolean) || unit.belts?.length) throw Error('Choose an empty factory floor.');
        const plan = starterLine(choice, unit.expanded, unit.residue);
        if (plan.level > draft.colony.level)
          throw Error('Requires colony level ' + plan.level + '.');
        for (const [i, bay] of plan.bays.entries()) {
          if (bay)
            checkPlacement(site, plan.bays, i, bay.pose ?? defaultPose(i), unit.expanded ?? false);
        }
        for (const belt of plan.belts) checkBeltClearance(site, plan.bays, belt.from, belt.to);
        payConstruction(draft, plan.cost);
        unit.bays = plan.bays;
        unit.belts = plan.belts;
        unit.status = 'Queued · check inputs and power';
        return 'Line installed and queued. Connect power and load the shared buffer.';
      });
    },
    async addPowerpackModule(id: string) {
      // A second click queued against the same stack must not buy another module.
      const expected = powerpackModules(this.data.units[id]);
      return this.transact((draft) => {
        const host = useBuildingStore().placedBuildings.find((s) => s.id === id);
        if (host?.blueprintId !== POWERPACK.host || draft.production.recovery?.['building:' + id])
          throw Error('Choose an available Powerpack.');
        const unit = unitFor(draft.production, id);
        const count = powerpackModules(unit);
        if (count >= POWERPACK.maxModules) throw Error('Powerpack stack is full.');
        if (count !== expected) throw Error('Powerpack stack changed. Check the module count.');
        payConstruction(draft, POWERPACK.cost);
        unit.powerpackModules = count + 1;
        unit.reserveKwh ??= 0;
        return 'Powerpack module installed.';
      });
    },
    async installBattery(id: string) {
      return this.transact((draft) => {
        const host = useBuildingStore().placedBuildings.find((s) => s.id === id);
        if (
          host?.blueprintId !== GRID_BATTERY.host ||
          draft.production.recovery?.['building:' + id]?.phase === 'reserved'
        )
          throw Error('Choose an available Power Pylon.');
        const unit = unitFor(draft.production, id);
        if (unit.reserveKwh !== undefined) throw Error('Battery already installed.');
        payConstruction(draft, GRID_BATTERY.cost);
        unit.reserveKwh = 0;
        return 'Battery installed.';
      });
    },
    async installBay(
      id: string,
      index: number,
      kind: BayKind,
      pose = defaultPose(index)
    ): Promise<boolean> {
      return this.transact((draft) => {
        const site = this.site(id);
        const bays = factorySlots(draft.production, site, index);
        if (bays[index]) throw Error('Remove the existing machine first.');
        if (!bayTypes.includes(kind)) throw Error('Choose an available machine.');
        const { cost, name } = bayCatalog[kind];
        const mount = checkPlacement(site, bays, index, pose, draft.production.units[id].expanded);
        payConstruction(draft, cost);
        bays[index] = { kind, pose: mount, batches: 0, progress: 0, status: 'Ready' };
        return `${name} installed in bay ${index + 1}.`;
      });
    },
    async moveBay(id: string, index: number, pose: MachinePose): Promise<boolean> {
      return this.transact(({ production }) => {
        const site = this.site(id);
        const bays = factorySlots(production, site, index);
        const bay = bays[index];
        if (!bay) throw Error('Install a machine first.');
        if (bay.batches || bay.progress) throw Error('Stop the order before moving this machine.');
        const unit = production.units[id];
        bay.pose = checkPlacement(site, bays, index, pose, unit.expanded);
        for (const belt of unit.belts ?? []) {
          if (belt.from === index || belt.to === index)
            checkBeltClearance(site, bays, belt.from, belt.to);
        }
        return 'Machine moved. Connected belts follow its new position.';
      });
    },
    factoryExpansionQuote(id: string) {
      const plan = quoteFactoryEarthworks(
        this.site(id), moduleCount(this.data.units[id]?.expanded) + 1
      );
      return { cost: plan.cost, fill: plan.fill, yieldQty: plan.yieldQty, issue: plan.issue, loading: plan.loading };
    },
    async expandFactory(
      id: string, expected?: number, expectedFill?: number, expectedYield?: number
    ): Promise<boolean> {
      const requested = expected ?? moduleCount(this.data.units[id]?.expanded);
      return withSharedMutation(async (room) => {
        const grading: { value?: FactoryEarthworks } = {};
        const success = await this.transact((draft) => {
          const site = this.site(id);
          const bays = factorySlots(draft.production, site);
          const suit = suitPosition(site);
          const unit = draft.production.units[id];
          if (moduleCount(unit.expanded) !== requested) throw Error('Floor changed. Review the new section before expanding again.');
          const next = requested + 1;
          if (next > MAX_FLOOR_MODULES) throw Error('Maximum floor size reached.');
          const oldEdge = 6 + floorExtension(unit.expanded);
          const newEdge = 6.8 + floorExtension(next);
          if (
            suit &&
            Math.abs(suit.x) >= oldEdge &&
            Math.abs(suit.x) <= newEdge + 0.3 &&
            Math.abs(suit.z) <= 5.85
          )
            throw Error('Move clear of the side walls before expanding the floor.');
          const origin = WorldManager.getSpatialOrigin();
          const shape = factoryFootprint(next);
          const boundary = {
            ...siteBoundary(site, draft.production, origin),
            shape,
            radius: Math.hypot(shape.width, shape.depth) / 2,
          };
          const neighbours = planningSites(
            draft.production,
            useBuildingStore().placedBuildings,
            origin
          ).filter((s) => s.id !== id);
          const conflict = structureConflicts(
            boundary,
            neighbours,
            draft.production,
            origin,
            0.3
          ).next().value;
          if (conflict) throw Error(conflict.issue);
          const corners = footprintPolygon(
            shape,
            site.position.x,
            site.position.z,
            rotationYaw(site.rotation)
          );
          if (site.foundationId) {
            const pad = useBuildingStore().placedBuildings.find((s) => s.id === site.foundationId);
            if (
              !pad ||
              corners.some(
                (p) =>
                  !foundationContains(
                    pad.foundationFootprint,
                    p.x - pad.position.x,
                    p.z - pad.position.z,
                    rotationYaw(pad.rotation)
                  )
              )
            )
              throw Error('Enlarge the supporting foundation before adding a floor section.');
          } else if (globalThis.terrainManager) {
            for (let x = -shape.width / 2; x <= shape.width / 2; x += 1) {
              for (const z of [-5.4, 0, 5.4]) {
                if (Math.abs(x) < oldEdge) continue;
                const yaw = rotationYaw(site.rotation);
                const sample = globalThis.terrainManager.sampleHeightAtEngine(
                  site.position.x + x * Math.cos(yaw) + z * Math.sin(yaw),
                  site.position.z + z * Math.cos(yaw) - x * Math.sin(yaw)
                );
                if (!sample || Math.abs(sample.y - site.position.y) > 0.8)
                  throw Error('Level the ground beside the factory before adding a floor section.');
              }
            }
          }
          const floorBox = {
            id,
            x: site.position.x,
            z: site.position.z,
            yaw: boundary.yaw,
            halfX: shape.width / 2,
            halfZ: 5.6,
            bottom: site.position.y,
            top: site.position.y + 6,
          };
          const foreignLines = allLines(draft.production).filter((l) => l.from !== id && l.to !== id);
          const barriers = obstacles(
            useBuildingStore().placedBuildings,
            foreignLines,
            undefined,
            (key) => draft.production.units[key]?.expanded ?? false
          ).filter((b) => b.id.startsWith('utility:'));
          if (barriers.some((b) => overlaps(volume(floorBox), volume(b))))
            throw Error('Reroute the nearby utility before adding a floor section.');
          if (
            roadBarriers(localRoads(draft.production.roads)).some((b) =>
              overlaps(volume(floorBox), volume(b))
            )
          )
            throw Error('Move the nearby road before adding a floor section.');
          const ground = quoteFactoryEarthworks(site, next);
          if (ground.issue) throw Error(ground.issue);
          if (
            (expectedFill !== undefined && ground.fill !== expectedFill) ||
            (expectedYield !== undefined && ground.yieldQty !== expectedYield)
          ) throw Error('Ground changed. Review the leveling cost and return before expanding.');
          payConstruction(draft, ground.cost);
          grading.value = ground;
          unit.expanded = next === 1 ? true : next;
          while (bays.length < factoryBayCount(unit.expanded)) bays.push(null);
          return 'Floor expanded. ' + bays.length + ' machine slots available.';
        }, false, room);
        const ground = grading.value;
        if (success && ground) {
          ground.flatten?.(room);
          if (ground.yieldQty) {
            const site = this.site(id);
            await WorldDropService.grantOrDropRegolith({
              scene: globalThis.scene ?? null,
              playerId: usePlayerStore().selfPlayerId || 'local_player',
              quantity: ground.yieldQty,
              aroundPosition: new Vector3(site.position.x, site.position.y, site.position.z),
              footprintRadius: ground.radius,
            }, room);
          }
        }
        return success;
      });
    },
    async connectBelt(id: string, from: number, to: number, item: string): Promise<boolean> {
      return this.transact((draft) => {
        const site = this.site(id);
        const bays = factorySlots(draft.production, site);
        const belts = (draft.production.units[id].belts ??= []);
        const error = beltError(bays, belts, from, to, item);
        if (error) throw Error(error);
        checkBeltClearance(site, bays, from, to);
        payConstruction(draft, BELT_COST);
        const belt = { from, to, item };
        belts.push(belt);
        resizeJunctions(belts, belt);
        return 'Belt connected.';
      });
    },
    async removeBelt(id: string, from: number, to: number, item: string): Promise<boolean> {
      return this.transact((draft) => {
        factorySlots(draft.production, this.site(id));
        const unit = draft.production.units[id];
        const belts = unit.belts ?? [];
        const index = belts.findIndex((b) => b.from === from && b.to === to && b.item === item);
        if (index === -1) throw Error('Choose an installed belt.');
        refundFactory(draft, BELT_COST);
        releaseBelt(unit, belts[index]);
        const [removed] = belts.splice(index, 1);
        resizeJunctions(belts, removed);
        return 'Belt refunded. Unused material returned to the factory buffer.';
      });
    },
    async tuneBelt(
      id: string,
      key: string,
      side: JunctionSide,
      value: FactoryShare | null
    ): Promise<boolean> {
      return this.transact(({ production }) => {
        factorySlots(production, this.site(id));
        tuneJunction(production.units[id].belts ?? [], key, side, value);
        return 'Factory routing saved.';
      });
    },
    async setBayPower(id: string, index: number, enabled: boolean): Promise<boolean> {
      return this.transact(({ production }) => {
        const bay = factorySlots(production, this.site(id), index)[index];
        if (!bay || typeof enabled !== 'boolean') throw Error('Choose an installed machine.');
        bay.off = !enabled;
        bay.status = enabled ? (bay.batches ? 'Queued' : 'Ready') : 'Powered off';
        return enabled ? 'Machine powered on.' : 'Machine powered off.';
      });
    },
    async setBeltPower(
      id: string,
      from: number,
      to: number,
      item: string,
      enabled: boolean
    ): Promise<boolean> {
      return this.transact(({ production }) => {
        factorySlots(production, this.site(id));
        const belt = production.units[id].belts?.find(
          (b) => b.from === from && b.to === to && b.item === item
        );
        if (!belt || typeof enabled !== 'boolean') throw Error('Choose an installed belt.');
        belt.off = !enabled;
        return enabled ? 'Belt powered on.' : 'Belt powered off.';
      });
    },
    async orderBay(id: string, index: number, recipeId: string, batches: number): Promise<boolean> {
      return this.transact(({ production, colony }) => {
        const bay = factorySlots(production, this.site(id), index)[index];
        if (!bay) throw Error('Install a machine in this bay first.');
        if (!Number.isInteger(batches) || batches < 0 || batches > 100)
          throw Error('Choose 0–100 batches.');
        if (!batches) {
          delete bay.upcoming;
          bay.batches = bay.progress = 0;
          bay.status = 'Stopped';
          return 'Order stopped. Buffered stock retained.';
        }
        if (bay.batches) throw Error('Stop the current order first.');
        const recipe = CraftingRegistry.getById(recipeId);
        if (batches && recipe?.retired) throw Error(recipe.retired);
        if (!recipeFitsBay(recipe, bay.kind))
          throw Error('Choose a recipe supported by this machine.');
        if (recipe.level && recipe.level > colony.level)
          throw Error('Requires colony level ' + recipe.level + '.');
        if (!recipeFitsBelts(recipe, index, production.units[id].belts ?? []))
          throw Error('Disconnect incompatible belts before choosing this recipe.');
        bay.recipeId = recipe.id;
        bay.batches = batches;
        bay.progress = 0;
        bay.status = 'Queued';
        return `Bay ${index + 1} queued. Load ingredients into the factory buffer.`;
      });
    },
    async removeBay(id: string, index: number): Promise<boolean> {
      return this.transact((draft) => {
        const bays = factorySlots(draft.production, this.site(id), index);
        const bay = bays[index];
        if (!bay) throw Error('This bay is already empty.');
        if (bay.batches || bay.progress)
          throw Error('Stop the order before removing this machine.');
        const { cost, name } = bayCatalog[bay.kind];
        if (draft.production.units[id].belts?.some((b) => b.from === index || b.to === index))
          throw Error('Disconnect attached belts before removing this machine.');
        refundFactory(draft, cost);
        bays[index] = null;
        return `${name} removed. All installation materials returned to inventory.`;
      });
    },
    supplyPlan(cost: Record<string, number>, draft?: ProductionDraft, siteId?: string) {
      const stock = useMaterialStore(),
        colony = draft?.colony ?? useColonyStore();
      const center = stock.center(),
        origin = stock.spatialOrigin();
      const sites = useBuildingStore().placedBuildings.filter(
        (s) => storageDistance(worldPosition(s, origin), center, origin) <= 80
      );
      const state = draft?.production ?? this.data;
      const sources = stock.sources();
      const available = materialCounts(draft?.items ?? useInventoryStore().items, state, sources);
      const plan = planProcessorOrders(
        cost,
        available,
        state,
        sites,
        colony.level,
        colony.data.disabled,
        draft?.polarSpent ?? useInventoryStore().polarSpent,
        siteId
      );
      const goal = normalizedMaterialCost(cost);
      const area = sites.map((s) => s.id);
      const stores = sources
        .filter(
          (s) => area.includes(s.id) && state.recovery?.['building:' + s.id]?.phase !== 'reserved'
        )
        .map((s) => s.id);
      const transport = deliveryView(state, sites, goal);
      const jobs = plan.steps.map(({ id, recipeId }) => ({ id, recipeId }));
      const rover = sites.some((s) => eligibleHauler(state, s, colony.data.disabled));
      const candidate = { area, stores, cost: goal, jobs, pack: {} };
      const hasBelt = state.lines?.some((l) => buildBelt(transport.request ?? candidate, l));
      const canHaul =
        !!hasBelt ||
        (rover && !!(stores.length || plan.sources.length || (plan.collect.length && jobs.length)));
      const storageFull =
        stores.length > 0 &&
        stores.every((id) => usedCapacity(state.units[id]) >= bufferCapacity('storage_depot_01'));
      return { ...plan, ...transport, area, stores, goal, jobs, rover, canHaul, storageFull };
    },
    worksitePlan(site: ConstructionOrder, draft?: ProductionDraft) {
      const state = draft?.production ?? this.data;
      const id = orderId(site);
      const cost = Object.fromEntries(
        Object.entries(outstanding(site, state)).map(([item, n]) => [productionItem(item).name, n])
      );
      const plan = this.supplyPlan(cost, draft, id);
      const delivery = deliveryView(state, useBuildingStore().placedBuildings, site.required, id);
      return { ...plan, ...delivery };
    },
    async prioritize(id: string, before?: string, after = false) {
      return this.transact(({ production }) => {
        moveOrder(production, id, before, after);
        return 'Construction order saved.';
      });
    },
    async planRun(input: LineDraft, displayed?: ConveyorSurvey) {
      const id = 'site_link_' + makeRunId();
      const { kind, from, to, item, auto, fast, reserve } = input;
      const line = {
        kind,
        from,
        to,
        item,
        auto,
        fast,
        reserve,
        fromPort: input.fromPort,
        toPort: input.toPort,
        bends: input.bends.map(({ x, y, z }) => ({ x, y, z })),
      };
      return (await this.supplyWorksite(id, line, undefined, displayed)) ? id : undefined;
    },
    async supplyWorksite(
      id: string,
      initial?: Worksite | LineDraft,
      repair?: GroundRepair,
      displayed?: ConveyorSurvey
    ) {
      const survey = (state: ProductionState, line: LineDraft) => {
        const origin = WorldManager.getSpatialOrigin();
        const sites = planningSites(state, useBuildingStore().placedBuildings, origin);
        const q = quoteLine(line, sites, allLines(state), '', liveConveyorContext(state, origin));
        return { sites, q, path: q.deck, length: q.length, cost: q.cost };
      };
      const accepted =
        initial && !('building' in initial) && explicitConveyor(initial)
          ? surveySignature(displayed ?? survey(this.data, initial))
          : undefined;
      const ok = await this.transact((draft) => {
        const state = draft.production;
        if (initial) {
          if (workAt(state, id)) throw Error('Site already planned.');
          if ('building' in initial) {
            if (initial.building.id !== id) throw Error('Site changed.');
            (state.worksites ??= {})[id] = initial;
          } else {
            if (networkSpan(state, initial))
              throw Error('Build this junction connection directly.');
            const current = survey(state, initial);
            const { sites, q } = current;
            if (accepted && surveySignature(current) !== accepted)
              throw Error('Survey changed. Check the route again.');
            const unavailable =
              initial.kind === 'belt' && conveyorAvailability(state, initial, sites);
            if (unavailable) throw Error(unavailable);
            if (q.issue) throw Error(q.issue);
            const autoIssue = newAutoBeltIssue(initial, sites);
            if (autoIssue) throw Error(autoIssue);
            if (
              [initial.from, initial.to].some(
                (s) => state.recovery?.['building:' + s]?.phase === 'reserved'
              )
            )
              throw Error('Port being dismantled.');
            const line = {
              ...initial,
              id,
              sections: q.sections,
              surveyLength: explicitConveyor(initial) ? q.length : undefined,
              progress: 0,
              paused: false,
            };
            if (!validLine(line, productionItemIds())) throw Error('Check the line settings.');
            (state.lineSites ??= {})[id] = {
              line,
              required: normalizedMaterialCost(q.cost),
              delivered: {},
            };
          }
          moveOrder(state, id);
        }
        const site = workAt(state, id);
        if (!site || site.sealing) throw Error('Site changed.');
        if (repair) {
          if (initial || !('building' in site) || dockInUse(state, id))
            throw Error('Wait for deliveries to finish.');
          reviseGround(site, repair);
          if (repair.action === 'level') return 'Leveling at ground height.';
          if (repair.action === 'supply') {
            const extra = repair.shown.extra;
            payConstruction(draft, { regolith: extra });
            site.delivered.regolith = (site.delivered.regolith ?? 0) + extra;
            finishBuildFreight(state, useBuildingStore().placedBuildings);
            return 'Fill delivered. Leveling ground.';
          }
          // A queued top-up uses the ordinary freight plan and existing site ID.
        }
        const plan = this.worksitePlan(site, draft);
        if (plan.canScheduleSite && plan.planned.length) enqueueSupply(state, plan.planned);
        const request = {
          siteId: id,
          area: [...plan.area, id],
          stores: plan.stores,
          cost: site.required,
          jobs: plan.jobs,
          pack: {},
        };
        const pack = materialCounts(draft.items, state, []);
        const deposits = planBuildStaging(
          state,
          request,
          pack,
          plan.rover,
          outstanding(site, state)
        );
        for (const { depot, item, quantity } of deposits) {
          debitConstructionMaterials(draft, { [item]: quantity }, []);
          const storage = unitFor(state, depot);
          storage.stock[item] = (storage.stock[item] ?? 0) + quantity;
        }
        startBuildFreight(
          state,
          useBuildingStore().placedBuildings,
          request,
          draft.colony.data.disabled
        );
        return plan.issues[0] ?? 'Site queued.';
      });
      if (ok && repair) {
        delete this.siteGround[id];
        delete this.siteMessages[id];
      }
      return ok;
    },
    async deliverWorksite(id: string, inventoryOnly = false) {
      return this.transact((draft) => {
        const state = draft.production,
          site = workAt(state, id);
        if (!site || site.sealing) throw Error('Site changed.');
        const sources = inventoryOnly ? [] : useMaterialStore().sources();
        const delivery = worksiteDelivery(site, state, draft.items, sources);
        let moved = 0;
        for (const { item, send: q } of delivery) {
          if (q <= 0) continue;
          debitConstructionMaterials(draft, { [item]: q }, sources);
          site.delivered[item] = (site.delivered[item] ?? 0) + q;
          moved += q;
        }
        if (!moved) throw Error('No loose materials to deliver.');
        commissionLines(state, useBuildingStore().placedBuildings, WorldManager.getSpatialOrigin());
        finishBuildFreight(state, useBuildingStore().placedBuildings);
        return 'Delivered ' + moved;
      });
    },
    async cancelWorksite(id: string) {
      const ok = await this.transact((draft) => {
        const state = draft.production,
          site = workAt(state, id);
        if (!site || site.sealing) throw Error('Construction already finishing.');
        if (dockInUse(state, id)) throw Error('Let the truck unload first.');
        if (dependsOn(state, id)) throw Error('Remove planned connections first.');
        refundFactory(draft, site.delivered);
        delete state.lineSites?.[id];
        delete state.worksites?.[id];
        finishBuildFreight(state, useBuildingStore().placedBuildings);
        return 'Site removed. Delivered stock returned to pack.';
      });
      if (ok) useBuildingStore().retireConstruction(id);
      return ok;
    },
    async queueSupply(cost: Record<string, number>, auto = true) {
      return this.transact((draft) => {
        const plan = this.supplyPlan(cost, draft);
        if (plan.issues.length) throw Error(plan.issues[0]);
        const state = draft.production;
        if (plan.planned.length) enqueueSupply(state, plan.planned);
        else if (!auto || !plan.canHaul || plan.request) throw Error('No new batches needed.');
        if (auto && plan.canHaul) {
          const sites = useBuildingStore().placedBuildings;
          const jobs = plan.jobs;
          const pack = materialCounts(draft.items, state, []);
          // Stage only personal inputs missing from the delivery network.
          // Never create a virtual pickup at the player or bypass a belt.
          const request = { area: plan.area, stores: plan.stores, cost: plan.goal, jobs, pack: {} };
          for (const { depot, item, quantity } of planBuildStaging(
            state,
            request,
            pack,
            plan.rover
          )) {
            debitConstructionMaterials(draft, { [item]: quantity }, []);
            const storage = unitFor(state, depot);
            storage.stock[item] = (storage.stock[item] ?? 0) + quantity;
            pack[item] -= quantity;
          }
          startBuildFreight(state, sites, request, draft.colony.data.disabled);
          refreshBuildStock(state, pack, useMaterialStore().sources());
        }
        return 'Production queued.';
      });
    },
    async stopBuildHaul(cost: Record<string, number>) {
      return this.transact(({ production }) => {
        const goal = normalizedMaterialCost(cost);
        production.buildFreight = production.buildFreight?.filter(
          (d) => d.siteId || !sameCost(d.cost, goal)
        );
        finishBuildFreight(production, useBuildingStore().placedBuildings);
        return 'Hauling stopped. Loaded trucks finish delivery.';
      });
    },
    async loadSupply(cost: Record<string, number>, step: SupplyStep) {
      return this.transact((draft) => {
        const current = this.supplyPlan(cost, draft).steps.find(
          (s) =>
            s.stage === 'running' &&
            s.id === step.id &&
            s.index === step.index &&
            s.recipeId === step.recipeId
        );
        if (
          !current ||
          !Object.keys(current.load).length ||
          JSON.stringify(current.load) !== JSON.stringify(step.load)
        )
          throw Error('Inputs changed. Check the updated load.');
        payConstruction(draft, current.load);
        const unit = unitFor(draft.production, current.id);
        for (const [id, q] of Object.entries(current.load))
          unit.stock[id] = (unit.stock[id] ?? 0) + q;
        return 'Ingredients loaded.';
      });
    },
    async configureRefinery(
      id: string,
      changes: Partial<RefinerySettings>,
      job?: { goal: Metal; batches: number }
    ) {
      return this.transact(({ production }) => {
        if (this.site(id).blueprintId !== 'refinery_01') throw Error('Choose a Refinery.');
        const unit = unitFor(production, id);
        unit.refinery = { ...(unit.refinery ?? starterRefinery), ...changes };
        if (!validAutomation(unit)) throw Error('Check the Refinery settings.');
        releaseIdleOrder(unit);
        if (job) {
          if (
            !metals.includes(job.goal) ||
            !Number.isInteger(job.batches) ||
            job.batches < 1 ||
            job.batches > 100
          )
            throw Error('Choose a metal and 1–100 batches.');
          const recipeId = refiningRecipe(job.goal, unit.stock, unit.refinery.allowRegolith);
          enqueueSupply(production, [
            { id, index: -1, stage: 'planned', recipeId, batches: job.batches },
          ]);
          return 'Added to the Refinery queue.';
        }
        // Don't show the previous recipe's shortage until the next simulation tick.
        if (!unit.batches) unit.status = unit.refinery.auto ? 'Checking inputs' : 'Ready';
        return unit.progress ? 'Current batch will finish first.' : 'Refinery updated.';
      });
    },
    async setRepeatRecipe(id: string, recipeId?: string) {
      return this.transact(({ production, colony }) => {
        if (this.site(id).blueprintId !== 'replicator_01') throw Error('Choose a Replicator.');
        const unit = unitFor(production, id);
        migrateReplicatorRepeat(unit);
        const recipe = recipeId && CraftingRegistry.getById(recipeId);
        if (
          recipeId !== undefined &&
          (!recipe ||
            recipe.retired ||
            recipe.requiresFactory ||
            recipe.poweredOnly ||
            (recipe.level ?? 1) > colony.level)
        )
          throw Error('Choose an unlocked fabrication recipe.');
        releaseIdleOrder(unit);
        if (!recipe) {
          delete unit.repeatRecipe;
          return 'Repeat off. Any running batch will finish.';
        }
        if (!unit.batches) unit.skipBlocked ??= true;
        unit.repeatRecipe = recipe.id;
        return 'Repeats when the queue is empty: ' + recipe.name;
      });
    },
    async editOrder(id: string, stamp: string, index: number, edit: QueueEdit) {
      return this.transact(({ production }) => {
        if (!['replicator_01', 'refinery_01'].includes(this.site(id).blueprintId))
          throw Error('Choose a Replicator.');
        const unit = unitFor(production, id);
        if (this.site(id).blueprintId === 'replicator_01') migrateReplicatorRepeat(unit);
        editProcessorOrder(unit, stamp, index, edit);
        return 'Queue updated.';
      });
    },
    async configureProcessor(
      id: string,
      recipeId: string,
      order: number | 'continuous',
      mode: 'replace' | 'append' | boolean = 'replace'
    ): Promise<boolean> {
      return this.transact(({ production, colony }) => {
        const site: ProductionSite = this.site(id);
        if (site.factoryLayout === 1 || production.units[id]?.bays)
          throw Error('Choose a factory bay to place this order.');
        const batches = order === 'continuous' ? 1 : order;
        const recipe = CraftingRegistry.getById(recipeId);
        const selected = recipe;
        if (batches && isRefineryRecipe(recipeId) && site.blueprintId !== 'industrial_factory_01')
          throw Error('Choose Iron, Silicon or Aluminium at a Refinery.');
        if (
          batches &&
          (selected?.poweredOnly || selected?.requiresFactory) &&
          !isRefineryRecipe(recipeId)
        )
          throw Error('Requires a powered industrial factory bay.');
        const retired = CraftingRegistry.getById(recipeId)?.retired;
        if (batches && retired) throw Error(retired);
        const level = CraftingRegistry.getById(recipeId)?.level;
        if (batches && level && level > colony.level)
          throw new Error('Requires colony level ' + level + '.');
        if (
          !['industrial_factory_01', 'replicator_01'].includes(site.blueprintId) ||
          !recipe ||
          !Number.isInteger(batches) ||
          batches < 0 ||
          batches > 100
        )
          throw new Error('Choose a recipe and 0–100 batches.');
        if (batches && !recipeFitsProcessor(recipe, site.blueprintId))
          throw Error('Choose a recipe supported by this machine.');
        const unit = unitFor(production, id);
        if (site.blueprintId === 'replicator_01') migrateReplicatorRepeat(unit);
        if (mode === true && (unit.batches || unit.progress))
          throw new Error('Finish the current order first.');
        releaseIdleOrder(unit);
        if (site.blueprintId === 'replicator_01' && batches && !unit.batches)
          unit.skipBlocked ??= true;
        if (mode === 'append') {
          if (!batches || order === 'continuous' || site.blueprintId !== 'replicator_01')
            throw Error('Choose a Replicator and 1–100 batches.');
          enqueueSupply(production, [{ id, index: -1, stage: 'planned', recipeId, batches }]);
          return 'Added to the Replicator queue.';
        }
        if (batches && unit.upcoming?.length)
          throw Error('Stop the queued orders before changing recipes.');
        delete unit.upcoming;
        delete unit.queueSlot;
        delete unit.automatic;
        delete unit.supplyFor;
        unit.recipeId = recipeId;
        unit.batches = batches;
        delete unit.continuous;
        if (site.blueprintId === 'replicator_01') {
          if (order === 'continuous') {
            unit.repeatRecipe = recipeId;
            unit.automatic = true;
          } else delete unit.repeatRecipe;
        } else if (order === 'continuous') unit.continuous = true;
        unit.progress = 0;
        return batches
          ? 'Order saved. Load its ingredients into the buffer.'
          : 'Order stopped. Buffered stock retained.';
      });
    },
    async configureRoute(
      id: string,
      sourceId: string,
      destinationId: string,
      itemId: string
    ): Promise<boolean> {
      return this.transact(({ production }) => {
        if (
          this.site(id).blueprintId !== 'hauler_01' ||
          sourceId === destinationId ||
          !productionItemIds().includes(itemId)
        )
          throw new Error('Choose two different endpoints and a resource.');
        if (
          !bufferCapacity(this.site(sourceId).blueprintId) ||
          !bufferCapacity(this.site(destinationId).blueprintId)
        )
          throw new Error('Choose endpoints with item buffers.');
        if (servesMeals(this.site(sourceId).blueprintId))
          throw new Error('Meal stock is for residents. Choose another pickup.');
        const mismatch = bufferMismatch(this.site(destinationId).blueprintId, itemId);
        if (mismatch) throw new Error(mismatch);
        const unit = unitFor(production, id);
        setManualFreight(unit, { sourceId, destinationId, itemId });
        releaseBoreTruck(production, id);
        return 'Route saved. Cargo moves while this rover is enabled and its battery has charge.';
      });
    },
    async clearRoute(id: string): Promise<boolean> {
      return this.transact(({ production }) => {
        if (this.site(id).blueprintId !== 'hauler_01') throw new Error('Choose a Terr-D hauler.');
        if (
          production.quarries?.orders.some((order) => order.routes.some((r) => r.truckId === id)) ||
          production.quarryFreight?.some((job) => job.truckId === id && job.phase !== 'delivered')
        )
          throw new Error('Cancel the quarry order or finish the freight handoff first.');
        const unit = unitFor(production, id);
        if (unit.service) throw new Error('Finish the service trip first.');
        setManualFreight(unit);
        return 'Route cleared. Truck parking.';
      });
    },
    async setAutopilot(id: string, enabled: boolean): Promise<boolean> {
      return this.transact(({ production }) => {
        if (this.site(id).blueprintId !== 'hauler_01') throw new Error('Choose a Terr-D hauler.');
        const unit = unitFor(production, id);
        const message = switchAutopilot(unit, enabled);
        if (enabled) delete unit.goalOptOut;
        else unit.goalOptOut = true;
        if (enabled) releaseBoreTruck(production, id);
        return message;
      });
    },
    async containDome(id: string, contained: boolean) {
      return this.transact(({ production }) => {
        const h = production.biology?.beds[id];
        if (this.site(id).blueprintId !== DOME || !h || h.health === 0)
          throw Error('Choose a living dome.');
        h.contained = contained;
        return contained ? 'Side expansion paused.' : 'Side buds can expand on clear ground.';
      });
    },
    managePlants(id: string, action: flowers.PlantAction) {
      return this.transact((draft) => {
        const message = flowers.managePlants(draft, id, action);
        if (action.kind === 'pot') soy.reserveSpecialtyCups(draft, id);
        return message;
      });
    },
    sowSoy(id: string) {
      return this.transact((draft) => soy.sowSoy(draft, id));
    },
    setSoyAuto(id: string, on: boolean) {
      return this.transact(({ production }) => {
        soy.garden(production, id).auto = on;
        return on ? 'Auto-sow on.' : 'Auto-sow off.';
      });
    },
    packSoyFood(id: string) {
      return this.transfer(id, 'food', 1, 'withdraw');
    },
    collectSoy(id: string) {
      return this.transact((draft) => soy.collectSoy(draft, id));
    },
    issuePioneer(id: string, kind: Pioneer) {
      return this.transact((draft) => flowers.issuePioneer(draft, id, kind));
    },
    spraySeeds(id: string, stackId: string) {
      return this.transact((draft) => flowers.spraySeeds(draft, id, stackId));
    },
    waterStand(id: string) {
      return this.transact((draft) => flowers.waterStand(draft, id));
    },
    harvestStand(id: string, plantId: number) {
      return this.transact((draft) => flowers.tendStand(draft, id, plantId, 'seed'));
    },
    clearStand(id: string, plantId: number) {
      return this.transact((draft) => flowers.tendStand(draft, id, plantId, 'clear'));
    },
    pickOutdoorFruit(id: string, plantId: number) {
      return this.transact((draft) => flowers.tendStand(draft, id, plantId, 'fruit'));
    },
    spliceSeeds(id: string, aStackId: string, bStackId: string, dials: Dials = {}, name = '') {
      return this.transact((draft) =>
        flowers.spliceSeeds(draft, id, aStackId, bStackId, dials, name)
      );
    },
    renameSpecies(id: string, key: string, name: string) {
      return this.transact((draft) => flowers.renameSpecies(draft, id, key, name));
    },
    studyFlowers(id: string) {
      return this.transact((draft) => flowers.studyFlowers(draft, id));
    },
    harvestFlower(id: string, index: number) {
      return this.transact((draft) => flowers.harvestFlower(draft, id, index));
    },
    plantFlower(id: string, index: number, stackId: string) {
      return this.transact((draft) => flowers.plantFlower(draft, id, index, stackId));
    },
    async manageGarden(id: string, action: GardenAction) {
      return this.transact(({ production }) => {
        if (
          this.site(id).blueprintId !== DOME ||
          !production.biology ||
          !useMachineStore().isMachineEnabled(id)
        )
          throw Error('Select an active living dome.');
        return manageGarden(production.biology, id, action);
      });
    },
    async collectCulture(id: string, item: 'mycelium_culture' | 'dome_spore') {
      return this.transact((draft) => {
        const site = this.site(id);
        const b = draft.production.biology;
        if (!b || !useMachineStore().isMachineEnabled(id)) throw Error('Enable the station first.');
        const sample = productionItem(item);
        if (site.blueprintId === DOME && item === 'dome_spore') {
          sample.lineage = pickSpore(b, id);
        } else if (site.blueprintId === LAB) {
          if (b.research < (item === 'dome_spore' ? 42 : 18)) throw Error('Research incomplete.');
          const stock = unitFor(draft.production, id).stock;
          if (stock[item]) stock[item]--;
          else {
            if (
              !researchers(draft.colony.data).length ||
              useMachineStore().powerGridStats.efficiency < 1
            )
              throw Error('Restore power and staff the lab.');
            if (stock.soil) stock.soil--;
            else draft.items = consumeItems(draft.items, { Soil: 1 });
          }
        } else throw Error('Choose a research center or mature dome.');
        const plan = planInventoryAddition(
          draft.items,
          sample,
          useInventoryStore().maxInventorySize
        );
        if (!plan.added) throw Error('Clear an inventory slot for the sample.');
        draft.items = plan.items;
        return sample.name + ' collected. Plant from inventory or the build menu.';
      });
    },
    async transfer(
      id: string,
      itemId: string,
      quantity: number,
      direction: 'deposit' | 'withdraw',
      stillValid?: (draft: ProductionDraft) => boolean,
      sourceStackId?: string
    ): Promise<boolean> {
      return this.transact((draft) => {
        // A belt or another job may have changed the offered quick action while queued.
        if (stillValid && !stillValid(draft))
          throw new Error('Stock or target changed. Try again.');
        const site = this.site(id),
          unit = unitFor(draft.production, id);
        if (unit.motion?.bore)
          throw new Error('Recall Terr-D to the surface before transferring items.');
        if (
          !productionItemIds().includes(itemId) ||
          !Number.isInteger(quantity) ||
          quantity < 1 ||
          quantity > 240
        )
          throw new Error('Choose 1–240 items.');
        if (direction === 'deposit') {
          const mismatch = bufferMismatch(site.blueprintId, itemId);
          if (mismatch) throw new Error(mismatch);
          if (
            site.blueprintId === METHANE_GENERATOR.host &&
            generatorRoom(unit.stock, itemId) < quantity
          )
            throw new Error('Not enough room in this gas tank.');
          if (site.blueprintId === DOME && draft.production.biology?.beds[id]?.health === 0)
            throw Error('This dome has died. Withdraw its remaining supplies.');
          if (usedCapacity(unit) + quantity > bufferCapacity(site.blueprintId))
            throw new Error('Machine buffer full.');
          if (
            organicRoom(site.blueprintId, unit.stock, itemId, bufferCapacity(site.blueprintId)) <
            quantity
          )
            throw new Error('Keep room for the other ingredient.');
          if (itemId === 'dome_spore' && draft.items.some((i) => i.id === itemId && i.lineage))
            throw Error('Plant inherited spores directly to preserve their traits.');
          const available = draft.items
            .filter(
              (item) => item.id === itemId && (!sourceStackId || item.stackId === sourceStackId)
            )
            .reduce((n, item) => n + item.quantity, 0);
          if (available < quantity) throw new Error('Not enough items in your inventory.');
          if (itemId === 'food') transferFood(draft, unit, quantity, true);
          let remaining = quantity;
          for (const item of draft.items) {
            if (item.id !== itemId || (sourceStackId && item.stackId !== sourceStackId)) continue;
            const take = Math.min(remaining, item.quantity);
            item.quantity -= take;
            remaining -= take;
          }
          draft.items = draft.items.filter((item) => item.quantity > 0);
          unit.stock[itemId] = (unit.stock[itemId] ?? 0) + quantity;
        } else {
          const cargo =
            site.blueprintId === 'hauler_01' && unit.cargo?.itemId === itemId
              ? unit.cargo
              : undefined;
          if (
            cargo?.borerId &&
            (!unit.boreRecall ||
              unit.motion?.path.length ||
              unit.motion?.speed ||
              unit.motion?.angularVelocity)
          )
            throw new Error('Wait for delivery or recall Terr-D and stop on the surface.');
          if (cargo && onFreightRoad(unit))
            throw new Error('Recover cargo after the truck exits the road.');
          if ((cargo?.quantity ?? unit.stock[itemId] ?? 0) < quantity)
            throw new Error('Not enough stock in this buffer.');
          if (
            itemId === 'food' &&
            !cargo &&
            !draft.colony.data.disabled[id] &&
            unit.stock.food - quantity < mealReservations(id, draft.colony.data.residents)
          )
            throw new Error('Food reserved for arriving residents.');
          const plan = planInventoryAddition(
            draft.items,
            productionItem(itemId, quantity),
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== quantity)
            throw new Error('Inventory full. Stock remains in the machine.');
          if (itemId === 'food') transferFood(draft, cargo || unit, quantity, false);
          draft.items = plan.items;
          if (cargo) {
            cargo.quantity -= quantity;
            if (!cargo.quantity) {
              delete unit.cargo;
              const rig = cargo.borerId && draft.production.units[cargo.borerId]?.borer;
              if (rig) finishBoreRecall(unit, rig);
              finishAutoDelivery(unit);
            }
          } else unit.stock[itemId] -= quantity;
        }
        return direction === 'deposit' ? 'Items loaded.' : 'Items collected.';
      });
    },
    async tick(
      navigation?: (state: ProductionState) => ProductionNavigation,
      irrigation?: ReadonlyMap<string, Circuit> | 'colony',
      room?: RoomOwner
    ): Promise<string[]> {
      if (!this.ready || this.busy) return [];
      let publishTick: ReturnType<typeof stageTick> | undefined;
      const owner = useColonyStore();
      const sites = useBuildingStore().placedBuildings;
      if (
        irrigation !== 'colony' &&
        !sites.some(
          (site) =>
            (PRODUCTION_BLUEPRINTS as readonly string[]).includes(site.blueprintId) ||
            !!AutomationRegistry.get(site.blueprintId)
        ) &&
        !Object.keys(this.data.biology?.stands ?? {}).length &&
        !this.data.biology?.forest &&
        !Object.values(this.data.biology?.wild ?? {}).some((c) => c.mat || c.plant) &&
        !Object.keys(this.data.biology?.planters ?? {}).length &&
        !Object.values(this.data.soy ?? {}).some((tray) => tray.planted) &&
        !Object.keys(this.data.lineSites ?? {}).length &&
        !Object.keys(this.data.trades ?? {}).length &&
        !hasGridBattery(this.data, sites) &&
        !this.data.surveyEquipment &&
        !owner.data.refineryDraws
      )
        return [];
      const machines = useMachineStore();
      // Keep the same weather as this step's irrigation, before the transaction awaits.
      const factors = machines.renewableFactors;
      const lightTargets = machines.growLightTargets;
      const scheduledOff = machines.scheduledOff;
      let dispatchId: string | undefined;
      let ground: ProductionNavigation | undefined;
      const session = operator.value;
      const simulate = (draft: ProductionDraft, sites = useBuildingStore().placedBuildings) =>
        runDuringActiveHours(draft.colony.data, scheduledOff, () => {
          const colony = draft.colony;
          const state = draft.production;
          agePack(draft, useInventoryStore().maxInventorySize);
          if (irrigation === 'colony') ageReserve(draft, sites);
          ground = navigation?.(state);
          const driving = pilotedExcavator.value;
          if (ground && driving) ground = { ...ground, drivingId: driving };
          // The operator can aim or enter the cab while IndexedDB is opening.
          // Hold the rig immediately, even if the next stroke arrived mid-tick.
          const current = operator.value;
          if (ground && current)
            ground = {
              ...ground,
              control: { id: current.id, shot: session === current ? current.shot : undefined },
            };
          const held = driving ?? operator.value?.id;
          if (draft.production.buildFreight) {
            const materials = useMaterialStore();
            extendConstructionNetwork(
              draft.production,
              sites,
              materials.spatialOrigin(),
              colony.level,
              colony.data.disabled,
              materials.useStorage
            );
            refreshBuildStock(
              draft.production,
              materialCounts(draft.items, draft.production, []),
              materials.sources()
            );
          }
          const energy = dispatchFactoryEnergy(
            draft.production,
            sites,
            colony.data.disabled,
            factors,
            lightTargets
          );
          const efficiency = energy.gridEfficiency;
          settleRefineryDraw(state, sites, colony);
          const routes =
            irrigation === 'colony' ||
            (state.soy && !irrigation) ||
            state.lines?.some((l) => l.kind === 'pipe' && l.item === 'water')
              ? routeIrrigation(
                  state.lines ?? [],
                  efficiency,
                  energy?.siteEfficiency,
                  colony,
                  state
                )
              : new Map<string, Circuit>();
          const basePower = productionPower(colony.data.disabled, efficiency, energy);
          const foot =
            globalThis.scene?.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId)
              ?.position ?? null;
          const charge = chargeSurveyAtStations(
            draft.production,
            draft.items,
            sites,
            basePower,
            foot
          );
          advanceFieldScouts(draft.production, draft.items, colony, foot);
          advanceProduction(
            draft.production,
            sites,
            (site) =>
              driving === site.id || colony.data.disabled[site.id]
                ? 0
                : Math.max(0, basePower(site) - (charge.get(site.id) ?? 0) / 5),
            draft.polarSpent,
            ground,
            colony.flightTime,
            colony.level,
            efficiency,
            energy,
            colony.data,
            refineryWater(
              draft.production,
              sites,
              colony,
              basePower,
              irrigation && irrigation !== 'colony' ? irrigation : routes
            ),
            (id) => atClimateTarget(colony.data.atmosphere, id)
          );
          if (state.soy)
            soy.growSoy(draft, sites, irrigation && irrigation !== 'colony' ? irrigation : routes);
          if (ground && state.quarries)
            dispatchId = advanceQuarryOrders(state, {
              sites: toRaw(sites),
              disabled: held ? { ...colony.data.disabled, [held]: true } : colony.data.disabled,
              powered: efficiency > 0,
              navigation: ground,
            });
          // A live second uses one owned view for power, irrigation, the
          // refinery reservation, colony debits and production receipts.
          if (irrigation === 'colony') {
            const net =
              energy.generatedKw + energy.dischargingKw - (energy.demandKw + energy.chargingKw);
            const surplus = Math.abs(net) < 1e-8 ? 0 : net;
            publishTick = stageTick(
              owner,
              colony,
              sites,
              routes,
              efficiency,
              surplus,
              state,
              energy.generationKw,
              energy.siteEfficiency,
              basePower
            );
          }
          if (colony.data.refineryDraws?.id === state.refineryReceipt && colony.data.refineryDraws)
            colony.stage({ refineryDraws: null });
          return '';
        });
      const advanced = await this.transact(
        (draft) => {
          const currentSites = useBuildingStore().placedBuildings;
          const step = (active: typeof currentSites) => {
            // Retire only active quarries, after room admission has hydrated sites.
            retireQuarries(draft.colony, commissionQuarries(draft.production, active));
            return simulate(draft, active);
          };
          return sharedActive()
            ? withSharedActivity(
                draft, currentSites, sharedStatus.activity, WorldManager.getSpatialOrigin(),
                active => step(active as typeof currentSites)
              )
            : step(currentSites);
        },
        true,
        room
      );
      if (session?.shot && session === operator.value && ground?.control) {
        const unit = (await this.commandState(room)).units[session.id];
        const result = ground.control.result;
        if (
          !advanced ||
          (result && !result.pending) ||
          (unit?.status &&
            /^(Paused|Output buffer full|Deposit exhausted|Ore reserve exhausted)/.test(
              unit.status
            ))
        )
          afterCommit(room, () => {
            if (operator.value !== session) return;
            operator.value = {
              id: session.id,
              tool: session.tool,
              result: advanced
                ? (result ?? { status: unit?.status ?? 'Tool stopped' })
                : { status: 'Stroke not saved · try again' },
            };
          });
      }
      const changed = advanced && publishTick ? publishTick.changed : [];
      if (advanced && publishTick) {
        if (room && changed.length)
          await useBuildingStore().saveIrrigation(changed, room, publishTick.planned);
        afterCommit(room, publishTick);
      }
      if (!advanced && irrigation === 'colony')
        owner.message = 'Colony save failed. Clock paused. Check storage and retry.';
      if (advanced && dispatchId && ground)
        await useQuarryStore().dispatch(dispatchId, true, ground, room);
      if (advanced && (await this.commandState(room)).biology)
        await useBuildingStore().spreadDomes((id) => machines.isMachineEnabled(id), room);
      return changed;
    },
  },
});
