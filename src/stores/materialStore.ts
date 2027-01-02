import { afterCommit, withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import { checkCredit, repay, type Debits, copy } from '@/models/machines/ConstructionHistory';
import { settleSurveys } from '@/models/machines/Relocation';
import {
  movedBuildingId,
  type ConstructionPaymentReceipt,
} from '@/models/machines/ConstructionPayment';
import { defineStore } from 'pinia';
import { withConstructionMutex } from '@/models/machines/ConstructionMutex';
import { Vector3 } from '@babylonjs/core';
import { useColonyStore } from './colonyStore';
import type { ProductionDraft, ProductionCommitResult } from './inventoryStore';
import type { Point2 } from '@/models/machines/Spatial';
import { worldPosition } from '@/models/machines/Spatial';
import { useBuildingStore } from './buildingStore';
import { useProductionStore } from './productionStore';
import { useInventoryStore } from './inventoryStore';
import WorldManager from '@/models/terrain/WorldManager';
import {
  STORAGE_ACCESS_RADIUS,
  materialCounts,
  manualMaterialCounts,
  availableCraftBuffer,
  planManualMaterials,
  consumeItems,
  materialId,
  planStaging,
  canFund,
  localStorageSites,
  stageMaterials,
  storageDistance,
  normalizedMaterialCost,
  payConstructionMaterials,
  refundConstructionMaterials,
} from '@/models/machines/MaterialAccess';
import type { WorldPoint } from '@/models/machines/Spatial';
import type { InventoryItemWithPosition } from './inventoryStore';
import type { ProductionSite } from '@/models/machines/Production';
import { usePlayerStore } from './playerStore';
export const useMaterialStore = defineStore('materials', {
  state: () => ({ useStorage: true, pending: false, message: '' }),
  actions: {
    spatialOrigin(): Point2 {
      const world = WorldManager as typeof WorldManager & { getSpatialOrigin?: () => Point2 };
      return world.getSpatialOrigin?.() ?? world.getGlobalPlayerPosition();
    },
    center(): WorldPoint {
      const foot = globalThis.scene?.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
      const global = WorldManager.toGlobal(foot?.position ?? Vector3.Zero());
      return { x: global.x, y: global.y, z: global.z };
    },
    sources(center?: WorldPoint, disabled = useColonyStore().data.disabled) {
      return this.useStorage
        ? localStorageSites(
            useBuildingStore().placedBuildings,
            center ?? this.center(),
            this.spatialOrigin(),
            disabled
          )
        : [];
    },
    accessSnapshot(cost: Record<string, number> = {}) {
      const production = useProductionStore().data,
        sources = this.sources(),
        origin = this.spatialOrigin(),
        center = this.center();
      const personal = materialCounts(useInventoryStore().items, production, []);
      const storage = materialCounts([], production, sources);
      const available = materialCounts(useInventoryStore().items, production, sources);
      const missing = Object.fromEntries(
        Object.entries(normalizedMaterialCost(cost)).map(([id, q]) => [
          id,
          Math.max(0, q - (available[id] ?? 0)),
        ])
      );
      return {
        radius: STORAGE_ACCESS_RADIUS,
        personal,
        storage,
        available,
        missing,
        sources: sources.map((source) => ({
          id: source.id,
          distance: storageDistance(worldPosition(source, origin), center, origin),
          stock: { ...(production.units[source.id]?.stock ?? {}) },
        })),
      };
    },
    craftStation(stationId: string): ProductionSite | undefined {
      const site = useBuildingStore().placedBuildings.find((site) => site.id === stationId);
      return site &&
        useProductionStore().data.recovery?.['building:' + stationId]?.phase !== 'reserved'
        ? site
        : undefined;
    },
    craftPayment(
      cost: Record<string, number>,
      stationId?: string
    ): InventoryItemWithPosition[] | null {
      try {
        if (!stationId) {
          const staged = this.preview(cost);
          return staged ? consumeItems(staged, cost) : null;
        }
        const station = this.craftStation(stationId);
        if (!station) return null;
        return planManualMaterials(
          { items: useInventoryStore().items, production: useProductionStore().data },
          cost,
          this.sources(),
          station
        ).items;
      } catch {
        return null;
      }
    },
    reservedCraft(name: string, stationId?: string): number {
      if (!stationId || !this.craftStation(stationId)) return 0;
      try {
        const id = materialId(name);
        const unit = useProductionStore().data.units[stationId];
        return Math.max(0, (unit?.stock[id] ?? 0) - (availableCraftBuffer(unit)[id] ?? 0));
      } catch {
        return 0;
      }
    },
    count(name: string, stationId?: string): number {
      try {
        return (
          (stationId && this.craftStation(stationId)
            ? manualMaterialCounts(
                useInventoryStore().items,
                useProductionStore().data,
                this.sources(),
                this.craftStation(stationId)!
              )
            : materialCounts(useInventoryStore().items, useProductionStore().data, this.sources()))[
            materialId(name)
          ] ?? 0
        );
      } catch {
        return 0;
      }
    },
    preview(cost: Record<string, number>): InventoryItemWithPosition[] | null {
      try {
        return planStaging(
          { items: useInventoryStore().items, production: useProductionStore().data },
          cost,
          this.sources(),
          useInventoryStore().maxInventorySize
        ).items;
      } catch {
        return null;
      }
    },
    canFund(cost: Record<string, number>, stationId?: string): boolean {
      try {
        if (stationId) {
          const station = this.craftStation(stationId);
          if (!station) return false;
          planManualMaterials(
            { items: useInventoryStore().items, production: useProductionStore().data },
            cost,
            this.sources(),
            station
          );
          return true;
        }
        return canFund(cost, useInventoryStore().items, useProductionStore().data, this.sources());
      } catch {
        return false;
      }
    },
    async recoverConstructionPayments(
      playerId: string,
      exists: (id: string, room?: RoomOwner) => Promise<boolean>,
      parent?: RoomOwner
    ): Promise<boolean> {
      return withSharedMutation(async (room) => {
        if (this.pending) return false;
        this.pending = true;
        const production = useProductionStore();
        production.pending++;
        try {
          return await this.constructionLock(
            playerId,
            () =>
              useInventoryStore().withExclusiveProductionAccess(
                playerId,
                (commit) => this.recoverConstructionInside(playerId, exists, commit, room),
                room
              ),
            room
          );
        } catch (error) {
          this.message =
            error instanceof Error ? error.message : 'Construction recovery could not be read.';
          return false;
        } finally {
          production.pending--;
          this.pending = false;
        }
      }, parent);
    },
    async constructionLock<T>(
      playerId: string,
      operation: () => Promise<T>,
      room?: RoomOwner
    ): Promise<T> {
      return withConstructionMutex(playerId, operation, room);
    },
    async recoverConstructionInside(
      playerId: string,
      exists: (id: string, room?: RoomOwner) => Promise<boolean>,
      commit: (operation: (draft: ProductionDraft) => string) => Promise<ProductionCommitResult>,
      room?: RoomOwner
    ): Promise<boolean> {
      const receipts = Object.values(
        await useInventoryStore().readConstructionPayments(room)
      ).filter(
        // The ship journal owns its paid propellant receipts, including interruption recovery.
        (r) => r.playerId === playerId && !r.id.startsWith('starship-refuel-')
      );
      if (!receipts.length) return true;
      const durable = new Set<string>();
      for (const receipt of receipts)
        if (await exists(receipt.buildingId, room)) durable.add(receipt.id);
      const sourceIds = new Set(
        useBuildingStore()
          .placedBuildings.filter((s) => s.blueprintId === 'storage_depot_01')
          .map((s) => s.id)
      );
      const result = await commit((draft) => {
        for (const old of receipts) {
          const receipt = draft.constructionPayments?.[old.id];
          if (!receipt) continue;
          if (durable.has(receipt.id)) settleSurveys(draft.production, receipt);
          // Undo stages a conditional credit. Pay it only if the inverse
          // pose/deletion was durably applied before interruption.
          if (durable.has(receipt.id) !== receipt.id.startsWith('undo-'))
            delete draft.constructionPayments![receipt.id];
          else
            refundConstructionMaterials(
              draft,
              receipt,
              sourceIds,
              useInventoryStore().maxInventorySize
            );
        }
        return 'Construction payments recovered.';
      });
      if (result.production) {
        const production = useProductionStore(),
          state = result.production;
        afterCommit(room, () => {
          production.data = state;
          production.ready = true;
        });
      }
      this.message = result.message;
      return result.success;
    },
    async withConstructionPayment(
      payment: {
        id: string;
        playerId: string;
        cost: Record<string, number>;
        kit?: { stackId: string; blueprintId: string; recoveredFrom?: string };
        center?: WorldPoint;
        storageOnly?: boolean;
        validate?: (production: ProductionDraft['production']) => string | null;
        replay?: { undo: boolean; debits: Debits; validate: (draft: ProductionDraft) => void };
        capture?: (receipt: Debits) => void;
        surveys?: ConstructionPaymentReceipt['surveys'];
        movesExcavatorHome?: boolean;
      },
      persist: (state: ProductionDraft['production']) => Promise<void>,
      exists: (id: string, room?: RoomOwner) => Promise<boolean>,
      parent?: RoomOwner
    ): Promise<boolean> {
      return withSharedMutation(async (room) => {
        if (this.pending) return false;
        this.pending = true;
        const production = useProductionStore();
        production.pending++;
        try {
          return await this.constructionLock(
            payment.playerId,
            () =>
              useInventoryStore().withExclusiveProductionAccess(
                payment.playerId,
                async (commit) => {
                  const update = async (operation: (draft: ProductionDraft) => string) => {
                    const result = await commit(operation);
                    if (result.production) {
                      const state = result.production;
                      afterCommit(room, () => {
                        production.data = state;
                        production.ready = true;
                      });
                    }
                    this.message = result.message;
                    return result;
                  };
                  if (
                    !(await this.recoverConstructionInside(payment.playerId, exists, update, room))
                  )
                    return false;
                  const replay = payment.replay;
                  if (replay && (await exists(payment.id, room)))
                    throw Error('Structure changed. Reopen Manage.');
                  const paid = await update((draft) => {
                    const blocked = payment.validate?.(draft.production);
                    if (blocked) throw new Error(blocked);
                    if (replay) {
                      replay.validate(draft);
                      const receipt: ConstructionPaymentReceipt = {
                        id: payment.id,
                        buildingId: payment.id,
                        playerId: payment.playerId,
                        personal: copy(replay.debits.personal),
                        storage: copy(replay.debits.storage),
                      };
                      const sources = new Set(this.sources(payment.center).map((s) => s.id));
                      if (replay.undo) {
                        // Reserve the refund without making it spendable until the
                        // separate building database confirms the inverse operation.
                        checkCredit(draft, receipt, sources, useInventoryStore().maxInventorySize);
                      } else repay(draft, receipt, sources);
                      draft.constructionPayments![payment.id] = receipt;
                    } else {
                      const receipt = payConstructionMaterials(
                        draft,
                        payment.cost,
                        this.sources(payment.center),
                        payment
                      );
                      payment.capture?.({ personal: receipt.personal, storage: receipt.storage });
                    }
                    if (payment.surveys || payment.movesExcavatorHome) {
                      const receipt = draft.constructionPayments?.[payment.id];
                      if (!receipt) throw Error('Missing movement receipt.');
                      if (payment.surveys && Object.keys(payment.surveys).length)
                        receipt.surveys = copy(payment.surveys);
                      const id = payment.movesExcavatorHome && movedBuildingId(payment.id);
                      const plan = id && draft.production.units[id]?.quarryPlan;
                      if (plan) receipt.quarryPlanId = plan.id;
                    }
                    return (
                      'Construction paid directly from inventory and enabled Storage Zones within ' +
                      STORAGE_ACCESS_RADIUS +
                      ' m.'
                    );
                  });
                  if (!paid.success || !paid.production) return false;
                  try {
                    await persist(paid.production);
                  } catch (error) {
                    // A write may have completed before an adapter rejected. Never refund a durable building.
                    if (!(await exists(payment.id, room))) {
                      const sourceIds = new Set(
                        useBuildingStore()
                          .placedBuildings.filter((s) => s.blueprintId === 'storage_depot_01')
                          .map((s) => s.id)
                      );
                      const recovered = await update((draft) => {
                        const held = draft.constructionPayments?.[payment.id];
                        if (replay?.undo) delete draft.constructionPayments?.[payment.id];
                        else if (held)
                          refundConstructionMaterials(
                            draft,
                            held,
                            sourceIds,
                            useInventoryStore().maxInventorySize
                          );
                        return 'Structure was not saved. Materials restored to their original sources.';
                      });
                      if (!recovered.success)
                        this.message =
                          'Structure was not saved. A durable material recovery claim is retained. ' +
                          recovered.message;
                      return false;
                    }
                  }
                  const closed = await update((draft) => {
                    const held = draft.constructionPayments?.[payment.id];
                    if (held) settleSurveys(draft.production, held);
                    if (held && replay?.undo) {
                      refundConstructionMaterials(
                        draft,
                        held,
                        new Set(this.sources(payment.center).map((s) => s.id)),
                        useInventoryStore().maxInventorySize
                      );
                      return 'Payment returned to the original sources.';
                    }
                    delete draft.constructionPayments?.[payment.id];
                    return 'Structure and direct material payment saved.';
                  });
                  if (!closed.success)
                    this.message =
                      'Structure saved. Its paid receipt is retained for safe recovery on reload.';
                  return true;
                },
                room
              ),
            room
          );
        } catch (error) {
          this.message =
            error instanceof Error ? error.message : 'Construction payment could not be saved.';
          return false;
        } finally {
          production.pending--;
          this.pending = false;
        }
      }, parent);
    },
    async stage(cost: Record<string, number>, room?: RoomOwner): Promise<boolean> {
      if (this.pending) return false;
      this.pending = true;
      try {
        const p = useProductionStore();
        if (!p.ready && !(await p.load(undefined, room))) {
          this.message = p.message;
          return false;
        }
        const success = await p.transact(
          (draft) => {
            stageMaterials(draft, cost, this.sources(), useInventoryStore().maxInventorySize);
            return 'Materials staged from Storage Zones within ' + STORAGE_ACCESS_RADIUS + ' m.';
          },
          undefined,
          room
        );
        this.message = p.message;
        return success;
      } finally {
        this.pending = false;
      }
    },
  },
});
