import type { ProductionSite, ProductionState, ProductionUnit } from './Production';
import { conveyorPaths } from './ConveyorNetwork';
import { storeOutput } from './FactoryFlow';

export const DIGESTER = 'digester_01';
export const DIGEST_SECONDS = 30;

/** Keep regolith for the double yield while a nutrient line is open.
 * Generic Auto belts from mixed storage may only supply regolith, so those
 * retain the old household waste fallback. Pausing a line opts back into it. */
export function nutrientReceivers(state: ProductionState, sites: readonly ProductionSite[]) {
  if (!state.lines?.length || !sites.some((site) => site.blueprintId === 'soil_reclaimer_01'))
    return;
  const suppliers = new Set(sites.filter((s) => s.blueprintId === DIGESTER).map((s) => s.id));
  for (const l of state.lines) {
    if (l.kind === 'belt' && !l.auto && l.item === 'nutrients') suppliers.add(l.from);
  }
  if (!suppliers.size) return;
  const receivers = new Set<string>();
  for (const from of suppliers) {
    for (const path of conveyorPaths(state, from, 'nutrients')) {
      if (!path[0].auto || sites.some((s) => s.id === from && s.blueprintId === DIGESTER))
        receivers.add(path[path.length - 1].to);
    }
  }
  return receivers;
}

export function digesterFeed(stock: ProductionUnit['stock']) {
  return stock.biomass ? 'biomass' : stock.food ? 'food' : undefined;
}

// A batch replaces two buffered items with two outputs. Settle both together,
// even when the buffer is full. Inventory remains recoverable during a pause.
export function advanceDigester(unit: ProductionUnit, efficiency: number) {
  const feed = digesterFeed(unit.stock);
  if (!unit.stock.water) {
    unit.status = 'Load water';
    return;
  }
  if (!feed) {
    unit.status = 'Load biomass or food';
    return;
  }
  unit.status = 'Digesting ' + feed;
  unit.progress += efficiency;
  if (unit.progress + 1e-9 < DIGEST_SECONDS) return;
  unit.stock[feed]--;
  unit.stock.water--;
  storeOutput(unit, 'nutrients', 1);
  storeOutput(unit, 'methane', 1);
  unit.progress = 0;
  unit.status = 'Nutrients + methane ready';
}
