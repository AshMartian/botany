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
import { bufferMismatch } from '@/models/machines/PlanetIndustry';
import * as flowers from './flowerActions';
import type { Dials, Pioneer } from '@/models/biology/FlowerGenes';
import { manageGarden, type GardenAction } from '@/models/biology/Garden';
import { DOME, LAB, MAT, pickSpore, researchers } from '@/models/biology/Biosphere';
import { useMaterialStore } from './materialStore';
import { candidatesNear, discoverOre, newOreState } from '@/models/terrain/UndergroundOre';
import {
  activeOreFrame,
  engineToOre,
  orePointToEngine,
  oreGeographicAddress,
  oreToEngine,
  ORE_SURVEY_RANGE,
  ORE_MIN_DRILL_DISTANCE,
  ORE_DRILL_RANGE,
} from '@/models/terrain/OreCoordinates';
import { Vector3 } from '@babylonjs/core';
import { dispatchFactoryEnergy } from '@/models/machines/FactoryEnergy';
import { releaseBelt } from '@/models/machines/FactoryFlow';
import {
  defaultPose,
  EXPANDED_COUNT,
  occupiesBay,
  onBelt,
  placementError,
  type MachinePose,
} from '@/models/building/FactoryLayout';
import { hasRequiredResources } from '@/models/inventory/ResourceCost';
import {
  BAY_COUNT,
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
import { consumeItems, stageMaterials, materialId } from '@/models/machines/MaterialAccess';
import { useColonyStore } from './colonyStore';
import { newTrade, tradeOffer } from '@/models/machines/Trade';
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
import { useMachineStore } from './machineStore';
import { CraftingRegistry, recipeFitsProcessor } from '@/models/building/CraftingRecipe';
import {
  advanceProduction,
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

function factorySlots(production: ProductionState, site: ProductionSite, index = 0) {
  if (site.blueprintId !== 'industrial_factory_01' || site.factoryLayout !== 1)
    throw Error('Choose a factory with machine bays.');
  if (
    !Number.isInteger(index) ||
    index < 0 ||
    index >= (production.units[site.id]?.expanded ? EXPANDED_COUNT : BAY_COUNT)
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
  expanded = false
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
  // Stage and spend on the same inventory draft so failed or concurrent
  // installs cannot leave a partial Storage withdrawal behind.
  const sources = useMaterialStore()
    .sources()
    .filter((s) => draft.production.recovery?.['building:' + s.id]?.phase !== 'reserved');
  // Storage only supplies the exact deficit, which is consumed below.
  // A full backpack doesn't need free slots for these transient stacks.
  stageMaterials(
    draft,
    cost,
    sources,
    useInventoryStore().maxInventorySize + Object.keys(cost).length
  );
  draft.items = consumeItems(draft.items, cost);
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

export const useProductionStore = defineStore('production', {
  state: () => ({ data: newProduction(), ready: false, pending: 0, message: '' }),
  getters: { busy: (state) => state.pending > 0 },
  actions: {
    async transact(operation: (draft: ProductionDraft) => string, quiet = false): Promise<boolean> {
      this.pending++;
      try {
        const result = await useInventoryStore().productionTransaction(
          usePlayerStore().selfPlayerId || 'local_player',
          operation
        );
        if (result.success && result.production) {
          this.data = result.production;
          // A completed funded delivery also earns the permanent cargo unlock.
          if (Object.values(this.data.trades ?? {}).some((order) => order.completed > 0)) {
            const colony = useColonyStore();
            if (!colony.data.landed) colony.savePatch({ landed: true });
          }
        }
        if (!quiet || !result.success) this.message = result.message;
        return result.success;
      } finally {
        this.pending--;
      }
    },
    async load(): Promise<boolean> {
      this.ready = await this.transact(flowers.recoverSpecies);
      return this.ready;
    },
    async surveyOre(): Promise<boolean> {
      if (!this.ready) {
        this.message = 'The resource save is still loading.';
        return false;
      }
      return this.transact(({ production }) => {
        const foot = globalThis.scene?.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
        if (!foot || !window.terrainManager)
          throw new Error('Enter the surface and wait for terrain before surveying.');
        const center = engineToOre(foot.position);
        const candidates = candidatesNear(
          { x: center.x, y: center.y, z: center.z },
          ORE_SURVEY_RANGE,
          (x, z) => {
            const p = orePointToEngine({ x, y: 0, z });
            return window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? null;
          },
          activeOreFrame()
        ).map((deposit) => ({
          ...deposit,
          geographicCenter: oreGeographicAddress(deposit.center),
        }));
        if (!candidates.length)
          throw new Error('Terrain is still loading. Move onto loaded ground and survey again.');
        const before = Object.keys(production.ore?.deposits ?? {}).length;
        production.ore = discoverOre(production.ore ?? newOreState(), candidates);
        const found = Object.keys(production.ore.deposits).length - before;
        return found
          ? `Survey saved · ${found} underground deposits discovered. No material collected.`
          : 'Survey saved · known reserves and depletion retained. Move to fresh terrain for new veins.';
      });
    },
    async assignOre(id: string, depositId: string | null): Promise<boolean> {
      return this.transact(({ production }) => {
        const site = this.site(id);
        if (site.blueprintId !== 'excavator_01') throw new Error('Choose a Terr-C excavator.');
        const unit = unitFor(production, id);
        if (depositId === null) {
          if (unit.oreDepositId) cancelOrder(production, id);
          delete unit.oreDepositId;
          unit.progress = 0;
          unit.status = 'Local regolith work order saved';
          return 'Local regolith work resumed. Ore reserves and previous excavation retained.';
        }
        const deposit = production.ore?.deposits[depositId];
        if (!deposit) throw new Error('Survey the underground deposit first.');
        if (deposit.spent >= deposit.capacity)
          throw new Error('This ore reserve is exhausted. Survey a replacement vein.');
        const target = oreToEngine(deposit);
        if (!target)
          throw new Error('Travel back to this deposit’s terrain region before assigning it.');
        const p = site.globalPosition
          ? WorldManager.toEngine(
              new Vector3(site.globalPosition.x, site.globalPosition.y, site.globalPosition.z)
            )
          : site.position;
        const distance = Math.hypot(target.x - p.x, target.z - p.z);
        if (
          distance < ORE_MIN_DRILL_DISTANCE ||
          distance > ORE_DRILL_RANGE ||
          Math.abs(target.y - p.y) > ORE_DRILL_RANGE
        )
          throw new Error(
            'Place Terr-C 6–24 m beside the vein marker and within 24 m vertically. Keep its foundation clear of the deposit.'
          );
        if (unit.oreDepositId !== depositId) {
          cancelOrder(production, id);
          unit.oreCursor = 0;
        }
        unit.oreDepositId = depositId;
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
      const inTransit = stopInUse(this.data, id);
      return (
        this.ready &&
        !this.busy &&
        !Object.values(this.data.units).some((u) => u.service?.padId === id) &&
        !inTransit &&
        !Object.values(this.data.trades ?? {}).some(
          (o) => o.escrow && (o.sourceId === id || o.destinationId === id)
        ) &&
        (!unit ||
          (!unit.cargo &&
            !unit.bays?.some(Boolean) &&
            !unit.belts?.length &&
            usedCapacity(unit) === 0))
      );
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
        if (plan.mode === 'tunnel' && !unit.oreDepositId) cancelOrder(production, id);
        unit.excavationPlan = {
          mode: plan.mode,
          yaw: ((plan.yaw % 360) + 360) % 360,
          pitch: Math.max(0, Math.min(60, plan.pitch)),
        };
        unit.excavationCursor = 0;
        return 'Excavation work order saved. Existing cuts and depletion retained.';
      });
    },
    async repair(id: string): Promise<boolean> {
      if (
        !hasRequiredResources(useInventoryStore().items, { 'Maintenance Kit': 1 }) &&
        !(await useMaterialStore().stage({ 'Maintenance Kit': 1 }))
      ) {
        this.message = useMaterialStore().message;
        return false;
      }
      return this.transact((draft) => {
        this.site(id);
        const unit = unitFor(draft.production, id);
        if ((unit.condition ?? 100) >= 100) throw new Error('Machine condition is already full.');
        draft.items = consumeItems(draft.items, { 'Maintenance Kit': 1 });
        unit.condition = Math.min(100, (unit.condition ?? 100) + 25);
        return 'Condition restored by 25. One manufactured kit consumed.';
      });
    },
    async replaceBattery(id: string): Promise<boolean> {
      if (
        !hasRequiredResources(useInventoryStore().items, { 'Power Core': 1 }) &&
        !(await useMaterialStore().stage({ 'Power Core': 1 }))
      ) {
        this.message = useMaterialStore().message;
        return false;
      }
      return this.transact((draft) => {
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
      });
    },
    async configureTrade(
      padId: string,
      offerId: string,
      sourceId: string,
      destinationId: string,
      repeat: boolean
    ): Promise<boolean> {
      return this.transact(({ production }) => {
        const sites = useBuildingStore().placedBuildings,
          pad = sites.find((s) => s.id === padId && s.blueprintId === 'landing_pad_01'),
          origin = WorldManager.getGlobalPlayerPosition();
        if (
          useColonyStore().data.flights[padId]?.waiting ||
          useColonyStore().data.flights[padId]?.enabled
        )
          throw new Error('Finish or pause starter aid before scheduling paid trade.');
        if (!pad || !tradeOffer(offerId))
          throw new Error('Choose a landing pad and an available barter offer.');
        const p = worldPosition(pad, origin);
        for (const id of [sourceId, destinationId]) {
          const site = sites.find((s) => s.id === id && s.blueprintId === 'storage_depot_01');
          if (
            !site ||
            Math.hypot(worldPosition(site, origin).x - p.x, worldPosition(site, origin).z - p.z) >
              80
          )
            throw new Error('Choose Storage Zones within 80 m of the pad.');
        }
        if (production.trades?.[padId]?.escrow)
          throw new Error('Recover or deliver the current manifest before changing this order.');
        const previous = production.trades?.[padId];
        (production.trades ??= {})[padId] = {
          ...newTrade(offerId, sourceId, destinationId, repeat),
          completed: previous?.completed ?? 0,
        };
        return 'Paid trade saved. Each flight reserves a new export manifest.';
      });
    },
    async pauseTrade(id: string): Promise<boolean> {
      return this.transact(({ production }) => {
        const o = production.trades?.[id];
        if (!o) throw new Error('Trade unavailable.');
        o.enabled = !o.enabled;
        return o.enabled ? 'Trade resumed.' : 'Trade paused. Reserved cargo retained.';
      });
    },
    async recoverTrade(id: string): Promise<boolean> {
      return this.transact((draft) => {
        const o = draft.production.trades?.[id];
        if (!o?.escrow) throw new Error('No manifest to recover.');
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
    async expandFactory(id: string): Promise<boolean> {
      return this.transact((draft) => {
        const site = this.site(id);
        const bays = factorySlots(draft.production, site);
        const suit = suitPosition(site);
        if (suit && Math.abs(suit.x) >= 6 && Math.abs(suit.x) <= 8.25 && Math.abs(suit.z) <= 5.85)
          throw Error('Move clear of the side walls before expanding the floor.');
        const unit = draft.production.units[id];
        if (unit.expanded) throw Error('This factory is already expanded.');
        payConstruction(draft, EXPANSION_COST);
        unit.expanded = true;
        while (bays.length < EXPANDED_COUNT) bays.push(null);
        return 'Floor expanded. Eight machine slots available.';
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
        belts.push({ from, to, item });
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
        belts.splice(index, 1);
        return 'Belt refunded. Unused material returned to the factory buffer.';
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
      return this.transact(({ production }) => {
        const bay = factorySlots(production, this.site(id), index)[index];
        if (!bay) throw Error('Install a machine in this bay first.');
        if (!Number.isInteger(batches) || batches < 0 || batches > 100)
          throw Error('Choose 0–100 batches.');
        if (!batches) {
          bay.batches = bay.progress = 0;
          bay.status = 'Stopped';
          return 'Order stopped. Buffered stock retained.';
        }
        if (bay.batches) throw Error('Stop the current order first.');
        const recipe = CraftingRegistry.getById(recipeId);
        if (!recipeFitsBay(recipe, bay.kind))
          throw Error('Choose a recipe supported by this machine.');
        if (recipe.level && recipe.level > useColonyStore().level)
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
    async configureProcessor(
      id: string,
      recipeId: string,
      order: number | 'continuous',
      onlyIfIdle = false
    ): Promise<boolean> {
      return this.transact(({ production }) => {
        const site: ProductionSite = this.site(id);
        if (site.factoryLayout === 1 || production.units[id]?.bays)
          throw Error('Choose a factory bay to place this order.');
        const recipe = CraftingRegistry.getById(recipeId);
        const level = recipe?.level;
        const batches = order === 'continuous' ? 1 : order;
        if (batches && level && level > useColonyStore().level)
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
        if (onlyIfIdle && (unit.batches || unit.progress))
          throw new Error('Finish the current order first.');
        unit.recipeId = recipeId;
        unit.batches = batches;
        if (order === 'continuous') unit.continuous = true;
        else delete unit.continuous;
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
        const mismatch = bufferMismatch(this.site(destinationId).blueprintId, itemId);
        if (mismatch) throw new Error(mismatch);
        const unit = unitFor(production, id);
        setManualFreight(unit, { sourceId, destinationId, itemId });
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
        return switchAutopilot(unitFor(production, id), enabled);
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
      return this.transact((draft) => flowers.managePlants(draft, id, action));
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
              !researchers(useColonyStore().data).length ||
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
      stillValid?: (draft: ProductionDraft) => boolean
    ): Promise<boolean> {
      return this.transact((draft) => {
        // A belt or another job may have changed the offered quick action while queued.
        if (stillValid && !stillValid(draft))
          throw new Error('Stock or target changed. Try again.');
        const site = this.site(id),
          unit = unitFor(draft.production, id);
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
          if (site.blueprintId === DOME && draft.production.biology?.beds[id]?.health === 0)
            throw Error('This dome has died. Withdraw its remaining supplies.');
          if (usedCapacity(unit) + quantity > bufferCapacity(site.blueprintId))
            throw new Error('Machine buffer full.');
          if (itemId === 'dome_spore' && draft.items.some((i) => i.id === itemId && i.lineage))
            throw Error('Plant inherited spores directly to preserve their traits.');
          const available = draft.items
            .filter((item) => item.id === itemId)
            .reduce((n, item) => n + item.quantity, 0);
          if (available < quantity) throw new Error('Not enough items in your inventory.');
          let remaining = quantity;
          for (const item of draft.items) {
            if (item.id !== itemId) continue;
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
          if (cargo && onFreightRoad(unit))
            throw new Error('Recover cargo after the truck exits the road.');
          if ((cargo?.quantity ?? unit.stock[itemId] ?? 0) < quantity)
            throw new Error('Not enough stock in this buffer.');
          const plan = planInventoryAddition(
            draft.items,
            productionItem(itemId, quantity),
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== quantity)
            throw new Error('Inventory full. Stock remains in the machine.');
          draft.items = plan.items;
          if (cargo) {
            cargo.quantity -= quantity;
            if (!cargo.quantity) {
              delete unit.cargo;
              finishAutoDelivery(unit);
            }
          } else unit.stock[itemId] -= quantity;
        }
        return direction === 'deposit' ? 'Items loaded.' : 'Items collected.';
      });
    },
    async tick(navigation?: (state: ProductionState) => ProductionNavigation): Promise<void> {
      if (!this.ready || this.busy) return;
      const sites = useBuildingStore().placedBuildings;
      if (
        !sites.some((site) =>
          (PRODUCTION_BLUEPRINTS as readonly string[]).includes(site.blueprintId)
        ) &&
        !Object.keys(this.data.biology?.stands ?? {}).length &&
        !this.data.biology?.forest &&
        !Object.values(this.data.biology?.wild ?? {}).some((c) => c.mat || c.plant) &&
        !Object.keys(this.data.biology?.planters ?? {}).length &&
        !Object.keys(this.data.trades ?? {}).length
      )
        return;
      const machines = useMachineStore();
      let dispatchId: string | undefined;
      let ground: ProductionNavigation | undefined;
      let retired: string[] = [];
      const session = operator.value;
      const advanced = await this.transact((draft) => {
        const state = draft.production;
        retired = commissionQuarries(state, sites);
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
        const energy = sites.some((s) => s.factoryLayout === 1)
          ? dispatchFactoryEnergy(draft.production, sites, machines.disabledBuildingIds)
          : undefined;
        const efficiency = energy?.gridEfficiency ?? machines.powerGridStats.efficiency;
        advanceProduction(
          draft.production,
          sites,
          (site) => {
            if (driving === site.id || !machines.isMachineEnabled(site.id)) return 0;
            return [MAT, DOME].includes(site.blueprintId) ||
              site.factoryLayout === 1 ||
              ['replicator_01', 'hauler_01'].includes(site.blueprintId)
              ? 1
              : efficiency;
          },
          draft.polarSpent,
          ground,
          useColonyStore().flightTime,
          useColonyStore().level,
          efficiency,
          energy,
          useColonyStore().data,
          (id) => atClimateTarget(useColonyStore().data.atmosphere, id)
        );
        if (ground && state.quarries)
          dispatchId = advanceQuarryOrders(state, {
            sites: toRaw(sites),
            disabled: held
              ? { ...machines.disabledBuildingIds, [held]: true }
              : machines.disabledBuildingIds,
            powered: efficiency > 0,
            navigation: ground,
          });
        return '';
      }, true);
      if (session?.shot && session === operator.value && ground?.control) {
        const unit = this.data.units[session.id];
        const result = ground.control.result;
        if (
          !advanced ||
          result ||
          (unit?.status &&
            /^(Paused|Output buffer full|Deposit exhausted|Ore reserve exhausted)/.test(
              unit.status
            ))
        )
          operator.value = {
            id: session.id,
            result: advanced
              ? (result ?? { status: unit?.status ?? 'Tool stopped' })
              : { status: 'Stroke not saved · try again' },
          };
      }
      if (advanced && retired.length) retireQuarries(retired);
      if (advanced && dispatchId && ground)
        await useQuarryStore().dispatch(dispatchId, true, ground);
      if (advanced && this.data.biology)
        await useBuildingStore().spreadDomes((id) => machines.isMachineEnabled(id));
    },
  },
});
