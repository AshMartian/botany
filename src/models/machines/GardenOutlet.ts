import type { SoyTray } from '../biology/Soy';
import type { ProductionSite, ProductionState } from './Production';
import { bufferCapacity, storeOutput, usedCapacity } from './FactoryFlow';
import { conveyorPaths } from './ConveyorNetwork';
import { automationCapability } from './MachineAutomation';

/** A closed or unfinished belt doesn't take a crop away from the colony.
 * A blocked receiver can still leave space at the garden for the next harvest.
 * Mixed Auto lines to storage default to food. Dedicated biomass routes and
 * Auto lines to processors can draw from the tray without copying its stock. */
export function gardenOutlet(state: ProductionState, sites: readonly ProductionSite[], id: string) {
  const room = bufferCapacity('hydroponics_01') - usedCapacity(state.units[id]);
  if (room <= 0 || !state.lines?.some((l) => l.from === id && l.kind === 'belt')) return;
  const connected = (item: string) =>
    conveyorPaths(state, id, item).some((path) => {
      const dest = sites.find((s) => s.id === path[path.length - 1].to);
      if (!dest) return false;
      const receiver = automationCapability(dest.blueprintId);
      if (!receiver.accepts(item)) return false;
      if (item === 'food' || path.some((l) => !l.auto)) return true;
      if (dest.blueprintId !== 'storage_depot_01')
        return receiver.requested(dest, state.units[dest.id], item) > 0;
      // A depot collects residue when a downstream machine orders it.
      return conveyorPaths(state, dest.id, item).some((downstream) => {
        const end = sites.find((s) => s.id === downstream[downstream.length - 1].to);
        if (!end || end.blueprintId === 'storage_depot_01') return false;
        const target = automationCapability(end.blueprintId);
        return target.accepts(item) && target.requested(end, state.units[end.id], item) > 0;
      });
    });
  const food = connected('food'),
    biomass = connected('biomass');
  return food || biomass ? { room, food, biomass } : undefined;
}

export function loadGardenOutlet(
  state: ProductionState,
  sites: readonly ProductionSite[],
  id: string,
  tray: SoyTray,
  exportable: number
) {
  // Recalculate from lifetime yield less previous allocations. If disconnected
  // or reserve demand rises, the remainder becomes available to planPantry again.
  delete tray.packing;
  const outlet = gardenOutlet(state, sites, id);
  if (!outlet) return;
  const unit = (state.units[id] ??= { stock: {}, batches: 0, progress: 0 });
  const packed = outlet.food ? Math.min(outlet.room, Math.max(0, Math.floor(exportable))) : 0;
  if (outlet.food && tray.planted && packed < outlet.room && exportable > packed)
    tray.packing = exportable - packed;
  if (packed) {
    tray.packed = (tray.packed ?? 0) + packed;
    storeOutput(unit, 'food', packed);
  }
  // Leave one slot for a food delivery if the biomass consumer is stalled.
  const spare = outlet.room - packed - Number(outlet.food);
  if (outlet.biomass && tray.biomass && spare > 0) {
    const sent = Math.min(tray.biomass, spare);
    tray.biomass -= sent;
    storeOutput(unit, 'biomass', sent);
  }
}
