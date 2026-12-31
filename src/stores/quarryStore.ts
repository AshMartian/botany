import { withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import { defineStore } from 'pinia';
import { toRaw } from 'vue';
import { useBuildingStore } from './buildingStore';
import { useMachineStore } from './machineStore';
import { useProductionStore } from './productionStore';
import { deployQuarry } from './quarryDeployment';
import {
  cancelOrder,
  commissionQuarries,
  dispatchProblem,
  orderFor,
  setQuarryOrder,
  SCAN_SECONDS,
} from '@/models/machines/QuarryOrders';
import type { ProductionNavigation } from '@/models/machines/Production';

export function retireQuarries(
  colony: import('@/services/ColonySession').ColonyDraft,
  ids: string[]
) {
  if (!ids.length) return;
  for (const id of ids) colony.data.disabled[id] = true;
  colony.stage();
}

// Only transient UI state lives here. The actual orders, freight jobs and
// delivery milestone share the inventory/production transaction.
export const useQuarryStore = defineStore('quarries', {
  state: () => ({ dispatching: '', message: '', lastSite: '' }),
  actions: {
    async configure(id: string, truckIds: string[], budget: number): Promise<boolean> {
      if (this.dispatching) return false;
      const production = useProductionStore();
      this.lastSite = id;
      const ok = await production.transact(({ production: state }) => {
        if (!truckIds.length) cancelOrder(state, id);
        else setQuarryOrder(state, useBuildingStore().placedBuildings, id, truckIds, budget);
        return '';
      }, true);
      this.message = ok ? '' : production.message;
      return ok;
    },
    async rescan(id: string): Promise<boolean> {
      if (this.dispatching) return false;
      this.message = '';
      return useProductionStore().transact(({ production }) => {
        const order = orderFor(production, id);
        if (!order || order.budget) throw Error('Switch to review before changing the site.');
        order.skip = order.candidate?.key;
        delete order.candidate;
        delete order.hold;
        order.wait = SCAN_SECONDS;
        return '';
      }, true);
    },
    async dispatch(
      id: string,
      automatic: boolean,
      navigation: ProductionNavigation,
      parent?: RoomOwner
    ): Promise<boolean> {
      return withSharedMutation(async (room) => {
        const production = useProductionStore();
        const machines = useMachineStore();
        const expected = orderFor(await production.commandState(room), id);
        if (this.dispatching || !expected?.candidate || Boolean(expected.budget) !== automatic)
          return false;
        this.dispatching = id;
        this.lastSite = id;
        this.message = '';
        try {
          try {
            await navigation.pinQuarry?.(expected.candidate.position, room);
          } catch {
            const message = 'Could not save surveyed terrain. Check storage and retry.';
            this.message = message;
            await production.transact(
              ({ production: state }) => {
                const active = orderFor(state, id);
                if (active && JSON.stringify(active) === JSON.stringify(expected))
                  active.hold = message;
                return '';
              },
              true,
              room
            );
            return false;
          }
          const result = await deployQuarry(
            id,
            expected.candidate.position,
            automatic,
            (state, sites) =>
              dispatchProblem(state, expected, {
                sites: toRaw(sites),
                disabled: machines.disabledBuildingIds,
                powered: machines.powerGridStats.efficiency > 0,
                navigation,
              }),
            room
          );
          if (!result.ok) {
            this.message = result.message;
            await production.transact(
              ({ production: state }) => {
                const active = orderFor(state, id);
                if (active && JSON.stringify(active) === JSON.stringify(expected)) {
                  active.hold = result.message;
                  if (
                    automatic &&
                    dispatchProblem(state, active, {
                      sites: toRaw(useBuildingStore().placedBuildings),
                      disabled: machines.disabledBuildingIds,
                      powered: machines.powerGridStats.efficiency > 0,
                      navigation,
                    })
                  )
                    delete active.candidate;
                }
                return '';
              },
              true,
              room
            );
            return false;
          }
          const ok = await production.transact(
            ({ production: state, colony }) => {
              const sites = useBuildingStore().placedBuildings;
              const successors = sites.some((site) => site.id === result.building.id)
                ? sites
                : [...sites, result.building];
              retireQuarries(colony, commissionQuarries(state, successors));
              return '';
            },
            true,
            room
          );
          if (!ok)
            this.message = 'Excavator saved. Freight will retry on the next production tick.';
          return ok;
        } finally {
          this.dispatching = '';
        }
      }, parent);
    },
  },
});
