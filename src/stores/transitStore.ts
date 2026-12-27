import { defineStore } from 'pinia';
import { useProductionStore } from './productionStore';
import { useMachineStore } from './machineStore';
import { useBuildingStore } from './buildingStore';
import { consumeItems } from '@/models/machines/MaterialAccess';

const FACTORY = 'industrial_factory_01';
const CHARGES = 8;
function powered(id: string) {
  const machines = useMachineStore();
  return (
    machines.isMachineEnabled(id) &&
    (machines.powerDispatch?.siteEfficiency?.get(id) ?? machines.powerGridStats.efficiency) >= 1
  );
}

/** Fuel and cargo share one serialized IndexedDB ledger. Flight events are paid before takeoff. */
export const useTransitStore = defineStore('transit', {
  getters: {
    fuel: () => useProductionStore().data.flightDeck?.fuel ?? 0,
    enabled: () =>
      useProductionStore().ready &&
      !!useProductionStore().data.flightDeck?.dispatch &&
      useBuildingStore().placedBuildings.some(
        (s) =>
          s.blueprintId === FACTORY &&
          powered(s.id) &&
          useProductionStore().data.recovery?.['building:' + s.id]?.phase !== 'reserved'
      ),
  },
  actions: {
    async refuelGas(id: string) {
      return this.refuel(id, true);
    },
    async refuel(id: string, gas = false) {
      const store = useProductionStore();
      return store.transact((draft) => {
        if (store.site(id).blueprintId !== FACTORY || !powered(id))
          throw Error('A fully powered factory is required.');
        const deck = (draft.production.flightDeck ??= { fuel: 0, dispatch: false, flights: 0 });
        if (deck.fuel + CHARGES > 96) throw Error('The 96-flight fuel reserve is full.');
        if (gas) {
          const stock = draft.production.units[id]?.stock;
          if (!stock || !(stock.methane >= 1 && stock.oxygen >= 2))
            throw Error('Pipe 1 methane and 2 oxygen into this factory first.');
          stock.methane--;
          stock.oxygen -= 2;
        } else draft.items = consumeItems(draft.items, { 'Frozen CO2': 1, Water: 2 });
        deck.fuel += CHARGES;
        return 'Methalox ready for eight flights.';
      });
    },
    async toggle(id: string) {
      const store = useProductionStore();
      return store.transact(({ production }) => {
        if (store.site(id).blueprintId !== FACTORY)
          throw Error('Open a factory to control dispatch.');
        const deck = (production.flightDeck ??= { fuel: 0, dispatch: false, flights: 0 });
        deck.dispatch = !deck.dispatch;
        return deck.dispatch ? 'Drone dispatch enabled.' : 'Departures on hold.';
      });
    },
    async burn(flightId: string) {
      if (!flightId || !this.enabled || !this.fuel) return false;
      return useProductionStore().transact(({ production }) => {
        const deck = production.flightDeck;
        if (!this.enabled || !deck?.dispatch || deck.fuel < 1 || deck.lastFlight === flightId)
          throw Error('Flight cancelled. Check power, dispatch and fuel.');
        deck.fuel--;
        deck.flights++;
        deck.lastFlight = flightId;
        return '';
      }, true);
    },
  },
});
