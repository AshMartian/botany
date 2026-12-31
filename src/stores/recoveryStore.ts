import { gameSaves } from '@/services/GameSaves';
import { afterCommit, withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import { pendingWater } from '@/models/machines/UtilityTransfers';
import { pruneJunctions } from '@/models/machines/ConveyorNetwork';
import { FARM } from '@/models/machines/Irrigation';
import { goalRemovalBlock } from '@/models/machines/ProductionGoals';
import { dependsOn } from '@/models/machines/Worksite';
import { defineStore } from 'pinia';
import { useProductionStore } from './productionStore';
import { hasSavedConstruction, useBuildingStore, type PlacedBuildingData } from './buildingStore';
import { useColonyStore, removeSite } from './colonyStore';
import { useMachineStore } from './machineStore';
import { useMaterialStore } from './materialStore';
import { useInventoryStore, planInventoryAddition } from './inventoryStore';
import { usePlayerStore } from './playerStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { crewVisitors } from '@/models/building/PressureDoors';
import { planRadius } from '@/models/building/FloorPlan';
import { foundationDistance, rotationYaw } from '@/models/building/FoundationFootprint';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { getBlueprintIcon } from '@/models/inventory/ItemIconRegistry';
import { materialId } from '@/models/machines/MaterialAccess';
import { onFreightRoad, stopInUse } from '@/models/machines/FreightOrders';
import { pilotedExcavator } from '@/models/machines/ExcavatorDrive';
import { salvageQuote, type RecoveryMode } from '@/models/machines/Recovery';
import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
import { GRID_BATTERY } from '@/models/machines/FactoryEnergy';
import { EXPANSION_COST } from '@/models/machines/FactoryBays';
import { productionItem, usedCapacity, type ProductionState } from '@/models/machines/Production';
import { localPosition, worldPosition, type WorldPoint } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';

export function recoveryPaidMaterials(site: PlacedBuildingData, production: ProductionState) {
  const paid = { ...site.paidMaterials };
  // A crafted kit is itself the recorded payment. Use only its own one-kit
  // recipe, never the retail building price or an inferred legacy bill.
  const recipe = CraftingRegistry.getById('craft_' + site.blueprintId.replace(/_01$/, '_kit'));
  if (recipe?.outputQuantity === 1 && recipe.outputItemId.endsWith('_kit')) {
    const item = productionItem(recipe.outputItemId);
    if (item.placeableBlueprintId === site.blueprintId && paid[item.name] === 1) {
      delete paid[item.name];
      for (const [name, count] of Object.entries(recipe.inputs))
        paid[name] = (paid[name] ?? 0) + count;
    }
  }
  if (production.units[site.id]?.expanded)
    for (const [item, q] of Object.entries(EXPANSION_COST))
      paid[item] = (paid[item] ?? 0) + q * Number(production.units[site.id].expanded);
  if (
    site.blueprintId === GRID_BATTERY.host &&
    production.units[site.id]?.reserveKwh !== undefined
  ) {
    for (const [id, count] of Object.entries(GRID_BATTERY.cost)) {
      const name = productionItem(id).name;
      paid[name] = (paid[name] ?? 0) + count;
    }
  }
  if (site.blueprintId === POWERPACK.host) {
    // The original bill covers the base. Add only modules paid for after placement.
    const added = powerpackModules(production.units[site.id]) - 1;
    for (const [name, q] of Object.entries(POWERPACK.cost))
      if (added) paid[name] = (paid[name] ?? 0) + added * q;
  }
  return paid;
}

function recoveryStock(site: PlacedBuildingData, production: ProductionState, packing = false) {
  const stock: Record<string, number> = packing
    ? {}
    : salvageQuote(recoveryPaidMaterials(site, production), materialId);
  const tray = production.soy?.[site.id];
  if (tray?.soil) {
    stock.soil = (stock.soil ?? 0) + 1;
    const seeds = tray.planted + tray.savedSeeds;
    if (seeds) stock.soy_seed = (stock.soy_seed ?? 0) + seeds;
    if (tray.biomass) stock.biomass = (stock.biomass ?? 0) + tray.biomass;
  }
  return stock;
}

function occupied(site: PlacedBuildingData): boolean {
  const scene = globalThis.scene;
  if (
    !scene ||
    ![
      'terrain_pad_01',
      'industrial_factory_01',
      'residential_tower_01',
      'habitat_dome_01',
      'commons_01',
      'living_dome_01',
      'mycelium_dome_01',
    ].includes(site.blueprintId)
  )
    return false;
  const center = site.globalPosition
    ? localPosition(site.globalPosition, WorldManager.getGlobalPlayerPosition())
    : site.position;
  const radius = site.floorPlan
    ? planRadius(site.floorPlan)
    : (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 0);
  const inside = (point: WorldPoint) => {
    const dx = point.x - center.x,
      dz = point.z - center.z;
    if (point.y < center.y - 1.8) return false;
    return site.blueprintId === 'terrain_pad_01'
      ? foundationDistance(site.foundationFootprint, dx, dz, rotationYaw(site.rotation)) <= 0
      : Math.hypot(dx, dz) <= radius;
  };
  const foot = scene.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
  return (!!foot && inside(foot.position)) || crewVisitors(scene).some(inside);
}

function connectionIssue(id: string, state: ProductionState): string {
  const touches = (line: { from: string; to: string }) => line.from === id || line.to === id;
  if (state.lines?.some(touches)) return 'Remove connected lines in Site Plan first.';
  if (state.transitPlans?.some(touches)) return 'Remove this link in Passages & roads first.';
  if (
    state.quarries?.orders.some(
      (order) =>
        order.sourceId === id ||
        order.routes.some((r) => r.truckId === id || r.destinationId === id)
    ) ||
    state.quarryFreight?.some(
      (h) =>
        h.phase !== 'delivered' &&
        [h.truckId, h.sourceId, h.destinationId, h.replacementId].includes(id)
    )
  )
    return 'Cancel the quarry order or finish the freight handoff first.';
  const unit = state.units[id];
  if (unit?.cargo || unit?.motion?.speed || unit?.motion?.angularVelocity || onFreightRoad(unit))
    return 'Finish delivery and park the truck off the road first.';
  if (
    unit?.autopilot ||
    unit?.sourceId ||
    unit?.destinationId ||
    Object.values(state.units).some((u) =>
      [u, u.manualRoute].some((route) => route?.sourceId === id || route?.destinationId === id)
    )
  )
    return 'Park the assigned Terr-D or change its route to release this stop.';
  if (unit?.service || Object.values(state.units).some((u) => u.service?.padId === id))
    return 'Finish the service trip first.';
  if (
    Object.entries(state.trades ?? {}).some(
      ([pad, order]) =>
        [pad, order.sourceId, order.destinationId].includes(id) &&
        (order.escrow || (order.enabled && order.phase !== 'complete'))
    )
  )
    return 'Pause trade and recover or deliver the funded manifest first.';
  return '';
}

export const useRecoveryStore = defineStore('recovery', {
  state: () => ({ busy: false, message: '' }),
  actions: {
    quote(id: string): string {
      const source = useBuildingStore().placedBuildings.find((s) => s.id === id);
      if (!source) return '';
      try {
        const parts = recoveryStock(source, useProductionStore().data);
        return (
          Object.entries(parts)
            .map(([item, q]) => q + ' ' + productionItem(item).name)
            .join(' · ') ||
          (source.paidMaterials ? 'No whole parts after rounding' : 'No payment record · no parts')
        );
      } catch {
        return 'Payment record unavailable';
      }
    },
    // The UI previews the same checks that run again against the saved draft.
    blocked(
      id: string,
      mode: RecoveryMode,
      state: ProductionState = useProductionStore().data,
      c = useColonyStore().data
    ): string {
      const b = useBuildingStore();
      const source = b.placedBuildings.find((s) => s.id === id);
      if (!source) return 'Structure unavailable.';
      const existing = state.recovery?.['building:' + id];
      if (existing && (existing.phase !== 'reserved' || !!existing.kit !== (mode === 'pack')))
        return 'Complete or cancel the original recovery first.';
      if (pilotedExcavator.value === id) return 'Park the excavator first.';
      if (state.units[id]?.mine?.lift)
        return 'Return home, empty and remove the material lift before packing or dismantling.';
      if (state.units[id]?.mine?.enabled) return 'Pause the mine before packing or dismantling.';
      if (state.units[id]?.terrC)
        return 'Return Terr-C home and unload before packing or dismantling.';
      if (state.units[id]?.mine) return 'Retire the mine plan before packing or dismantling.';
      if (b.isPlacementPending) return 'Finish the current construction first.';
      if (b.placedBuildings.some((s) => s.foundationId === id))
        return 'Remove all modules from this foundation first.';
      if (
        c.residents.some(
          (r) => r.home === id || r.dome === id || r.resumeDome === id || r.meal?.site === id
        )
      )
        return 'Occupied · rehouse residents or wait for their visit to end.';
      if (occupied(source)) return 'Move clear of the structure and wait for visitors to leave.';
      if (source.blueprintId === FARM && Object.keys(state.biology?.planters?.[id] ?? {}).length)
        return 'Remove plants under Specialty plants or use Move.';
      const tray = state.soy?.[id];
      if (tray && tray.produce - (tray.packed ?? 0) > (c.gardenReceipts['soy:' + id] ?? 0) + 1e-9)
        return 'Waiting for pantry space. Keep the garden enabled.';
      if (tray && tray.biomass > productionItem('biomass').maxStackSize)
        return 'Collect biomass first.';
      const stand = state.biology?.stands?.[id];
      if (stand?.water || stand?.plants.length)
        return 'Use the remaining seeder water on plants, then clear the field first.';
      if (c.inlets[id] || Object.values(c.inlets).includes(id))
        return 'Set assigned water inlets to Automatic first.';
      if ((c.stored[id] ?? 0) >= 1) return 'Bottle stored tank water first.';
      // Legacy survey cells are history. They have no running work order.
      if (c.flights[id]?.waiting || (c.aidState === 'reserved' && c.aidPadId === id))
        return 'Finish the aid shipment first.';
      if (
        pendingWater(state).some(
          (x) => x.tankId === id && x.status === 'pending' && !c.waterReceipts[x.id]
        )
      )
        return 'Complete or refund pending tank refills first.';
      const unit = state.units[id];
      const goalBlock = goalRemovalBlock(state, id);
      if (goalBlock) return goalBlock;
      if (unit?.goalHaul) return 'Finish or stop the goal delivery first.';
      if (
        unit?.cargo ||
        unit?.service ||
        Object.values(state.units).some((u) => u.service?.padId === id)
      )
        return 'Finish the active vehicle delivery or service first.';
      if (unit?.bays?.some(Boolean))
        return 'Stop orders and remove bay machines for a full installation refund first.';
      if (unit?.belts?.length) return 'Remove the factory conveyors first.';
      if (unit?.batches || unit?.continuous) return 'Stop the current production order first.';
      if (usedCapacity(unit)) return 'Empty the stock buffer first.';
      if (unit?.burnSeconds) return 'Let the generator finish its current fuel charge first.';
      if ((unit?.planetSeconds ?? 0) > 1e-8) return 'Finish the paid atmosphere cycle first.';
      if (unit?.oreDepositId || unit?.excavationPlan?.mode === 'tunnel')
        return 'Switch the excavator to a local quarry first.';
      const link = connectionIssue(id, state);
      if (link) return link;
      if (mode === 'pack') {
        if (!BuildRegistry.getById(source.blueprintId))
          return 'Blueprint unavailable for redeployment.';
        if (source.blueprintId === 'terrain_pad_01') return 'Foundations are cast on site.';
        if (['living_dome_01', 'mycelium_bed_01', 'mycelium_dome_01'].includes(source.blueprintId))
          return 'Rooted habitats cannot be packed.';
        if (source.blueprintId === 'residential_tower_01' || c.layouts[id])
          return 'Custom rooms stay on site.';
        if (source.blueprintId === 'industrial_factory_01' && !source.factoryLayout)
          return 'Legacy factories cannot be packed.';
      }
      return '';
    },
    pack(id: string): Promise<boolean> {
      return this.recover(id, 'pack');
    },
    dismantle(id: string, room?: RoomOwner): Promise<boolean> {
      return this.recover(id, 'salvage', room);
    },
    async recover(id: string, mode: RecoveryMode, parent?: RoomOwner): Promise<boolean> {
      if (this.busy) return false;
      this.busy = true;
      this.message = '';
      try {
        return await withSharedMutation(async (room) => {
          const p = useProductionStore(),
            b = useBuildingStore();
          if (!p.ready && !(await p.load(undefined, room))) throw new Error(p.message);

          const key = 'building:' + id;
          const player = usePlayerStore().selfPlayerId || 'local_player';
          return await useMaterialStore().constructionLock(
            player,
            async () => {
              const source = b.placedBuildings.find((s) => s.id === id);
              if (!source) return this.finish(key, room);
              // Closing a payment after its anchor disappears would falsely refund
              // the original kit. Keep that structure intact until recovery settles.
              const receipts = Object.values(
                await useInventoryStore().readConstructionPayments(room)
              );
              if (
                receipts.some(
                  (r) =>
                    r.id === id ||
                    r.id === source.lastRemodelPayment ||
                    r.id === source.fabReceipt ||
                    r.id === source.upgradeReceipt ||
                    r.storage.some((debit) => debit.source === id)
                )
              ) {
                this.message = 'Reload to settle outstanding construction payments first.';
                return false;
              }
              if (
                !(await p.transact(
                  ({ production, colony }) => {
                    if (useColonyStore().busy)
                      throw new Error('Finish the current utility transfer first.');
                    const issue = this.blocked(id, mode, production, colony.data);
                    if (issue) throw new Error(issue);
                    if (!production.recovery?.[key]) {
                      if (
                        Object.entries(production.trades ?? {}).some(
                          ([pad, order]) =>
                            order.escrow &&
                            [
                              pad,
                              order.shipment?.padId,
                              order.sourceId,
                              order.destinationId,
                            ].includes(id)
                        )
                      )
                        throw Error('Finish or recover the shipment first.');
                      if (dependsOn(production, id))
                        throw Error('Remove planned connections first.');
                      if (stopInUse(production, id))
                        throw Error('This stop is in use by a hauler.');
                    }
                    const unit = production.units[id];
                    const position =
                      unit?.motion?.position ??
                      worldPosition(source, WorldManager.getSpatialOrigin());
                    const reserved = production.recovery?.[key];
                    if (
                      reserved &&
                      (reserved.blueprintId !== source.blueprintId ||
                        reserved.position.x !== position.x ||
                        reserved.position.z !== position.z)
                    )
                      throw new Error('Structure moved. Cancel the original recovery and retry.');
                    if (!reserved) {
                      const kit =
                        mode === 'pack'
                          ? {
                              paidMaterials: { ...source.paidMaterials },
                              ...(source.upgradeLevel !== undefined
                                ? { upgradeLevel: source.upgradeLevel }
                                : {}),
                              condition: unit?.condition,
                              energyWh: unit?.energyWh,
                              chargeKwh: unit?.meter?.chargeKwh,
                              reserveKwh: unit?.reserveKwh,
                              powerpackModules: unit?.powerpackModules,
                              residue: unit?.residue && { ...unit.residue },
                              ...(unit?.expanded ? { expanded: unit.expanded } : {}),
                            }
                          : undefined;
                      (production.recovery ??= {})[key] = {
                        id: key,
                        buildingId: id,
                        blueprintId: source.blueprintId,
                        position,
                        stock: recoveryStock(source, production, !!kit),
                        kit,
                        phase: 'reserved',
                      };
                    }
                    return 'Structure reserved for recovery.';
                  },
                  undefined,
                  room
                ))
              ) {
                // A declined plan staged nothing. Throwing inside constructionLock
                // would poison both the room owner and subsequent checkpoints.
                this.message = p.message;
                return false;
              }
              if (!(await b.removeBuilding(id, key, room)))
                throw new Error(b.placementError ?? 'Structure removal was not saved.');
              return this.finish(key, room);
            },
            room
          );
        }, parent);
      } catch (error) {
        this.message = error instanceof Error ? error.message : String(error);
        if (parent || gameSaves().roomRevision !== undefined) throw error;
        return false;
      } finally {
        this.busy = false;
      }
    },
    async finish(key: string, room?: RoomOwner): Promise<boolean> {
      const p = useProductionStore(),
        machine = useMachineStore();
      const pending = (await p.commandState(room)).recovery?.[key];
      if (
        !pending ||
        pending.phase !== 'reserved' ||
        (await hasSavedConstruction(pending.buildingId, room))
      ) {
        this.message = 'No deleted structure awaiting recovery.';
        return false;
      }
      const success = await p.transact(
        ({ production, colony }) => {
          const claim = production.recovery?.[key];
          if (!claim || claim.phase !== 'reserved') throw new Error('No recovery reservation.');
          // The owned database already proved absence. In a room the live
          // site remains visible until the entire operation is acknowledged.
          if (!room && useBuildingStore().placedBuildings.some((s) => s.id === claim.buildingId))
            throw new Error('Structure deletion is not complete.');
          if (
            production.conveyorParcels?.some(
              (p) => p.from === claim.buildingId || p.to === claim.buildingId
            )
          )
            throw Error('Wait for conveyor cargo before completing recovery.');
          claim.phase = claim.kit || Object.keys(claim.stock).length ? 'ready' : 'claimed';
          // Reservations from older saves may already have deleted linked sites.
          if (production.lines)
            production.lines = production.lines.filter(
              (l) => l.from !== claim.buildingId && l.to !== claim.buildingId
            );
          pruneJunctions(production);
          if (production.transitPlans)
            production.transitPlans = production.transitPlans.filter(
              (l) => l.from !== claim.buildingId && l.to !== claim.buildingId
            );
          delete production.units[claim.buildingId];
          delete production.biology?.beds[claim.buildingId];
          delete production.soy?.[claim.buildingId];
          delete production.trades?.[claim.buildingId];
          removeSite(colony.data, claim.buildingId);
          colony.stage();
          if (claim.kit) return 'Packed. Collect the kit at the former site within 8 m.';
          return claim.phase === 'ready'
            ? 'Dismantled. Collect the parts at the former site within 8 m.'
            : 'Dismantled. No whole parts recovered.';
        },
        undefined,
        room
      );
      afterCommit(room, () => {
        if (success && machine.activeBuildingId === pending.buildingId) machine.closeMachine();
        this.message = p.message;
      });
      return success;
    },
    async reconcile(room?: RoomOwner) {
      if (this.busy || useProductionStore().busy || !useProductionStore().ready) return;
      for (const claim of Object.values(useProductionStore().data.recovery ?? {}))
        if (
          claim.phase === 'reserved' &&
          !useBuildingStore().placedBuildings.some((s) => s.id === claim.buildingId)
        )
          await this.finish(claim.id, room);
    },
    async cancel(key: string, parent?: RoomOwner): Promise<boolean> {
      return withSharedMutation(async (room) => {
        if (this.busy) return false;
        const p = useProductionStore();
        const success = await useMaterialStore().constructionLock(
          usePlayerStore().selfPlayerId || 'local_player',
          async () => {
            const pending = p.data.recovery?.[key];
            if (!pending || !(await hasSavedConstruction(pending.buildingId, room))) {
              p.message = 'The structure has already been removed. Reload to recover its cache.';
              return false;
            }
            return p.transact(
              ({ production }) => {
                const claim = production.recovery?.[key];
                if (
                  !claim ||
                  claim.phase !== 'reserved' ||
                  !useBuildingStore().placedBuildings.some((s) => s.id === claim.buildingId)
                )
                  throw new Error('This recovery can no longer be canceled.');
                delete production.recovery?.[key];
                return 'Recovery canceled. Structure retained.';
              },
              undefined,
              room
            );
          },
          room
        );
        afterCommit(room, () => {
          this.message = p.message;
        });
        return success;
      }, parent);
    },
    async collect(key: string): Promise<boolean> {
      const p = useProductionStore();
      const success = await p.transact((draft) => {
        const claim = draft.production.recovery?.[key];
        if (!claim || claim.phase !== 'ready')
          throw new Error('Recovery cargo unavailable or already claimed.');
        const center = useMaterialStore().center();
        if (Math.hypot(center.x - claim.position.x, center.z - claim.position.z) > 8)
          throw new Error('Move within 8 m of the recovery cache.');
        const cargo: ReturnType<typeof productionItem>[] = claim.kit
          ? [
              {
                id: 'packed:' + claim.id,
                name:
                  'Packed ' + (BuildRegistry.getById(claim.blueprintId)?.name ?? claim.blueprintId),
                iconPath: getBlueprintIcon(claim.blueprintId),
                placeableBlueprintId: claim.blueprintId,
                quantity: 1,
                stackable: false,
                maxStackSize: 1,
              },
            ]
          : [];
        for (const [id, quantity] of Object.entries(claim.stock))
          cargo.push(productionItem(id, quantity));
        for (const item of cargo) {
          const plan = planInventoryAddition(
            draft.items,
            item,
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== item.quantity)
            throw new Error('Clear inventory space. The complete recovery cache remains held.');
          draft.items = plan.items;
        }
        claim.stock = {};
        claim.phase = 'claimed';
        return claim.kit
          ? 'Kit collected. Select it in Inventory and choose Build / Place.'
          : 'Reclaimed materials collected.';
      });
      this.message = p.message;
      return success;
    },
  },
});
