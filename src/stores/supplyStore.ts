import { availableRations } from '@/services/Dining';
import { orderFor } from '@/models/machines/QuarryOrders';
import { defineStore } from 'pinia';
import { useBuildingStore } from './buildingStore';
import { useColonyStore } from './colonyStore';
import { useProductionStore } from './productionStore';
import { useInventoryStore } from './inventoryStore';
import { useMachineStore } from './machineStore';
import { useNavigationStore } from './navigationStore';
import {
  occupiedGround,
  supplySources,
  storedRunway,
  replacementSite,
  type SupplyWorld,
  type SupplySource,
  type ReplacementSuggestion,
} from '@/models/machines/SupplyRunway';
function supplyWorld(): SupplyWorld {
  const c = useColonyStore();
  return {
    sites: useBuildingStore().placedBuildings,
    production: useProductionStore().data,
    context: c.waterContext(),
    spent: c.data.spent,
    stored: c.data.stored,
    food: c.data.food,
    residents: c.data.settlers,
    disabled: { ...c.data.disabled, ...useMachineStore().disabledBuildingIds },
    polarSpent: useInventoryStore().polarSpent,
  };
}
export const useSupplyStore = defineStore('supply', {
  state: () => ({}),
  getters: {
    sources(): SupplySource[] {
      return supplySources(supplyWorld());
    },
    food(): ReturnType<typeof availableRations> {
      const machines = useMachineStore();
      return availableRations(
        { ...useColonyStore().data, disabled: machines.disabledBuildingIds },
        useBuildingStore().placedBuildings,
        useProductionStore().data,
        (s) => machines.powerDispatch.siteEfficiency?.get(s.id) ?? machines.powerGridStats.efficiency
      );
    },
    reserves(): ReturnType<typeof storedRunway> {
      return storedRunway({ ...supplyWorld(), food: this.food.total });
    },
    replacements(): Array<{ source: SupplySource; point: ReplacementSuggestion | undefined }> {
      const world = supplyWorld();
      const occupied = occupiedGround(world);
      return this.sources
        .filter((s) => s.critical)
        .filter(
          (source) =>
            !useBuildingStore().placedBuildings.some((b) => b.replacesQuarryId === source.id)
        )
        .map((source) => {
          const order = orderFor(world.production, source.id);
          const c = order?.candidate;
          const point = c
            ? {
                ...c.position,
                left: c.left,
                capacity: c.capacity,
                seconds: c.left * 5,
                distance: c.distance,
                preferred: true,
              }
            : order
              ? undefined
              : replacementSite(source, world, occupied);
          return { source, point };
        });
    },
  },
  actions: {
    pin(id: string) {
      const candidate = this.replacements.find((r) => r.source.id === id);
      if (candidate?.point) useNavigationStore().setWaypoint(candidate.point);
    },
  },
});
