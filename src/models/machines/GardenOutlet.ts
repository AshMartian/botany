import { SOY_BUFFER, type SoyTray } from '../biology/Soy';
import type { ProductionSite, ProductionState } from './Production';
import { storeOutput } from './FactoryFlow';
import { conveyorPaths } from './ConveyorNetwork';
import { automationCapability } from './MachineAutomation';

/** All crops use the local bin, even when no conveyor is connected.
 * Neither a blocked biomass line nor incoming soil can take food slots. */
export function gardenRoom(state: ProductionState, id: string) {
  const stock = state.units[id]?.stock;
  return Math.max(0, SOY_BUFFER - (stock?.food ?? 0) - (stock?.spoiled_food ?? 0));
}

function biomassRoom(state: ProductionState, sites: readonly ProductionSite[], id: string) {
  const residueRoom = Math.max(0, SOY_BUFFER - (state.units[id]?.stock.biomass ?? 0));
  const connected = (item: string) =>
    conveyorPaths(state, id, item).some((path) => {
      const dest = sites.find((s) => s.id === path[path.length - 1].to);
      if (!dest) return false;
      const receiver = automationCapability(dest.blueprintId);
      if (!receiver.accepts(item)) return false;
      if (path.some((l) => !l.auto)) return true;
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
  return residueRoom && connected('biomass') ? residueRoom : 0;
}

export function loadGardenOutlet(
  state: ProductionState,
  sites: readonly ProductionSite[],
  id: string,
  tray: SoyTray,
  exportable: number
) {
  delete tray.packing;
  const room = gardenRoom(state, id);
  const unit = (state.units[id] ??= { stock: {}, batches: 0, progress: 0 });
  const packed = Math.min(room, Math.max(0, Math.floor(exportable + 1e-9)));
  const remainder = exportable - packed;
  if (tray.planted && remainder > 1e-9 && remainder < 1) tray.packing = remainder;
  if (packed) {
    tray.packed = (tray.packed ?? 0) + packed;
    storeOutput(unit, 'food', packed);
  }
  const sent = tray.biomass && Math.min(tray.biomass, biomassRoom(state, sites, id));
  if (sent) {
    tray.biomass -= sent;
    storeOutput(unit, 'biomass', sent);
  }
}
