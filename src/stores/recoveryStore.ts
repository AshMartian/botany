import { goalRemovalBlock } from '@/models/machines/ProductionGoals';
import { dependsOn } from '@/models/machines/Worksite';
import { defineStore } from 'pinia';
import { useProductionStore } from './productionStore';
import { useBuildingStore } from './buildingStore';
import { useColonyStore } from './colonyStore';
import { useMachineStore } from './machineStore';
import { useMaterialStore } from './materialStore';
import { useInventoryStore, planInventoryAddition } from './inventoryStore';
import { materialId } from '@/models/machines/MaterialAccess';
import { stopInUse } from '@/models/machines/FreightOrders';
import { salvageQuote } from '@/models/machines/Recovery';
import { EXPANSION_COST } from '@/models/machines/FactoryBays';
import { productionItem, usedCapacity } from '@/models/machines/Production';
import { worldPosition } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
export const useRecoveryStore = defineStore('recovery', {
  state: () => ({ busy: false, message: '' }),
  actions: {
    async dismantle(id: string): Promise<boolean> {
      if (this.busy) return false;
      this.busy = true;
      try {
        const p = useProductionStore(),
          b = useBuildingStore(),
          c = useColonyStore();
        if (!p.ready && !(await p.load())) throw new Error(p.message);
        const source = b.placedBuildings.find((s) => s.id === id);
        if (!source) return this.finish('building:' + id);
        if (b.placedBuildings.some((s) => s.foundationId === id))
          throw new Error('Dismantle foundation modules first.');
        if (p.data.units[id]?.bays?.some(Boolean))
          throw new Error(
            'Stop orders and remove all bay machines for a full installation refund first.'
          );
        if (stopInUse(p.data, id))
          throw new Error('Wait for the hauler to exit the road and finish its delivery first.');
        const blocker = goalRemovalBlock(p.data, id);
        if (blocker) throw Error(blocker);
        if (!p.canDismantle(id))
          throw new Error(
            'Recover buffered stock, vehicle cargo and active service trips before dismantling.'
          );
        if ((c.data.stored[id] ?? 0) > 1e-8)
          throw new Error('Bottle stored tank water before dismantling.');
        if (
          c.busy ||
          c.data.flights[id]?.waiting ||
          (c.data.aidState === 'reserved' && c.data.aidPadId === id) ||
          c.data.mines[id]
        )
          throw new Error('Finish the current utility, aid or excavation operation first.');
        if (p.data.trades?.[id]?.escrow)
          throw new Error('Recover the funded trade manifest first.');
        if (
          Object.values(p.data.waterCredits ?? {}).some(
            (x) => x.tankId === id && x.status === 'pending' && !c.data.waterReceipts[x.id]
          )
        )
          throw new Error('Complete or refund pending tank refills first.');
        const key = 'building:' + id;
        if (
          !(await p.transact(({ production }) => {
            if (!production.recovery?.[key]) {
              if (
                Object.entries(production.trades ?? {}).some(
                  ([pad, o]) =>
                    o.escrow && [pad, o.shipment?.padId, o.sourceId, o.destinationId].includes(id)
                )
              )
                throw Error('Finish or recover the shipment first.');
              if (dependsOn(production, id)) throw Error('Remove planned connections first.');
              if (stopInUse(production, id)) throw new Error('This stop is in use by a hauler.');
              const unit = production.units[id];
              const blocked = goalRemovalBlock(production, id);
              if (blocked) throw Error(blocked);
              if (unit?.bays?.some(Boolean) || unit?.belts?.length || usedCapacity(unit))
                throw Error('Remove machines, belts and stock before dismantling.');
              const paid = { ...source.paidMaterials };
              if (unit?.expanded)
                for (const [item, quantity] of Object.entries(EXPANSION_COST))
                  paid[item] = (paid[item] ?? 0) + quantity;
              (production.recovery ??= {})[key] = {
                id: key,
                buildingId: id,
                blueprintId: source.blueprintId,
                position: worldPosition(source, WorldManager.getGlobalPlayerPosition()),
                stock: salvageQuote(paid, materialId),
                phase: 'reserved',
              };
            }
            const order = production.trades?.[id];
            if (order) order.enabled = false;
            return 'Dismantling reserved. Paid materials remain recoverable.';
          }))
        )
          throw new Error(p.message);
        if (!(await b.removeBuilding(id)))
          throw new Error(b.placementError ?? 'Building deletion was not saved.');
        c.remove(id);
        delete useMachineStore().disabledBuildingIds[id];
        return this.finish(key);
      } catch (error) {
        this.message = error instanceof Error ? error.message : String(error);
        return false;
      } finally {
        this.busy = false;
      }
    },
    async finish(key: string): Promise<boolean> {
      const p = useProductionStore();
      const success = await p.transact(({ production }) => {
        const claim = production.recovery?.[key];
        if (!claim) throw new Error('No recovery reservation.');
        if (useBuildingStore().placedBuildings.some((s) => s.id === claim.buildingId))
          throw new Error('Structure deletion is not complete.');
        if (claim.phase === 'reserved') {
          claim.phase = Object.keys(claim.stock).length ? 'ready' : 'claimed';
          if (production.lines)
            production.lines = production.lines.filter(
              (l) => l.from !== claim.buildingId && l.to !== claim.buildingId
            );
          if (production.transitPlans) {
            production.transitPlans = production.transitPlans.filter(
              (p) => p.from !== claim.buildingId && p.to !== claim.buildingId
            );
          }
          delete production.units[claim.buildingId];
          delete production.biology?.beds[claim.buildingId];
          delete production.trades?.[claim.buildingId];
        }
        return 'Dismantled. Reclaimed materials are held at the former site.';
      });
      this.message = p.message;
      return success;
    },
    async reconcile() {
      if (this.busy || useProductionStore().busy || !useProductionStore().ready) return;
      for (const claim of Object.values(useProductionStore().data.recovery ?? {}))
        if (
          claim.phase === 'reserved' &&
          !useBuildingStore().placedBuildings.some((s) => s.id === claim.buildingId)
        )
          await this.finish(claim.id);
    },
    async cancel(key: string): Promise<boolean> {
      const p = useProductionStore();
      const success = await p.transact(({ production }) => {
        const claim = production.recovery?.[key];
        if (
          !claim ||
          claim.phase !== 'reserved' ||
          !useBuildingStore().placedBuildings.some((s) => s.id === claim.buildingId)
        )
          throw new Error('This dismantling can no longer be canceled.');
        delete production.recovery?.[key];
        return 'Dismantling canceled. Structure retained.';
      });
      this.message = p.message;
      return success;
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
        let items = draft.items;
        for (const [id, q] of Object.entries(claim.stock)) {
          const plan = planInventoryAddition(
            items,
            productionItem(id, q),
            useInventoryStore().maxInventorySize
          );
          if (plan.added !== q)
            throw new Error('Clear inventory space. The complete recovery cache remains held.');
          items = plan.items;
        }
        draft.items = items;
        claim.stock = {};
        claim.phase = 'claimed';
        return 'Reclaimed materials collected once.';
      });
      this.message = p.message;
      return success;
    },
  },
});
