import { isPioneerPadReserved } from '@/models/starship/LandingPads';
import type { RoomOwner } from '@/services/saves';
import { ageStores, moveFood, syncFood, validAges, type Pantry, type PackFood } from './Freshness';
import {
  advanceTerrCLocal,
  holdTerrCOutput,
  terrCWorkSite,
  validTerrCLocal,
  type TerrCLocal,
} from './TerrCLocal';
import {
  METHANE_GENERATOR,
  generatorRoom,
  methaneStatus,
} from '@/models/machines/MethaneGenerator';
import { advanceDigester, DIGESTER, nutrientReceivers } from './Digester';
import { validSoyTray, type SoyTray } from '../biology/Soy';
import { quarryPlanIssue, type QuarryPlan } from '@/models/terrain/QuarryPlan';
import {
  validMineState,
  mineAtDepth,
  mineRouteLength,
  type MineState,
} from '@/models/terrain/MinePath';
import { advanceMineLift, advanceMineWork } from './TerrCMine';
import { recoverSoil, validResidue, type Residue } from './RegolithRecovery';
import { factoryRewardUnits } from '@/models/PassiveExperience';
import { planGoals, finishGoalBatch, validateGoal } from './ProductionGoals';
import { goalIncoming, manualGoalLimit, settleGoalDelivery, unreservedSpace } from './GoalFreight';
import { advanceDrill, drillApproaches, validDrill, type OreDrill } from './OreDrill';
import { chartAt, projectTerrain, unprojectTerrain } from '@/models/terrain/PlanetTopology';
import { registerSavedGeology } from '@/models/terrain/GeologyRegistration';
import { advanceOreTarget, ORE_CYCLE_SECONDS } from './OreTargets';
import {
  advanceBoreFreight,
  BORE_SERVICE_WH,
  finishBoreRecall,
  validBoreFreight,
} from './BoreFreight';
import { prepareProcessor, validAutomation, type RefinerySettings } from './Refinery';
import { validBorer, type BorerState } from './Borer';
import { recordEmission, validEmissions, type EmissionLedger } from './EmissionLedger';
import {
  BACKHOE_CYCLE_SECONDS,
  backhoeOrderStamp,
  validBackhoeScoop,
  type BackhoeScoop,
} from '@/models/terrain/BackhoeWorkPlan';
import {
  advanceAtmosphere,
  validAtmosphericLedger,
  type AtmosphericLedger,
} from './AtmosphericProcessing';
import {
  BATCH_WEAR,
  cycleSeconds,
  PRODUCTION_CYCLE_SECONDS,
  validQueueSlot,
  selectReadyOrder,
  scheduleOrders,
} from './ProcessorQueue';
import {
  workAt,
  commissionLines,
  validLineSites,
  type LineSite,
  constructionPorts,
  workRadius,
  validWorksites,
  type Worksite,
} from './Worksite';
import { finishBuildFreight, validBuildFreight, type BuildFreight } from './BuildFreight';
import { validUpcoming, type SupplyOrder } from './FactoryBays';
import { allocateLoads } from './FactoryJunctions';
import type { Operate, ToolSession } from './ToolControl';
import { organicRoom } from './OrganicInlet';
import { servesMeals, advanceIndustry, PLANET_INDUSTRY, planetIndustry, bufferMismatch } from './PlanetIndustry';
import { validQuarryOrders, type QuarryOrders } from './QuarryOrders';
import { bill } from '@/models/building/BuildObject';
import { validRoads, type RoadNetwork } from '@/models/building/RoadNetwork';
import { validTransitPlans, type RoutePlan } from '@/models/building/TransitPlan';
import type { FloorPlan } from '@/models/building/FloorPlan';
import {
  advanceBiology,
  bioStations,
  splitGround,
  validBiosphere,
  type Biosphere,
  type Lineage,
} from '../biology/Biosphere';
import type { Population } from '@/services/Residents';
import {
  GRID_BATTERY,
  validMeter,
  type FactoryMeter,
  type FactoryAllocation,
} from './FactoryEnergy';
import { validPowerpack } from './Powerpack';
import {
  advanceFactoryBelts,
  outputPaths,
  bufferCapacity,
  internalStock,
  loadInlets,
  stockSize,
  storeOutput,
  usedCapacity,
} from './FactoryFlow';
import {
  emptyBays,
  recipeFitsBay,
  ingredientId,
  validBays,
  type FactoryBay,
  type FactoryBelt,
} from './FactoryBays';
import { isExcavation, type ExcavationState } from '@/models/terrain/ExcavationState';
import {
  validOreState,
  newOreState,
  type OreState,
  type OreItemId,
} from '@/models/terrain/UndergroundOre';
import { validNetwork, type ConveyorNode, type ConveyorParcel } from './ConveyorNetwork';
import { advanceTransfers } from './TransferFlow';
import { validLine, type SiteLine } from '@/models/building/SitePlan';
import { validRecovery, type RecoveryClaim } from './Recovery';
import {
  advanceRoverService,
  conditionFactor,
  wear,
  SERVICE_POWER_KW,
  REPAIR_SECONDS,
  type ServiceVehicle,
  type ServicePad,
} from './ServiceJobs';
import { distantPad, servesDepot } from './TradeRoutes';
import { advanceTrade, validTrade, type TradeOrder } from './Trade';
import { validWaterCredit, type WaterCredit } from './UtilityTransfers';
import {
  CraftingRegistry,
  isRefineryRecipe,
  recipeOutputs,
  createCraftedItem,
  recipeFitsProcessor,
  type CraftableItemId,
} from '@/models/building/CraftingRecipe';
import { WaterIce, FrozenCO2 } from '@/models/inventory/items';
import type { IInventoryItem } from '@/models/inventory/InventoryItem';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import {
  advanceHaulJob,
  brakeGroundMotion,
  parkGroundMotion,
  validGroundMotionDynamics,
  type CargoPort,
} from './HaulJob';
import { regionalDistance, worldPosition, type Point2 } from './Spatial';
import {
  activeFreight,
  assignFreight,
  finishAutoDelivery,
  onFreightRoad,
  validFreightOrder,
  type FreightOrder,
} from './FreightOrders';
import { freightDispatch, freightKey, gardenCargo } from './FreightDispatch';
import { haulDock, haulDrive } from './HaulEnvironment';
import {
  advanceQuarryFreight,
  recordQuarryDelivery,
  validQuarryFreight,
  type QuarryHandoff,
} from './QuarryFreight';
import { planDockRoute, ROVER_DRIVE, type GroundEnvironment } from './GroundNavigation';
import { polarDepositAt, polarSurfaceAt } from '@/models/terrain/PolarBiome';
import { REGOLITH_CELL_CAPACITY, LEGACY_REGOLITH_CELL_CAPACITY } from './ResourceBudgets';

function deferPickup(unit: ProductionUnit, reason: string) {
  const route = activeFreight(unit);
  if (!route) return;
  const message = 'Autopilot · ' + reason + ' · will retry';
  (unit.blockedJobs ??= []).push({ key: freightKey(route), reason: message, ticks: 15 });
  assignFreight(unit);
  unit.dispatchReason = unit.status = message;
}

export interface ProductionSite {
  irrigatedLitres?: number;
  upgradeLevel?: number;
  legacyCapAnchor?: {
    referenceOrigin?: { x: number; z: number };
    position: { x: number; y: number; z: number };
    globalPosition: { x: number; y: number; z: number };
  };

  parentDomeId?: string;
  floorPlan?: FloorPlan;
  lineage?: Lineage;
  /** Absent on existing single-processor factories. */
  factoryLayout?: 1;
  id: string;
  blueprintId: string;
  position: { x: number; y: number; z: number };
  globalPosition?: { x: number; y: number; z: number };
  foundationId?: string;
  rotation?: { x: number; y: number; z: number; w: number };
}
export interface ExcavationWorkResult {
  /** Transient worker wait: keep the completed powered cycle, no output or wear. */
  pending?: boolean;
  scoop?: BackhoeScoop;
  resourceKey?: string;
  itemReady: boolean;
  worked: boolean;
  status: string;
  phase?: 'working' | 'blocked' | 'complete';
  key?: string;
}

export interface ProductionNavigation {
  bore?: (id: string, state: ProductionState, rig: BorerState, power: number) => boolean;
  engineOrigin: Point2;
  ground: GroundEnvironment;
  drivingId?: string;
  control?: ToolSession;
  operate?: Operate;
  pinQuarry?: (point: Point2, room?: RoomOwner) => Promise<void>;
  /** Runtime terrain work is committed with the output; pure simulations can omit it. */
  excavate?: (site: ProductionSite, state: ProductionState) => boolean | ExcavationWorkResult;
  /** Terrain-backed live simulations move the rig to the shaft and home. */
  mobileDrill?: true;
  localRigGround?: (height: number) => GroundEnvironment;
  minePoint?: (plan: QuarryPlan, distance: number) => import('./Spatial').WorldPoint;
  rigClear?: (point: import('./Spatial').WorldPoint, height: number) => boolean;
  mineLiftClear?: (site: ProductionSite, state: ProductionState) => string;
  extendMineLift?: (
    site: ProductionSite,
    state: ProductionState,
    from: number,
    to: number
  ) => { ready: boolean; pending?: boolean; status: string };
  mineOre?: (
    site: ProductionSite,
    state: ProductionState
  ) => { itemId?: OreItemId; status: string; pending?: boolean };
}
export interface ProductionUnit extends ServiceVehicle, FreightOrder {
  mine?: MineState;
  /** Unused powered extractor throughput accumulated for a connected refinery. */
  waterExtractionCredit?: number;
  borer?: BorerState;
  atmosphere?: AtmosphericLedger;
  upcoming?: SupplyOrder[];
  queueSlot?: number;
  skipBlocked?: boolean;
  repeatRecipe?: string;
  goal?: import('./GoalRoutes').ProductionGoal;
  /** One borrowed automatic cycle. Explicit orders always win between cycles. */
  supplyFor?: string;
  goalDrill?: { owner: string; deposit?: string; cursor?: number; held?: boolean };
  refinery?: RefinerySettings;
  residue?: Residue;
  /** Present on commissioned Powerpacks. Pylon add-on banks omit this field. */
  powerpackModules?: number;
  /** Stored charge of a Powerpack or installed pylon bank. */
  reserveKwh?: number;
  automatic?: true;
  bays?: (FactoryBay | null)[];
  expanded?: boolean | number;
  meter?: FactoryMeter;
  belts?: FactoryBelt[];
  foodAges?: Record<string, number>;
  stock: Record<string, number>;
  /** Durable collection evidence remains after transport empties the buffer. */
  produced?: Record<string, number>;
  recipeId?: string;
  // Keep one outstanding batch for belts and hauler reservations. Only
  // stand-alone processors have a repeat setting, never individual bays.
  continuous?: true;
  batches: number;
  progress: number;
  status?: string;
  excavationPlan?: { mode: 'quarry' | 'tunnel'; yaw: number; pitch: number };
  excavationScoop?: BackhoeScoop;
  quarryPlan?: QuarryPlan;
  excavationResourceKey?: string;
  excavationWorkState?: 'working' | 'blocked' | 'complete';
  excavationWorkKey?: string;
  excavationOrderStamp?: string;
  excavationCursor?: number;
  oreDepositId?: string;
  oreCursor?: number;
  drill?: OreDrill;
  terrC?: TerrCLocal;
  oreCursorFrame?: 'raster' | 'north' | 'south';
  oreCursors?: Partial<Record<'raster' | 'north' | 'south', number>>;
  maintenanceTarget?: string;
  maintenanceProgress?: number;
  /** Unspent powered seconds paid for by the last delivery. */
  planetSeconds?: number;
  /** Remaining runtime of the generator's already-paid charge. */
  burnSeconds?: number;
}
import { validSurveyEquipment, type SurveyEquipmentState } from '../terrain/SurveyEquipment';

export interface ProductionState {
  emissions?: EmissionLedger;
  surveyEquipment?: SurveyEquipmentState;
  buildFreight?: BuildFreight[];
  lineSites?: Record<string, LineSite>;
  worksites?: Record<string, Worksite>;
  biology?: Biosphere;
  /** Absent until the first migration of a pre-soy colony. */
  pantryFood?: Pantry;
  packFood?: Record<string, PackFood>;
  soy?: Record<string, SoyTray>;
  soyKits?: Record<string, boolean>;
  version: 1;
  lines?: SiteLine[];
  conveyorJunctions?: ConveyorNode[];
  conveyorParcels?: ConveyorParcel[];
  conveyorShares?: Record<string, number>;
  transitPlans?: RoutePlan[];
  roads?: RoadNetwork;
  excavation?: ExcavationState;
  ore?: OreState;
  units: Record<string, ProductionUnit>;
  groundSpent: Record<string, number>;
  groundCapacity?: Record<string, number>;
  groundAliases?: Record<string, string>;
  capReferenceVersion?: 2;
  completed: Record<string, number>;
  /** Weighted new factory work; committed with each paid batch. */
  factoryExperienceUnits?: number;
  /** Lifetime spent dry-ice canisters by machine. Kept when a buffer is emptied. */
  ventedCoolant?: Record<string, number>;
  /** Lifetime powered seconds by site. Climate receipts are committed separately. */
  planetCycles?: Record<string, number>;
  hauled: number;
  quarryFreight?: QuarryHandoff[];
  quarries?: QuarryOrders;
  flightDeck?: { fuel: number; dispatch: boolean; flights: number; lastFlight?: string };
  supplyClaims?: Record<string, boolean>;
  waterCredits?: Record<string, WaterCredit>;
  // Derived by the worker on every read and write. Never authoritative.
  waterSummary?: { pending: string[]; applied: boolean };
  refineryReceipt?: string;
  trades?: Record<string, TradeOrder>;
  recovery?: Record<string, RecoveryClaim>;
}
export function newProduction(): ProductionState {
  return { version: 1, units: {}, groundSpent: {}, groundCapacity: {}, completed: {}, hauled: 0 };
}

export const PRODUCTION_BLUEPRINTS = [
  ...bioStations,
  ...PLANET_INDUSTRY.map((s) => s.id),
  'industrial_factory_01',
  'replicator_01',
  'refinery_01',
  'excavator_01',
  'hauler_01',
  'restaurant_01',
  'grocery_01',
  'freezer_01',
  'digester_01',
  'hydroponics_01',
  'storage_depot_01',
  'polar_harvester_01',
  'rover_pad_01',
  'moxie_01',
  'sabatier_01',
  METHANE_GENERATOR.host,
] as const;
export function productionItemIds(): string[] {
  return [...new Set([
    'survey_scout',
    'regolith',
    'soil',
    'soy_seed',
    'food',
    'spoiled_food',
    'enriched_soil',
    'biomass',
    'mycelium_culture',
    'dome_spore',
    'iron_ore',
    'silica_ore',
    ...new Set(CraftingRegistry.getAllRecipes().flatMap((r) => Object.keys(recipeOutputs(r)))),
    'water_ice',
    'frozen_co2',
  ])];
}
function constructProductionItem(id: string, quantity: number): IInventoryItem {
  if (id === 'water_ice') return new WaterIce(quantity).serialize();
  if (id === 'frozen_co2') return new FrozenCO2(quantity).serialize();
  return createCraftedItem(id as CraftableItemId, quantity);
}
export function productionItem(id: string, quantity = 1): IInventoryItem {
  if (id !== 'water_ice' && id !== 'frozen_co2' && !productionItemIds().includes(id))
    throw new Error('Unsupported production item.');
  return constructProductionItem(id, quantity);
}
/** Resolve against one fresh registry snapshot, retaining ID/name precedence.
 * Construction here uses IDs from that snapshot, avoiding a registry scan for
 * every candidate. No cache can outlive a registered or edited recipe.
 */
export function resolveProductionMaterial(name: string): string | undefined {
  const key = name.toLowerCase();
  return productionItemIds().find(
    (id) => id.toLowerCase() === key || constructProductionItem(id, 1).name.toLowerCase() === key
  );
}
export { stockSize, usedCapacity, bufferCapacity } from './FactoryFlow';
export function unitFor(state: ProductionState, id: string): ProductionUnit {
  return (state.units[id] ??= { stock: {}, batches: 0, progress: 0 });
}

/** Convert old repeating Replicator orders to the shared queue representation.
 * An existing repeat selection wins; the in-flight batch and queued jobs stay intact. */
export function migrateReplicatorRepeat(unit: ProductionUnit) {
  if (!unit.continuous) return;
  delete unit.continuous;
  const recipe = unit.recipeId && CraftingRegistry.getById(unit.recipeId);
  if (!recipe || recipe.retired || recipe.requiresFactory || recipe.poweredOnly) return;
  unit.repeatRecipe ??= recipe.id;
  unit.automatic = true;
}
export { PRODUCTION_CYCLE_SECONDS } from './ProcessorQueue';
export function recipeInputs(recipeId: string, batches = 1): Record<string, number> {
  const recipe = CraftingRegistry.getById(recipeId);
  if (!recipe) throw new Error('Unknown production recipe.');
  if (recipe.retired) return {};
  return Object.fromEntries(
    Object.entries(bill(recipe, batches)).map(([name, quantity]) => {
      const id = ingredientId(name);
      if (!productionItemIds().includes(id)) throw new Error(`No production source for ${name}.`);
      return [id, quantity];
    })
  );
}
export function groundDeposit(
  site: ProductionSite,
  spent: Record<string, number>,
  capacities: Record<string, number> = {},
  aliases: Record<string, string> = {}
) {
  const point = site.globalPosition ?? site.position;
  let key = `regolith-v1:${Math.floor(point.x / 12)}:${Math.floor(point.z / 12)}`;
  const visited = new Set<string>();
  while (aliases[key] && !visited.has(key)) {
    visited.add(key);
    key = aliases[key];
  }
  const capacity =
    capacities[key] ??
    (Object.hasOwn(spent, key) ? LEGACY_REGOLITH_CELL_CAPACITY : REGOLITH_CELL_CAPACITY);
  return { key, capacity, left: Math.max(0, capacity - (spent[key] ?? 0)) };
}
// Shared by legacy processors and industrial lines. A bay reserves its
// inputs in the tick-local snapshot. Real stock changes only on completion.
function advanceOrder(
  state: ProductionState,
  unit: ProductionUnit,
  order: Pick<FactoryBay, 'recipeId' | 'batches' | 'progress' | 'status' | 'received' | 'upcoming'>,
  available: Record<string, number> | undefined,
  capacity: number,
  colonyLevel: number,
  efficiency: number,
  site: ProductionSite,
  index?: number,
  factoryPowered = false
) {
  if (!order.recipeId || !order.batches) {
    order.status =
      order === unit && unit.goal?.storage ? 'Monitoring storage' : 'Select recipe and batches';
    return;
  }
  if (order === unit && unit.queueSlot === -1) {
    order.status = 'Orders paused';
    return;
  }
  const recipe = CraftingRegistry.getById(order.recipeId);
  if (!recipe) {
    order.status = 'Recipe unavailable';
    return;
  }
  if (recipe.retired) {
    order.status = recipe.retired;
    return;
  }
  if (
    (recipe.poweredOnly || recipe.requiresFactory) &&
    !factoryPowered &&
    !isRefineryRecipe(recipe.id)
  ) {
    order.status = 'Requires a powered industrial factory bay';
    return;
  }
  if (
    index === undefined
      ? !recipeFitsProcessor(recipe, site.blueprintId) &&
        !(site.blueprintId === 'replicator_01' && isRefineryRecipe(recipe.id))
      : !recipeFitsBay(recipe, unit.bays?.[index]?.kind)
  ) {
    order.status = 'Recipe requires different machinery';
    order.progress = 0;
    return;
  }
  if (recipe.level && colonyLevel < recipe.level) {
    order.status = 'Requires colony level ' + recipe.level;
    return;
  }
  // A wired ingredient comes exclusively from its inlet. An order must
  // never silently draw the same item from the shared stock instead.
  const inputs = Object.entries(recipeInputs(recipe.id)).map(([id, quantity]) => ({
    id,
    quantity,
    linked: unit.belts?.some((b) => b.to === index && b.item === id),
  }));
  for (const { id, quantity, linked } of inputs) {
    const stock = linked ? order.received : (available ?? unit.stock);
    if ((stock?.[id] ?? 0) < quantity) {
      order.status = linked ? 'Waiting for belt delivery' : 'Waiting for ingredients';
      if (order !== unit) order.progress = 0;
      return;
    }
  }
  const recovery = recoverSoil(recipe.id, unit.residue);
  const outputs = Object.entries(recovery?.outputs ?? recipeOutputs(recipe)).map(
    ([id, quantity]) => ({
      id,
      quantity,
      paths: index === undefined ? undefined : outputPaths(unit, index, id),
    })
  );
  if (outputs.some((o) => o.paths && !o.paths.length)) {
    order.status = 'Waiting for output belt';
    return;
  }
  const removed = inputs.reduce((sum, q) => sum + q.quantity, 0);
  if (usedCapacity(unit) - removed + outputs.reduce((n, o) => n + o.quantity, 0) > capacity) {
    order.status = 'Output buffer full';
    return;
  }
  if (available)
    for (const { id, quantity, linked } of inputs) if (!linked) available[id] -= quantity;
  order.progress += efficiency;
  order.status = 'Processing';
  if (order.progress + 1e-9 < cycleSeconds(recipe.id)) return;
  if (recovery) unit.residue = recovery.residue;
  for (const { id, quantity, linked } of inputs) {
    if (linked && order.received) {
      order.received[id] -= quantity;
      if (!order.received[id]) delete order.received[id];
    } else unit.stock[id] -= quantity;
    if (id === 'frozen_co2') {
      const spent = (state.ventedCoolant ??= {});
      spent[site.id] = (spent[site.id] ?? 0) + quantity;
    }
  }
  for (const { id, quantity, paths } of outputs) {
    if (paths) {
      for (const [belt, count] of allocateLoads(paths, 'split', quantity, () => quantity))
        belt.cargo = { quantity: count, progress: 0 };
    } else storeOutput(unit, id, quantity);
  }
  wear(unit, BATCH_WEAR * (cycleSeconds(recipe.id) / PRODUCTION_CYCLE_SECONDS));
  state.completed[recipe.id] = (state.completed[recipe.id] ?? 0) + 1;
  if (site.blueprintId === 'industrial_factory_01' && site.factoryLayout === 1) {
    const next = (state.factoryExperienceUnits ?? 0) + factoryRewardUnits(recipe.tier);
    if (!Number.isSafeInteger(next))
      throw new Error('Factory experience ledger requires recovery.');
    state.factoryExperienceUnits = next;
  }
  if (order === unit && unit.supplyFor) finishGoalBatch(unit, recipe.id);
  if (index !== undefined || !unit.continuous) order.batches--;
  if (order === unit) delete unit.automatic;
  order.progress = 0;
  order.status = order.batches ? 'Processing' : 'Batch order complete';
  if (!order.batches && order.upcoming?.length) {
    if (order === unit) {
      scheduleOrders(unit, order.upcoming);
      return;
    }
    const next = order.upcoming.shift();
    if (next) {
      order.recipeId = next.recipeId;
      order.batches = next.batches;
      order.status = 'Queued';
    }
    if (!order.upcoming.length) delete order.upcoming;
  }
}

/** One active simulation second. Every change is committed together by the inventory transaction. */
export function advanceProduction(
  state: ProductionState,
  sites: readonly ProductionSite[],
  power: (site: ProductionSite) => number,
  polar: Record<string, number>,
  navigation?: ProductionNavigation,
  flightSeconds?: number,
  colonyLevel = 1,
  gridEfficiency = 1,
  energy?: FactoryAllocation,
  population?: Population,
  drawWater?: (site: ProductionSite, unit: ProductionUnit) => void,
  atTarget?: (blueprintId: string) => boolean
): void {
  ageStores(state, sites, power);
  finishBuildFreight(state, sites);
  const docks = constructionPorts(state, sites);
  // Migrate positions only. Cargo, energy and finite resource counters are never replenished.
  if (navigation?.ground.frame)
    for (const site of sites) {
      const backup = site.legacyCapAnchor;
      if (!backup) continue;
      const oldOrigin = {
          x: backup.globalPosition.x - backup.position.x,
          z: backup.globalPosition.z - backup.position.z,
        },
        chart = chartAt(oldOrigin),
        plane = projectTerrain(oldOrigin, chart);
      const motion = state.units[site.id]?.motion;
      const reference = backup.referenceOrigin ?? oldOrigin,
        target = projectTerrain(reference, chart);
      if (
        motion &&
        (motion.surfaceFrameVersion !== 2 || (!state.capReferenceVersion && backup.referenceOrigin))
      ) {
        const wasGeographic = motion.surfaceFrameVersion === 2;
        const convert = (p: { x: number; y: number; z: number }) => {
          const previous = wasGeographic ? projectTerrain(p, chart) : null;
          const legacy = previous
            ? { x: oldOrigin.x + previous.x - plane.x, z: oldOrigin.z + previous.z - plane.z }
            : p;
          return {
            ...unprojectTerrain(
              { x: target.x + legacy.x - reference.x, z: target.z + legacy.z - reference.z },
              chart
            ),
            y: p.y,
          };
        };
        motion.position = convert(motion.position);
        motion.path = motion.path.map(convert);
        motion.surfaceFrameVersion = 2;
      }
      if (site.blueprintId === 'excavator_01' && site.globalPosition) {
        const oldKey = groundDeposit(
          { ...site, globalPosition: backup.globalPosition },
          state.groundSpent,
          state.groundCapacity,
          state.groundAliases
        ).key;
        const key = groundDeposit(
          site,
          state.groundSpent,
          state.groundCapacity,
          state.groundAliases
        ).key;
        if (key !== oldKey) (state.groundAliases ??= {})[key] ??= oldKey;
      }
    }
  if (navigation?.ground.frame) state.capReferenceVersion = 2;
  const live = new Map([...sites, ...docks].map((s) => [s.id, s]));
  // Claim local inlet stock before an external belt or an earlier-sorted
  // rover can pick it up. Paused machines retain existing loads only.
  for (const site of sites) {
    const u = state.units[site.id];
    if (
      site.factoryLayout === 1 &&
      u?.belts?.length &&
      power(site) > 0 &&
      state.recovery?.['building:' + site.id]?.phase !== 'reserved'
    )
      loadInlets(u, colonyLevel, site.id, energy);
  }
  const origin = navigation?.engineOrigin ?? { x: 0, z: 0 };
  planGoals(state, sites, power, origin, colonyLevel);
  advanceTransfers(state, live, power, gridEfficiency, energy, atTarget);
  advanceQuarryFreight(state, live);
  advanceBiology(state, sites, power, origin, population, nutrientReceivers(state, sites));
  const pads: ServicePad[] = sites
    .filter(
      (s) =>
        s.blueprintId === 'rover_pad_01' &&
        state.recovery?.['building:' + s.id]?.phase !== 'reserved'
    )
    .map((s) => ({
      id: s.id,
      position: worldPosition(s, origin),
      radius: BuildRegistry.getById(s.blueprintId)?.footprintRadius ?? 3.2,
      stock: unitFor(state, s.id).stock,
      enabled: power(s) > 0,
    }));
  const serviceBudgets = Object.fromEntries(
    pads.map((p) => [
      p.id,
      ((SERVICE_POWER_KW * 1000) / 3600) * Math.max(0, Math.min(1, power(live.get(p.id)!))),
    ])
  );
  for (let site of [...sites].sort(
    (a, b) =>
      Number(a.blueprintId === 'rover_pad_01') - Number(b.blueprintId === 'rover_pad_01') ||
      a.id.localeCompare(b.id)
  )) {
    if (
      !(PRODUCTION_BLUEPRINTS as readonly string[]).includes(site.blueprintId) ||
      bioStations.includes(site.blueprintId)
    )
      continue;
    if (state.recovery?.['building:' + site.id]?.phase === 'reserved') continue;
    const unit = unitFor(state, site.id);
    if (site.blueprintId === 'replicator_01') migrateReplicatorRepeat(unit);
    if (site.blueprintId === METHANE_GENERATOR.host) {
      unit.status = power(site) ? methaneStatus(unit) : 'Paused';
      continue;
    }
    if (site.blueprintId === 'hydroponics_01') continue;
    if (['restaurant_01', 'grocery_01', 'freezer_01'].includes(site.blueprintId)) {
      unit.status = site.blueprintId === 'freezer_01'
        ? power(site) >= 1 ? 'Frozen' : 'Thawing'
        : !power(site) ? 'Offline' : unit.stock.food ? 'Stocked' : 'Need food';
      continue;
    }
    if (site.blueprintId === 'storage_depot_01') {
      unit.status =
        usedCapacity(unit) >= bufferCapacity(site.blueprintId) ? 'Storage full' : 'Storage ready';
      continue;
    }
    if (site.blueprintId === 'industrial_factory_01' && site.factoryLayout === 1) {
      // A marked factory never runs a stale top-level processor order.
      if (unit.recipeId !== undefined || unit.batches || unit.progress) {
        unit.status = 'Factory order needs recovery';
        continue;
      }
      unit.bays ??= emptyBays(unit.expanded);
    } else if (unit.bays) {
      unit.status = 'Factory layout needs recovery';
      continue;
    }
    let efficiency = Math.max(0, Math.min(1, power(site))) * conditionFactor(unit.condition);
    const manualMine = navigation?.drivingId === site.id || navigation?.control?.id === site.id;
    if (unit.mine && manualMine) unit.mine.enabled = false;
    if (unit.mine) efficiency = advanceMineLift(site, state, unit, navigation, efficiency);
    if (unit.mine) unit.mine.workRate = efficiency;
    if (unit.mine?.enabled && !unit.terrC && navigation?.drivingId !== site.id)
      advanceMineWork(site, state, unit, navigation, live, efficiency);
    if (site.blueprintId === 'excavator_01' && unit.terrC) {
      if (!efficiency) {
        unit.status = 'Restore power to Terr-C';
        continue;
      }
      if (navigation?.drivingId === site.id) continue;
      const trip = advanceTerrCLocal(
        site,
        state,
        unit,
        navigation,
        live,
        efficiency,
        bufferCapacity('excavator_01')
      );
      if (trip.unloaded) storeOutput(unit, trip.unloaded, 1);
      for (const [item, n] of Object.entries(trip.unloadedItems ?? {})) storeOutput(unit, item, n);
      if (trip.busy) continue;
      if (unit.mine) {
        if (!unit.mine.enabled && !manualMine) {
          unit.status = mineAtDepth(unit.quarryPlan, unit.mine)
            ? 'Planned depth reached · extend the mine to continue'
            : 'Mine paused';
          continue;
        }
        if (advanceMineWork(site, state, unit, navigation, live, efficiency)) continue;
      }
      site = terrCWorkSite(site, unit, navigation?.engineOrigin ?? origin);
    }
    if (unit.mine && !unit.mine.enabled && !unit.terrC) {
      unit.status = unit.mine.lift?.parcels.length ? 'Lift delivering to home' : 'Mine paused';
      continue;
    }

    // The powered launch dock lends its motor to TBM-1. Never run a
    // surface backhoe cycle in parallel or pay out both kinds of excavation.
    if (site.blueprintId === 'excavator_01' && unit.borer) {
      if (navigation?.bore?.(site.id, state, unit.borer, efficiency)) wear(unit, 100 / 720);
      unit.status = navigation?.bore ? unit.borer.status : 'TBM-1 · waiting for terrain';
      continue;
    }
    if (!efficiency) {
      if (unit.motion) {
        if (navigation && !unit.motion.bore) {
          const before = unit.motion.odometer + (unit.motion.turnOdometer ?? 0);
          brakeGroundMotion(unit.motion, 1, {
            ...navigation.ground,
            roads: state.roads ?? navigation.ground.roads,
          });
          const work = unit.motion.odometer + (unit.motion.turnOdometer ?? 0) - before;
          unit.energyWh = Math.max(
            0,
            (unit.energyWh ?? 200) - (work * 2000) / (3600 * ROVER_DRIVE.speed)
          );
          wear(unit, work / 50);
        } else parkGroundMotion(unit.motion);
      }
      unit.status = 'Paused · standby or no power';
      for (const bay of unit.bays ?? []) if (bay?.batches) bay.status = unit.status;
      continue;
    }
    if (site.blueprintId === DIGESTER) {
      advanceDigester(unit, efficiency);
      continue;
    }
    if (
      advanceAtmosphere(unit, site.blueprintId, efficiency, (event) =>
        recordEmission(state, site, event)
      )
    )
      continue;
    const industry = planetIndustry(site.blueprintId);
    if (industry) {
      advanceIndustry(state, site.id, industry, unit, efficiency, !!atTarget?.(industry.id));
      continue;
    }
    if (site.blueprintId === 'rover_pad_01') {
      const center = worldPosition(site, origin);
      const targets = sites
        .filter(
          (s) =>
            s.id !== navigation?.drivingId &&
            state.recovery?.['building:' + s.id]?.phase !== 'reserved' &&
            [
              'industrial_factory_01',
              'replicator_01',
              'refinery_01',
              'excavator_01',
              'polar_harvester_01',
              'hauler_01',
            ].includes(s.blueprintId) &&
            (state.units[s.id]?.condition ?? 100) < 75 &&
            regionalDistance(
              state.units[s.id]?.motion?.position ?? worldPosition(s, origin),
              center,
              origin
            ) <= 18
        )
        .sort(
          (a, b) =>
            Number(state.units[b.id]?.service?.padId === site.id) -
              Number(state.units[a.id]?.service?.padId === site.id) ||
            (state.units[a.id]?.condition ?? 100) - (state.units[b.id]?.condition ?? 100) ||
            a.id.localeCompare(b.id)
        );
      const target = targets.find((s) => s.id === unit.maintenanceTarget) ?? targets[0];
      if (!target) {
        unit.maintenanceTarget = undefined;
        unit.maintenanceProgress = 0;
        unit.status = 'Service Depot ready · charging and maintenance';
        continue;
      }
      if (unit.maintenanceTarget !== target.id) {
        unit.maintenanceTarget = target.id;
        unit.maintenanceProgress = 0;
      }
      if (!(unit.stock.maintenance_kit > 0)) {
        unit.status = 'Load manufactured Maintenance Kits for automatic repair';
        continue;
      }
      const available = serviceBudgets[site.id] ?? 0,
        fraction = available / ((SERVICE_POWER_KW * 1000) / 3600);
      serviceBudgets[site.id] = 0;
      unit.maintenanceProgress = (unit.maintenanceProgress ?? 0) + fraction;
      unit.status = fraction ? 'Servicing ' + target.id : 'Charging takes priority · repair paused';
      if ((unit.maintenanceProgress ?? 0) + 1e-8 >= REPAIR_SECONDS) {
        unit.stock.maintenance_kit--;
        unitFor(state, target.id).condition = Math.min(
          100,
          (unitFor(state, target.id).condition ?? 100) + 25
        );
        unit.maintenanceProgress = 0;
        unit.status = 'Maintenance complete · one kit consumed';
      }
      continue;
    }
    if (
      site.blueprintId === 'refinery_01' ||
      site.blueprintId === 'replicator_01' ||
      site.blueprintId === 'industrial_factory_01'
    ) {
      if (site.blueprintId !== 'industrial_factory_01') {
        const refinery = site.blueprintId === 'refinery_01';
        if (!unit.supplyFor) prepareProcessor(unit, refinery);
        if (refinery && unit.batches && !isRefineryRecipe(unit.recipeId ?? '')) {
          unit.status = 'Choose a refining order';
          continue;
        }
        if (refinery) drawWater?.(site, unit);
        else selectReadyOrder(unit, colonyLevel);
      }
      if (unit.bays) {
        // Each line can claim ingredients once per second. Outputs become
        // usable on the next tick regardless of which slot produced them.
        if (unit.belts?.length) {
          // Include new site deliveries. Each belt can hold only one load.
          loadInlets(unit, colonyLevel, site.id, energy);
          advanceFactoryBelts(unit, efficiency, site.id, energy);
        }
        const available = { ...unit.stock };
        let running = 0,
          queued = 0,
          installed = 0;
        for (const [index, bay] of unit.bays.entries()) {
          if (!bay) continue;
          installed++;
          if (bay.off || (bay.batches && energy && !energy.bay(site.id, index))) {
            bay.status = bay.off ? 'Powered off' : 'Power deficit';
            if (bay.batches) queued++;
            continue;
          }
          if (!bay.batches) continue;
          advanceOrder(
            state,
            unit,
            bay,
            available,
            bufferCapacity(site.blueprintId),
            colonyLevel,
            efficiency,
            site,
            index,
            site.blueprintId === 'industrial_factory_01' &&
              site.factoryLayout === 1 &&
              !!energy?.bay(site.id, index)
          );
          if (bay.batches) queued++;
          if (bay.status === 'Processing') running++;
        }
        unit.status = !installed
          ? 'Install a machine in a bay'
          : queued
            ? `${running} processing · ${queued - running} waiting`
            : 'Factory ready';
      } else
        advanceOrder(
          state,
          unit,
          unit,
          undefined,
          bufferCapacity(site.blueprintId),
          colonyLevel,
          efficiency,
          site
        );
    } else if (site.blueprintId === 'hauler_01') {
      if (!navigation) {
        unit.status = 'Ground navigation unavailable · cargo retained';
        continue;
      }
      const drive = haulDrive(state, sites, site, navigation);
      const port = (endpoint?: ProductionSite): CargoPort | undefined => {
        const harvest =
          endpoint && endpoint.id === unit.sourceId && unit.itemId === 'biomass'
            ? gardenCargo(state, endpoint)
            : undefined;
        if (
          !endpoint ||
          state.recovery?.['building:' + endpoint.id]?.phase === 'reserved' ||
          (!harvest &&
            !workAt(state, endpoint.id) &&
            !(PRODUCTION_BLUEPRINTS as readonly string[]).includes(endpoint.blueprintId)) ||
          endpoint.blueprintId === 'hauler_01'
        )
          return;
        const foundation = live.get(endpoint.foundationId ?? '');
        const dockSite = foundation?.blueprintId === 'terrain_pad_01' ? foundation : endpoint;
        const dockPosition = worldPosition(dockSite, navigation.engineOrigin);
        const work = workAt(state, endpoint.id);
        if (work) {
          const item = unit.cargo?.itemId ?? unit.itemId ?? '';
          const remaining = (work.required[item] ?? 0) - (work.delivered[item] ?? 0);
          return {
            id: endpoint.id,
            position: worldPosition(endpoint, navigation.engineOrigin),
            dock: {
              ...dockPosition,
              radius: foundation
                ? (BuildRegistry.getById(dockSite.blueprintId)?.footprintRadius ?? 2)
                : 'building' in work
                  ? workRadius(work.building)
                  : (BuildRegistry.getById(live.get(work.line.to)?.blueprintId ?? '')
                      ?.footprintRadius ?? 2),
            },
            stock: work.delivered,
            capacity: stockSize(work.delivered) + Math.max(0, remaining),
          };
        }
        const stop = {
          id: endpoint.id,
          position: worldPosition(endpoint, navigation.engineOrigin),
          dock: haulDock(endpoint, live, navigation.engineOrigin),
        };
        if (harvest) return { ...stop, stock: harvest, capacity: 0 };
        const buffer = unitFor(state, endpoint.id);
        const pickup = endpoint.id === unit.destinationId && !unit.cargo;
        return {
          ...stop,
          stock: buffer.stock,
          capacity: pickup
            ? stockSize(buffer.stock) + unreservedSpace(state, endpoint)
            : bufferCapacity(endpoint.blueprintId) - internalStock(buffer),
        };
      };
      drive.environment.obstacles.push(
        ...drillApproaches(sites, state, navigation, unit.motion?.position ?? drive.home)
      );
      const sourceBorer = state.units[unit.sourceId ?? '']?.borer;
      const reserveWh = sourceBorer?.truckId === site.id ? BORE_SERVICE_WH : 0;
      if (!unit.motion?.bore && advanceRoverService(unit, drive, pads, serviceBudgets, reserveWh)) {
        // A truck at the charger cannot reserve a pickup indefinitely.
        if (unit.autopilot && !unit.cargo && unit.sourceId && !onFreightRoad(unit))
          assignFreight(unit);
        continue;
      }
      const motion = unit.motion;
      const dispatch = unit.autopilot && !unit.cargo;
      if (dispatch && unit.blockedJobs) {
        unit.blockedJobs = unit.blockedJobs.filter((job) => --job.ticks > 0);
        if (!unit.blockedJobs.length) delete unit.blockedJobs;
      }
      // Finish any circle or bridge before changing stops. At the dock, check
      // the load again against current orders, belts and other trucks.
      const missingStop =
        dispatch &&
        !onFreightRoad(unit) &&
        [unit.sourceId, unit.destinationId].some(
          (id) => !id || !live.has(id) || state.recovery?.['building:' + id]?.phase === 'reserved'
        );
      if (dispatch && (missingStop || !motion?.path.length || motion.phase === 'loading')) {
        const { job, status } = freightDispatch(state, sites, site, {
          origin,
          ground: navigation.ground,
          power,
          colonyLevel,
          gridEfficiency,
          energy,
          skip: unit.blockedJobs?.map((job) => job.key),
        });
        assignFreight(unit, job);
        if (job) {
          unit.dispatchReason = job.reason;
          unit.dispatchQuantity = job.quantity;
        } else unit.dispatchReason = unit.blockedJobs?.[0]?.reason ?? status;
      }
      const itemId = unit.cargo?.itemId ?? unit.itemId;
      if (itemId && !productionItemIds().includes(itemId)) {
        unit.status = 'Choose a supported cargo resource';
        continue;
      }
      const destination = live.get(unit.destinationId ?? '');
      const mismatch = destination && itemId && bufferMismatch(destination.blueprintId, itemId);
      const expiredDelivery = unit.cargo?.itemId === 'spoiled_food' && unit.itemId === 'food' &&
        (destination?.blueprintId === 'freezer_01' || servesMeals(destination?.blueprintId));
      if (mismatch && !expiredDelivery) {
        unit.status = mismatch;
        continue;
      }
      const receiver = port(destination);
      const pickup = live.get(unit.sourceId ?? '');
      if (!unit.cargo && servesMeals(pickup?.blueprintId)) {
        unit.status = 'Choose a pickup outside meal service';
        continue;
      }
      if (receiver && destination && itemId) {
        const room = organicRoom(destination.blueprintId, receiver.stock, itemId, receiver.capacity);
        receiver.capacity = Math.min(receiver.capacity, stockSize(receiver.stock) + room);
      }
      if (receiver && destination?.blueprintId === METHANE_GENERATOR.host && itemId) {
        const incoming = unit.cargo ? 0 : goalIncoming(state, destination.id, itemId);
        const room = Math.max(0, generatorRoom(receiver.stock, itemId) - incoming);
        receiver.capacity = Math.min(receiver.capacity, stockSize(receiver.stock) + room);
      }
      const context = {
        ...drive,
        source: port(pickup),
        destination: receiver,
        itemId,
        // Preserve climate gating and cap manual storage-target pickups.
        pickupLimit:
          destination &&
          planetIndustry(destination.blueprintId) &&
          atTarget?.(destination.blueprintId)
            ? 0
            : unit.autopilot
              ? unit.dispatchQuantity
              : manualGoalLimit(state, unit),
      };
      // Trucks carry a single item type. Limit food pickup to the oldest
      // cohort so a partial expiry never overwrites the remaining cargo.
      const foodSource = pickup && itemId === 'food' && !unit.cargo && state.units[pickup.id];
      if (foodSource && foodSource.stock.food) {
        syncFood(foodSource, foodSource.stock.food);
        const oldest = Object.values(foodSource.foodAges ?? {}).at(-1);
        if (oldest) context.pickupLimit = Math.min(context.pickupLimit ?? oldest, oldest);
      }
      // Check the second leg before taking physical custody. A truck can
      // choose a different job while empty, never with a load on board.
      const step = Math.min(efficiency, (unit.energyWh ?? 200) / (2000 / 3600));
      if (
        dispatch &&
        motion?.phase === 'loading' &&
        motion.dockSeconds <= step &&
        context.destination
      ) {
        const next = planDockRoute(motion.position, context.destination.dock, drive.environment);
        if (next.status !== 'ready') {
          deferPickup(unit, next.reason);
          continue;
        }
      }
      const before = unit.motion?.odometer ?? 0;
      const beforeTurn = unit.motion?.turnOdometer ?? 0;
      const payload = unit.cargo;
      let delivered = 0;
      if (sourceBorer?.truckId === site.id && !unit.autopilot && (motion?.bore || !payload)) {
        advanceBoreFreight(unit, sourceBorer, context, step);
      } else {
        delivered = advanceHaulJob(unit, context, step);
      }
      if (foodSource && !payload && unit.cargo?.itemId === 'food')
        moveFood(foodSource, unit.cargo, unit.cargo.quantity);
      if (delivered && payload?.itemId === 'food' && destination)
        moveFood(payload, unitFor(state, destination.id), delivered);
      if (delivered && unit.sourceId && unit.destinationId && itemId)
        settleGoalDelivery(state, unit.sourceId, unit.destinationId, itemId, delivered);
      if (delivered && payload?.borerId && payload.borerId === unit.sourceId && sourceBorer)
        sourceBorer.delivered += delivered;
      if (sourceBorer?.truckId === site.id && unit.boreRecall) finishBoreRecall(unit, sourceBorer);
      if (delivered) {
        recordQuarryDelivery(state, site.id, unit);
        finishAutoDelivery(unit);
      } else if (dispatch && !unit.sourceId) unit.status = unit.dispatchReason;
      else if (dispatch && !unit.cargo && motion?.phase === 'to-source' && !motion.path.length)
        deferPickup(unit, unit.status ?? 'Pickup blocked');
      state.hauled += delivered;
      if (
        delivered > 0 &&
        context.destination &&
        live.get(context.destination.id)?.blueprintId === 'storage_depot_01' &&
        (itemId === 'iron_ore' || itemId === 'silica_ore')
      ) {
        const ore = (state.ore ??= newOreState());
        ore.delivered[itemId] += delivered;
      }
      const distance = (unit.motion?.odometer ?? 0) - before;
      const wheelWork = distance + (unit.motion?.turnOdometer ?? 0) - beforeTurn;
      unit.energyWh = Math.max(
        0,
        (unit.energyWh ?? 200) - (wheelWork * 2000) / (3600 * ROVER_DRIVE.speed)
      );
      wear(unit, wheelWork / 50);
    } else {
      if (stockSize(unit.stock) >= bufferCapacity(site.blueprintId)) {
        unit.status = 'Output buffer full';
        continue;
      }
      const control =
        site.blueprintId === 'excavator_01' && navigation?.control?.id === site.id
          ? navigation.control
          : undefined;
      // A previously dispatched drill owns any paid load until it reaches the dock.
      // Return it before accepting a direct manual shot at the same vein.
      if (control && unit.drill && unit.oreDepositId) {
        unit.drill.phase = 'return';
        const unloaded = advanceDrill(site, state, unit, navigation, efficiency, live);
        if (unloaded) {
          if (!holdTerrCOutput(unit, unloaded)) storeOutput(unit, unloaded, 1);
          wear(unit, 100 / 720);
          advanceOreTarget(site, state.ore, unit);
        }
        continue;
      }
      if (control && !control.shot) {
        unit.progress = Math.min(5, unit.progress + efficiency);
        unit.status = unit.progress === 5 ? 'Tool ready' : 'Charging tool';
        continue;
      }
      if (control && site.blueprintId === 'excavator_01' && unit.oreDepositId) {
        if (control && control.shot?.tool !== 'vein') {
          control.result = { status: 'Vein assignment changed' };
          continue;
        }
        const deposit = advanceOreTarget(site, state.ore, unit);
        if (!deposit) continue;
        unit.progress += efficiency;
        if (
          !unit.status ||
          /^(Paused|Output buffer full|Deposit exhausted|Ore reserve exhausted)/.test(unit.status)
        )
          unit.status = 'Preparing ore work cycle';
        if (unit.progress + 1e-9 < ORE_CYCLE_SECONDS) continue;
        const beforeSpent = deposit.spent;
        const result = navigation?.mineOre?.(site, state);
        unit.status = result?.status ?? 'Ore workface unavailable · waiting for terrain';
        if (control)
          control.result = {
            status: unit.status,
            credited: !!result?.itemId,
            pending: result?.pending,
          };
        if (result?.pending) {
          unit.progress = ORE_CYCLE_SECONDS;
          continue;
        }
        unit.progress = 0;
        if (result?.itemId) {
          if (
            result.itemId !== deposit.itemId ||
            unit.oreDepositId !== deposit.id ||
            state.ore?.deposits[deposit.id]?.spent !== beforeSpent + 1
          )
            throw new Error('Ore output requires one committed reserve debit.');
          if (!holdTerrCOutput(unit, result.itemId)) storeOutput(unit, result.itemId, 1);
          wear(unit, 100 / 720);
          advanceOreTarget(site, state.ore, unit);
        }
        continue;
      }
      if (unit.goalDrill?.held && unit.drill?.phase !== 'return') {
        unit.status = 'Goal supplied · waiting at station';
        continue;
      }
      if (site.blueprintId === 'excavator_01' && unit.oreDepositId) {
        const unloaded = advanceDrill(site, state, unit, navigation, efficiency, live);
        if (unloaded) {
          if (!holdTerrCOutput(unit, unloaded)) storeOutput(unit, unloaded, 1);
          wear(unit, 100 / 720);
          advanceOreTarget(site, state.ore, unit);
        }
        continue;
      }
      const point = site.globalPosition ?? site.position;
      const kind =
        site.blueprintId === 'excavator_01' ? 'regolith' : polarSurfaceAt(point, polar).kind;
      const deposit =
        kind === 'regolith'
          ? groundDeposit(site, state.groundSpent, state.groundCapacity, state.groundAliases)
          : kind
            ? polarDepositAt(point, kind, polar)
            : null;
      if (kind === 'regolith' && deposit)
        (state.groundCapacity ??= {})[deposit.key] ??= deposit.capacity;
      const plannedQuarry =
        kind === 'regolith' &&
        unit.quarryPlan &&
        unit.excavationPlan?.mode !== 'tunnel' &&
        !control?.shot;
      let resourceKey = deposit?.key;
      if (!plannedQuarry && (!deposit || deposit.left < 1)) {
        unit.status = 'Deposit exhausted · relocate to fresh stock';
        unit.progress = 0;
        continue;
      }
      if (kind === 'regolith' && navigation?.excavate) {
        const stamp = backhoeOrderStamp(site, unit.excavationPlan);
        if (unit.excavationOrderStamp !== stamp) {
          // Older saves keep their already-paid partial cycle. A changed order
          // after initialization starts a new cycle instead of cutting immediately.
          if (unit.excavationOrderStamp !== undefined) unit.progress = 0;
          unit.excavationOrderStamp = stamp;
          unit.excavationWorkState = 'working';
          delete unit.excavationScoop;
        }
      }
      unit.progress += efficiency;
      if (
        kind !== 'regolith' ||
        !unit.excavationWorkState ||
        unit.excavationWorkState === 'working'
      )
        unit.status = `Collecting ${kind}`;
      if (unit.progress + 1e-9 < (kind === 'regolith' ? BACKHOE_CYCLE_SECONDS : 10)) continue;
      if (control?.shot) {
        control.result = navigation?.operate?.(site, state, control.shot) ?? {
          status: 'Tool unavailable',
        };
        unit.status = control.result.status;
        if (control.result.pending) {
          unit.progress = BACKHOE_CYCLE_SECONDS;
          continue;
        }
        unit.progress = 0;
        if (!control.result.credited) continue;
      } else if (kind === 'regolith' && navigation?.excavate) {
        const work = navigation.excavate(site, state);
        if (typeof work === 'object') {
          if (work.pending) {
            unit.progress = BACKHOE_CYCLE_SECONDS;
            unit.status = work.status;
            continue;
          }
          // One complete powered bucket cycle, even when its rock is still fractional.
          // A cut cannot trigger twelve more cuts on the following one-second tick.
          unit.progress = 0;
          unit.status = work.status;
          resourceKey = work.resourceKey ?? resourceKey;
          if (work.resourceKey) unit.excavationResourceKey = work.resourceKey;
          unit.excavationWorkKey = work.key;
          unit.excavationScoop = work.scoop;
          unit.excavationWorkState =
            work.phase ?? (work.worked || work.itemReady ? 'working' : 'blocked');
          if (!work.itemReady) continue;
        } else if (!work) {
          unit.status = 'Workface unavailable · clear supports or relocate';
          unit.progress = 5;
          continue;
        }
      }
      const output =
        kind === 'regolith' && splitGround(state.biology, worldPosition(site, origin), 1).soil
          ? 'soil'
          : kind!;
      if (site.blueprintId !== 'excavator_01' || !holdTerrCOutput(unit, output))
        storeOutput(unit, output, 1);
      wear(unit, 100 / 720);
      const ledger = kind === 'regolith' ? state.groundSpent : polar;
      if (resourceKey) ledger[resourceKey] = (ledger[resourceKey] ?? 0) + 1;
      unit.progress = 0;
    }
  }

  for (const [id, order] of Object.entries(state.trades ?? {})) {
    const pad = live.get(id);
    if (state.recovery?.['building:' + id]?.phase === 'reserved') continue;
    if (!pad || pad.blueprintId !== 'landing_pad_01') {
      order.status = 'Landing pad unavailable · manifest retained';
      continue;
    }
    const port = (key: string) => {
      const endpoint = live.get(key);
      if (state.recovery?.['building:' + key]?.phase === 'reserved') return;
      return endpoint?.blueprintId === 'storage_depot_01'
        ? { id: key, stock: unitFor(state, key).stock, capacity: 240 }
        : undefined;
    };
    let watts = power(pad);
    if (order.shipment && order.enabled && order.phase !== 'complete') {
      const receiver = live.get(order.shipment.padId),
        source = live.get(order.sourceId),
        destination = live.get(order.destinationId);
      if (
        !receiver ||
        !distantPad(pad, receiver, origin) ||
        !source ||
        !servesDepot(pad, source, origin) ||
        !destination ||
        !servesDepot(receiver, destination, origin) ||
        [receiver.id, source.id, destination.id].some(
          (key) => state.recovery?.['building:' + key]?.phase === 'reserved'
        )
      ) {
        order.status = 'Check both pads and their storage links';
        continue;
      }
      watts = Math.min(watts, power(receiver));
      if (watts <= 0) {
        order.status = 'Power both landing pads';
        continue;
      }
    }
    if (order.phase === 'waiting' && !order.escrow &&
        (isPioneerPadReserved(pad.id) || (order.shipment && isPioneerPadReserved(order.shipment.padId)))) {
      order.status = 'Waiting for Pioneer to clear the pad';
      continue;
    }
    advanceTrade(order, port(order.sourceId), port(order.destinationId), watts, flightSeconds);
  }
  commissionLines(state, sites, origin);
  // Close a funded request before its materials can be spent on placement.
  finishBuildFreight(state, sites);
}

/** Fail closed for damaged/future saves; never replace a stocked machine with an empty one. */
export function restoreProduction(value: unknown): ProductionState {
  if (value === undefined) return newProduction();
  const state = value as ProductionState;
  const record = (v: unknown): v is Record<string, unknown> =>
    !!v && typeof v === 'object' && !Array.isArray(v);
  const amount = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0;
  if (
    state?.factoryExperienceUnits !== undefined &&
    (!Number.isSafeInteger(state.factoryExperienceUnits) || state.factoryExperienceUnits < 0)
  )
    throw new Error('Factory experience ledger requires recovery.');
  if (state?.surveyEquipment !== undefined && !validSurveyEquipment(state.surveyEquipment))
    throw new Error('Survey equipment save needs recovery. Items and discoveries retained.');
  if (state?.biology !== undefined && !validBiosphere(state.biology))
    throw new Error('Invalid biosphere save. Soil, spores and research retained for recovery.');
  if (
    (state?.soy !== undefined &&
      (!record(state.soy) || !Object.values(state.soy).every(validSoyTray))) ||
    (state?.soyKits !== undefined &&
      (!record(state.soyKits) ||
        !Object.values(state.soyKits).every((v) => typeof v === 'boolean')))
  )
    throw new Error('Garden save needs recovery. Soil, seeds and harvests retained.');
  if (state?.ore !== undefined && !validOreState(state.ore))
    throw new Error(
      'Invalid underground ore save. Discoveries, reserves and stock retained for recovery.'
    );
  if (
    !record(state) ||
    state.version !== 1 ||
    !record(state.units) ||
    !record(state.groundSpent) ||
    !record(state.completed) ||
    !amount(state.hauled)
  )
    throw new Error('Production save needs recovery.');
  if (
    state.lines !== undefined &&
    (!Array.isArray(state.lines) ||
      state.lines.some((line) => !validLine(line, productionItemIds())) ||
      new Set(state.lines.map((l) => l.id)).size !== state.lines.length)
  )
    throw new Error('Invalid site plan.');
  if (!validNetwork(state, productionItemIds()))
    throw Error('Invalid conveyor network. Cargo retained for recovery.');
  if (
    (state.pantryFood !== undefined &&
      (!record(state.pantryFood) ||
        !validAges(state.pantryFood, true) ||
        !amount(state.pantryFood.waste ?? 0))) ||
    (state.packFood !== undefined &&
      (!record(state.packFood) ||
        Object.values(state.packFood).some(
          (pack) =>
            !record(pack) ||
            !validAges(pack) ||
            !Number.isSafeInteger(pack.overflow ?? 0) ||
            !amount(pack.overflow ?? 0)
        ))) ||
    state.conveyorParcels?.some((parcel) => !validAges(parcel))
  )
    throw Error('Invalid food batches.');
  if (!validLineSites(state, productionItemIds())) throw Error('Invalid planned connection.');
  if (!validWorksites(state.worksites, productionItemIds()))
    throw Error('Invalid construction site.');
  if (!validBuildFreight(state.buildFreight, productionItemIds()))
    throw Error('Invalid construction deliveries.');
  // Fail closed on corrupted automation settings without discarding production.
  if (state.quarries !== undefined && !validQuarryOrders(state.quarries)) delete state.quarries;
  if (state.quarryFreight !== undefined && !validQuarryFreight(state.quarryFreight))
    throw new Error('Invalid quarry freight handoff.');
  if (state.roads !== undefined && !validRoads(state.roads))
    throw new Error('Invalid road network.');
  if (state.transitPlans !== undefined && !validTransitPlans(state.transitPlans))
    throw new Error('Invalid district route settings.');
  if (state.excavation !== undefined && !isExcavation(state.excavation))
    throw new Error('Invalid excavation save. Terrain and stock retained for recovery.');
  if (state.emissions !== undefined && !validEmissions(state.emissions))
    throw new Error(
      'Invalid species emissions ledger. Climate and resource records retained for recovery.'
    );
  if (
    state.ventedCoolant !== undefined &&
    (!record(state.ventedCoolant) ||
      Object.values(state.ventedCoolant).some((q) => !Number.isSafeInteger(q) || q < 0))
  )
    throw new Error('Invalid coolant consumption ledger.');
  if (
    state.planetCycles !== undefined &&
    (!record(state.planetCycles) ||
      Object.values(state.planetCycles).some((q) => !amount(q) || q > Number.MAX_SAFE_INTEGER))
  )
    throw new Error('Invalid atmospheric work ledger.');
  const deck = state.flightDeck;
  if (
    deck !== undefined &&
    (!record(deck) ||
      !Number.isSafeInteger(deck.fuel) ||
      deck.fuel < 0 ||
      deck.fuel > 96 ||
      !Number.isSafeInteger(deck.flights) ||
      deck.flights < 0 ||
      typeof deck.dispatch !== 'boolean' ||
      (deck.lastFlight !== undefined && typeof deck.lastFlight !== 'string'))
  )
    throw Error('Invalid flight deck ledger.');
  if (
    state.supplyClaims !== undefined &&
    (!record(state.supplyClaims) ||
      Object.values(state.supplyClaims).some((value) => value !== true))
  )
    throw new Error('Invalid supply receipt ledger.');
  if (
    state.groundCapacity !== undefined &&
    (!record(state.groundCapacity) ||
      Object.values(state.groundCapacity).some((q) => !amount(q) || !Number.isInteger(q) || q < 1))
  )
    throw new Error('Invalid quarry capacity ledger.');
  if (state.refineryReceipt !== undefined && typeof state.refineryReceipt !== 'string')
    throw new Error('Invalid refinery water receipt.');
  if (state.groundAliases !== undefined) {
    if (
      !record(state.groundAliases) ||
      Object.entries(state.groundAliases).some(
        ([key, value]) =>
          !/^regolith-v1:-?\d+:-?\d+$/.test(key) ||
          typeof value !== 'string' ||
          !/^regolith-v1:-?\d+:-?\d+$/.test(value)
      )
    )
      throw new Error('Invalid quarry address migration.');
    for (const key of Object.keys(state.groundAliases)) {
      const visited = new Set<string>();
      let next: string | undefined = key;
      while (next) {
        if (visited.has(next)) throw new Error('Cyclic quarry address migration.');
        visited.add(next);
        next = state.groundAliases[next];
      }
    }
  }
  if (
    state.waterCredits !== undefined &&
    (!record(state.waterCredits) ||
      Object.values(state.waterCredits).some((c) => !validWaterCredit(c)))
  )
    throw new Error('Invalid utility transfer save.');
  if (
    state.trades !== undefined &&
    (!record(state.trades) ||
      Object.values(state.trades).some(
        (o) => !validTrade(o) || (o.shipment && !productionItemIds().includes(o.shipment.item))
      ))
  )
    throw new Error('Invalid trade manifest save.');
  if (
    state.recovery !== undefined &&
    (!record(state.recovery) || Object.values(state.recovery).some((c) => !validRecovery(c)))
  )
    throw new Error('Invalid recovery-cache save.');
  const drillLoads = new Map<string, number>();
  for (const [unitId, unit] of Object.entries(state.units)) {
    if (!record(unit) || (unit.meter !== undefined && !validMeter(unit.meter, unit.bays?.length ?? 8)))
      throw new Error('Invalid production unit.');
    if (
      unit.powerpackModules !== undefined
        ? !validPowerpack(unit)
        : unit.reserveKwh !== undefined &&
          (!Number.isFinite(unit.reserveKwh) ||
            unit.reserveKwh < 0 ||
            unit.reserveKwh > GRID_BATTERY.capacityKwh)
    )
      throw new Error('Invalid grid battery charge.');
    // Older queue edits could leave a stopped order with its repeat bit set.
    if (unit.continuous === true && unit.batches === 0 && !unit.upcoming?.length)
      delete unit.continuous;
    if (unit.borer !== undefined && !validBorer(unit.borer))
      throw new Error('Invalid TBM-1 trail or cargo. Saved terrain retained for recovery.');
    if (
      (unit.bays !== undefined || unit.belts !== undefined || unit.expanded !== undefined) &&
      (!validBays(unit.bays, PRODUCTION_CYCLE_SECONDS, unit.expanded, unit.belts) ||
        (unit.bays?.some(Boolean) &&
          state.recovery?.['building:' + unitId]?.phase === 'reserved') ||
        unit.recipeId !== undefined ||
        unit.batches !== 0 ||
        unit.progress !== 0 ||
        (record(unit.stock) && usedCapacity(unit) > bufferCapacity('industrial_factory_01')))
    )
      throw new Error('Invalid factory bays. Stock and machines retained for recovery.');
    if (
      unit.oreDepositId !== undefined &&
      (typeof unit.oreDepositId !== 'string' || unit.oreDepositId.length > 256)
    )
      throw new Error('Invalid ore assignment.');
    if (
      unit.oreCursor !== undefined &&
      (!Number.isSafeInteger(unit.oreCursor) || unit.oreCursor < 0 || unit.oreCursor > 512)
    )
      throw new Error('Invalid ore work cursor.');
    if (
      unit.terrC !== undefined &&
      (!validTerrCLocal(unit.terrC) ||
        !!unit.borer ||
        (unit.terrC.cargo !== undefined && !productionItemIds().includes(unit.terrC.cargo)))
    )
      throw new Error('Invalid Terr-C local trip. Cargo and home retained for recovery.');
    if (unit.drill !== undefined && !validDrill(unit, state.ore, drillLoads))
      throw new Error('Invalid Terr-C drill or ore load. Saved stock retained for recovery.');
    if (
      unit.produced !== undefined &&
      (!record(unit.produced) ||
        Object.entries(unit.produced).some(
          ([id, q]) => !productionItemIds().includes(id) || !amount(q) || !Number.isInteger(q)
        ))
    )
      throw new Error('Invalid collected-output evidence.');
    if (
      unit.excavationPlan !== undefined &&
      (!record(unit.excavationPlan) ||
        !['quarry', 'tunnel'].includes(unit.excavationPlan.mode) ||
        !amount(unit.excavationPlan.yaw) ||
        unit.excavationPlan.yaw >= 360 ||
        !amount(unit.excavationPlan.pitch) ||
        unit.excavationPlan.pitch > 60)
    )
      throw new Error('Invalid excavation work order.');
    if (
      unit.excavationResourceKey !== undefined &&
      (typeof unit.excavationResourceKey !== 'string' || unit.excavationResourceKey.length > 256)
    )
      throw Error('Invalid excavation resource address.');
    if (unit.quarryPlan !== undefined && quarryPlanIssue(unit.quarryPlan))
      throw new Error('Invalid quarry boundary.');
    if (
      unit.mine !== undefined &&
      (!unit.quarryPlan?.mine ||
        !validMineState(unit.mine) ||
        unit.mine.lift?.parcels.some((p) => !productionItemIds().includes(p.item)))
    )
      throw new Error('Invalid autonomous mine state.');
    if (unit.terrC?.route && !unit.mine) throw new Error('Mine route requires its saved plan.');
    if (
      unit.mine &&
      unit.quarryPlan?.mine &&
      (unit.mine.frontier > mineRouteLength(unit.quarryPlan) + 0.1 ||
        unit.borer ||
        unit.oreDepositId ||
        (unit.terrC?.route && Math.abs(unit.terrC.route.work - unit.mine.frontier) > 0.001) ||
        (unit.mine.lift &&
          (unit.quarryPlan.mine.pattern !== 'spiral' ||
            unit.mine.lift.built + unit.mine.lift.sections >
              Math.ceil((unit.quarryPlan.mine.depth + (unit.mine.lift.headRise ?? 0)) / 4))))
    )
      throw new Error('Mine route or lift budget does not match its saved plan.');
    if (
      unit.terrC?.hopper &&
      Object.keys(unit.terrC.hopper).some((id) => !productionItemIds().includes(id))
    )
      throw new Error('Invalid Terr-C hopper.');
    if (unit.excavationScoop !== undefined && !validBackhoeScoop(unit.excavationScoop))
      throw new Error('Invalid excavation scoop receipt.');
    if (
      unit.excavationWorkState !== undefined &&
      !['working', 'blocked', 'complete'].includes(unit.excavationWorkState)
    )
      throw new Error('Invalid excavation work phase.');
    if (
      unit.excavationWorkKey !== undefined &&
      (typeof unit.excavationWorkKey !== 'string' || unit.excavationWorkKey.length > 256)
    )
      throw new Error('Invalid excavation work address.');
    if (
      unit.excavationOrderStamp !== undefined &&
      (typeof unit.excavationOrderStamp !== 'string' || unit.excavationOrderStamp.length > 512)
    )
      throw new Error('Invalid excavation cycle stamp.');
    if (
      unit.excavationCursor !== undefined &&
      (!Number.isSafeInteger(unit.excavationCursor) ||
        unit.excavationCursor < 0 ||
        unit.excavationCursor > 64)
    )
      throw new Error('Invalid tunnel progress.');
    if (!validFreightOrder(unit, productionItemIds())) throw new Error('Invalid freight order.');
    if (unit.energyWh !== undefined && (!amount(unit.energyWh) || unit.energyWh > 200))
      throw new Error('Invalid rover battery.');
    if (unit.chargedWh !== undefined && !amount(unit.chargedWh))
      throw new Error('Invalid charge counter.');
    if (unit.condition !== undefined && (!amount(unit.condition) || unit.condition > 100))
      throw new Error('Invalid machine condition.');
    if (
      unit.service &&
      (!record(unit.service) ||
        typeof unit.service.padId !== 'string' ||
        !['to-pad', 'charging'].includes(unit.service.phase))
    )
      throw new Error('Invalid service trip.');
    if (
      unit.waterExtractionCredit !== undefined &&
      (!amount(unit.waterExtractionCredit) || unit.waterExtractionCredit > 1)
    )
      throw new Error('Invalid extractor water credit.');
    if (
      unit.maintenanceProgress !== undefined &&
      (!amount(unit.maintenanceProgress) || unit.maintenanceProgress > 20)
    )
      throw new Error('Invalid maintenance progress.');
    if (
      unit.burnSeconds !== undefined &&
      (!amount(unit.burnSeconds) || unit.burnSeconds >= METHANE_GENERATOR.seconds)
    )
      throw new Error('Invalid generator fuel reserve.');
    if (
      unit.planetSeconds !== undefined &&
      (!amount(unit.planetSeconds) ||
        unit.planetSeconds > Math.max(...PLANET_INDUSTRY.map((s) => s.seconds)) ||
        (state.planetCycles?.[unitId] ?? 0) <= 0)
    )
      throw new Error('Invalid atmospheric work reserve.');
    if (
      !record(unit) ||
      !record(unit.stock) ||
      !amount(unit.progress) ||
      !validUpcoming(unit.upcoming) ||
      !validAutomation(unit) ||
      !validAges(unit) ||
      !validResidue(unit.residue) ||
      !validateGoal(unit) ||
      !validQueueSlot(unit) ||
      (!!unit.upcoming?.length && (!unit.batches || !unit.recipeId || !!unit.bays)) ||
      !Number.isInteger(unit.batches) ||
      unit.batches < 0 ||
      unit.batches > 100 ||
      (unit.continuous !== undefined &&
        (unit.continuous !== true || unit.batches !== 1 || !unit.recipeId || unit.bays)) ||
      stockSize(unit.stock) > 240
    )
      throw new Error('Invalid machine buffer.');
    if (
      unit.atmosphere !== undefined &&
      (!validAtmosphericLedger(unit.atmosphere) || unit.progress >= 60)
    )
      throw new Error('Atmospheric process save needs recovery. Water, gas and progress retained.');
    for (const [id, quantity] of Object.entries(unit.stock))
      if (!productionItemIds().includes(id) || !amount(quantity) || !Number.isInteger(quantity))
        throw new Error('Invalid machine stock.');
    for (const field of ['recipeId', 'sourceId', 'destinationId', 'itemId', 'status'] as const)
      if (unit[field] !== undefined && typeof unit[field] !== 'string')
        throw new Error('Invalid machine configuration.');
    if (unit.motion) {
      const motion = unit.motion,
        point = (v: unknown) => {
          const p = v as { x: number; y: number; z: number };
          return !!p && Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z);
        };
      if (
        !record(motion) ||
        motion.version !== 1 ||
        !validGroundMotionDynamics(motion) ||
        !point(motion.position) ||
        !amount(motion.odometer) ||
        !Number.isFinite(motion.heading) ||
        !amount(motion.dockSeconds) ||
        !['to-source', 'loading', 'to-destination', 'unloading'].includes(motion.phase) ||
        !Array.isArray(motion.path) ||
        motion.path.length > 512 ||
        motion.path.some((p) => !point(p)) ||
        !Number.isInteger(motion.waypoint) ||
        motion.waypoint < 0 ||
        motion.waypoint > motion.path.length
      )
        throw new Error('Invalid mobile job save.');
    }
    if (
      unit.cargo &&
      (!record(unit.cargo) ||
        !validAges(unit.cargo) ||
        !productionItemIds().includes(unit.cargo.itemId) ||
        !Number.isInteger(unit.cargo.quantity) ||
        unit.cargo.quantity < 1 ||
        unit.cargo.quantity > 4 ||
        !amount(unit.cargo.remaining))
    )
      throw new Error('Invalid rover cargo.');
  }
  for (const unit of Object.values(state.units)) {
    if (
      unit.oreCursorFrame !== undefined &&
      !['raster', 'north', 'south'].includes(unit.oreCursorFrame)
    )
      throw Error('Invalid ore work frame.');
    if (
      unit.oreCursors !== undefined &&
      (!record(unit.oreCursors) ||
        Object.entries(unit.oreCursors).some(
          ([frame, n]) =>
            !['raster', 'north', 'south'].includes(frame) ||
            !Number.isSafeInteger(n) ||
            n < 0 ||
            n > 512
        ))
    )
      throw Error('Invalid ore work cursors.');
  }
  for (const [id, unit] of Object.entries(state.units))
    if (!validBoreFreight(state, id, unit))
      throw new Error('Invalid underground haul. Bore and cargo retained for recovery.');
  for (const ledger of [state.groundSpent, state.completed])
    if (Object.values(ledger).some((q) => !amount(q) || !Number.isInteger(q)))
      throw new Error('Invalid production ledger.');
  registerSavedGeology(state);
  return state;
}
