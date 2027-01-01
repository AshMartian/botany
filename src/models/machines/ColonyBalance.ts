import { recipeOutputs, CraftingRegistry } from '@/models/building/CraftingRecipe';
import {
  DOME,
  GLASSHOUSE,
  COMPOSTER,
  COMPOST_SECONDS,
  gardenFood,
} from '@/models/biology/Biosphere';
import { SOY_POTS, SOY_SECONDS } from '@/models/biology/Soy';
import type { ColonyData } from '@/models/ColonyState';
import { atmosphericProcess } from './AtmosphericProcessing';
import type { Reading } from './AutomationFlow';
import { DIGESTER, DIGEST_SECONDS, digesterFeed } from './Digester';
import { FARM, RATION_SECONDS, pantryCapacity, type Circuit } from './Irrigation';
import { METHANE_GENERATOR } from './MethaneGenerator';
import { cycleSeconds } from './ProcessorQueue';
import { recipeInputs, type ProductionSite, type ProductionState } from './Production';
import { conditionFactor } from './ServiceJobs';
import { productionPower } from './TransferFlow';

export const BALANCE_RESOURCES = ['food', 'oxygen', 'methane', 'biomass'] as const;
export type BalanceResource = (typeof BALANCE_RESOURCES)[number];
export interface BalanceContribution {
  site: string;
  rate: number;
}
export interface MaterialBalance {
  id: BalanceResource;
  stored: number;
  supply: number;
  demand: number;
  net: number;
  producers: BalanceContribution[];
  consumers: BalanceContribution[];
}
export interface ColonyBalanceInput {
  sites: readonly ProductionSite[];
  production: ProductionState;
  colony: ColonyData;
  circuits: ReadonlyMap<string, Circuit>;
  readings: ReadonlyMap<string, Reading>;
  disabled: Readonly<Record<string, boolean>>;
  efficiency: number;
  siteEfficiency?: ReadonlyMap<string, number>;
}

/** Running cycle-average supply versus enabled demand, in items/minute.
 * This is a read-only outlook, not a second simulator or a stock-delta sampler:
 * moving goods between stores must never look like production/consumption.
 * Gas canisters and the planet's breathing atmosphere are separate budgets.
 */
export function colonyMaterialBalances(input: ColonyBalanceInput): MaterialBalance[] {
  const { sites, production, colony, disabled, readings, circuits } = input;
  const power = productionPower(disabled, input.efficiency, {
    siteEfficiency: input.siteEfficiency,
  });
  const rows = new Map<BalanceResource, MaterialBalance>(
    BALANCE_RESOURCES.map((id) => [
      id,
      { id, stored: 0, supply: 0, demand: 0, net: 0, producers: [], consumers: [] },
    ])
  );
  const stock = (id: string, quantity = 0) => {
    const row = rows.get(id as BalanceResource);
    if (row && quantity > 0) row.stored += quantity;
  };
  const flow = (kind: 'supply' | 'demand', id: string, rate: number, site: string) => {
    const row = rows.get(id as BalanceResource);
    if (!row || !(rate > 0)) return;
    row[kind] += rate;
    row[kind === 'supply' ? 'producers' : 'consumers'].push({ site, rate });
  };
  stock('food', colony.food);
  flow('demand', 'food', (colony.settlers * 60) / RATION_SECONDS, 'residents');

  for (const site of sites) {
    const { id, blueprintId: type } = site;
    if (production.recovery?.['building:' + id]?.phase === 'reserved') continue;
    const unit = production.units[id];
    for (const [item, quantity] of Object.entries(unit?.stock ?? {})) stock(item, quantity);
    for (const bay of unit?.bays ?? [])
      for (const [item, quantity] of Object.entries(bay?.received ?? {})) stock(item, quantity);
    for (const belt of unit?.belts ?? []) if (belt.cargo) stock(belt.item, belt.cargo.quantity);

    // Lifetime yield is not stock. Only its unallocated remainder is still held
    // at a tray; a packed ration has already moved into the outlet's stock.
    const tray = production.soy?.[id];
    if (type === FARM && tray) {
      stock('food', tray.produce - (tray.packed ?? 0) - (colony.gardenReceipts['soy:' + id] ?? 0));
      stock('biomass', tray.biomass);
    }
    const bed = production.biology?.beds[id];
    const picked = bed?.garden?.produce ?? production.biology?.planterProduce?.[id] ?? 0;
    stock('food', picked - (colony.gardenReceipts[id] ?? 0));
    if (disabled[id] || readings.get(id)?.state === 'paused') continue;
    const efficiency = Math.max(0, Math.min(1, power(site))) * conditionFactor(unit?.condition);
    const running = readings.get(id)?.state === 'running';

    if (type === FARM && tray?.planted && tray.soil && readings.get(id)?.state !== 'blocked') {
      const water = circuits.get(id)?.litresPerMinute ?? 0;
      const cycles = (60 / SOY_SECONDS) * Math.min(1, (water * SOY_POTS) / tray.planted);
      const crop = tray.planted / SOY_POTS;
      const bonus = Number(!!tray.enrichedPots && tray.enrichedPots <= tray.planted);
      flow('supply', 'food', cycles * (crop + bonus), id);
      flow('supply', 'biomass', cycles * crop, id);
    }
    if (
      bed?.nutrients &&
      colony.food < pantryCapacity(sites) &&
      (type === DOME || (type === GLASSHOUSE && input.efficiency >= 1))
    )
      flow('supply', 'food', gardenFood(bed) * 60, id);

    const atmosphere = atmosphericProcess(type);
    if (atmosphere) {
      if (running)
        for (const [item, quantity] of Object.entries(atmosphere.outputs))
          flow('supply', item, (quantity * 60 * efficiency) / atmosphere.seconds, id);
      continue;
    }
    if (type === DIGESTER) {
      flow('demand', digesterFeed(unit?.stock ?? {}) ?? 'biomass', 60 / DIGEST_SECONDS, id);
      if (running) flow('supply', 'methane', (60 * efficiency) / DIGEST_SECONDS, id);
      continue;
    }
    if (type === METHANE_GENERATOR.host) {
      for (const [item, quantity] of Object.entries(METHANE_GENERATOR.fuel))
        flow('demand', item, (quantity * 60) / METHANE_GENERATOR.seconds, id);
      continue;
    }
    if (type === COMPOSTER) {
      // Nutrients take priority over biomass; habitat waste is the last fallback.
      if (unit?.stock.regolith && !unit.stock.nutrients && unit.stock.biomass)
        flow('demand', 'biomass', 60 / COMPOST_SECONDS, id);
      continue;
    }
    const orders = unit?.bays ?? (unit && unit.queueSlot !== -1 ? [unit] : []);
    for (const order of orders) {
      if (!order?.batches || !order.recipeId || ('off' in order && order.off)) continue;
      const recipe = CraftingRegistry.getById(order.recipeId);
      if (!recipe || recipe.retired) continue;
      const cycles = 60 / cycleSeconds(recipe.id);
      for (const [item, quantity] of Object.entries(recipeInputs(recipe.id)))
        flow('demand', item, quantity * cycles, id);
      const working = unit?.bays ? order.status === 'Processing' : running;
      if (working)
        for (const [item, quantity] of Object.entries(recipeOutputs(recipe)))
          flow('supply', item, quantity * cycles * efficiency, id);
    }
  }
  for (const row of rows.values()) row.net = row.supply - row.demand;
  return [...rows.values()];
}
