import { Vector3 } from '@babylonjs/core/Maths/math.vector';
import WorldManager from '@/models/terrain/WorldManager';
import { oreToEngine } from '@/models/terrain/OreCoordinates';
import type { OreItemId, OreState } from '@/models/terrain/UndergroundOre';
import type { ProductionSite, ProductionUnit } from './Production';
import { knownOreRows, oreItemName, type KnownOreRow } from './OreSurveyPresentation';

export const ORE_CYCLE_SECONDS = 5;

interface OreTarget {
  itemId: OreItemId;
  target: KnownOreRow;
  count: number;
  remaining: number;
  discovered: number;
}

export function drillOrigin(site: Pick<ProductionSite, 'position' | 'globalPosition'>) {
  const p = site.globalPosition;
  return p ? WorldManager.toEngine(new Vector3(p.x, p.y, p.z)) : site.position;
}

/** Survey rows already sort by distance and stable id. Keep the active vein
 * while it can be worked, even when a closer one has just been surveyed. */
export function groupedOreTargets(rows: readonly KnownOreRow[], activeId?: string): OreTarget[] {
  const groups = new Map<OreItemId, OreTarget>();
  for (const row of rows) {
    const itemId = row.deposit.itemId;
    let group = groups.get(itemId);
    if (!group) {
      group = { itemId, target: row, count: 0, remaining: 0, discovered: 0 };
      groups.set(itemId, group);
    }
    group.discovered++;
    if (row.assignable) {
      if (!group.count || row.deposit.id === activeId) group.target = row;
      group.count++;
      group.remaining += row.remaining;
    } else if (!group.count && !group.target.remaining && row.remaining) {
      group.target = row;
    }
  }
  return [...groups.values()];
}

/** Resolve against the transaction's ledger, never an earlier UI snapshot.
 * Explicit ids remain supported for waypoints and existing callers. */
export function oreTargetAt(
  site: ProductionSite,
  ore: OreState | undefined,
  target: string,
  activeId?: string
): KnownOreRow | undefined {
  if (!ore) return;
  const origin = drillOrigin(site);
  if (target === 'iron_ore' || target === 'silica_ore') {
    const rows = knownOreRows(ore, origin, oreToEngine);
    return groupedOreTargets(rows, activeId).find((g) => g.itemId === target)?.target;
  }
  if (Object.hasOwn(ore.deposits, target))
    return knownOreRows({ deposits: { [target]: ore.deposits[target] } }, origin, oreToEngine)[0];
}

/** The saved deposit id is also the resource preference for old saves.
 * A depleted order stays assigned while waiting for a new local survey. */
export function advanceOreTarget(
  site: ProductionSite,
  ore: OreState | undefined,
  unit: ProductionUnit
) {
  if (!ore || !unit.oreDepositId || !Object.hasOwn(ore.deposits, unit.oreDepositId)) {
    unit.progress = 0;
    unit.status = 'Survey and select an ore deposit';
    return;
  }
  const current = ore.deposits[unit.oreDepositId];
  if (current.spent < current.capacity) return current;
  unit.progress = 0;
  const next = oreTargetAt(site, ore, current.itemId);
  if (!next?.assignable) {
    unit.status = 'Ore reserve exhausted · survey more ' + oreItemName(current.itemId) + ' nearby';
    return;
  }
  unit.oreDepositId = next.deposit.id;
  unit.oreCursor = 0;
  unit.status = 'Preparing next ' + oreItemName(current.itemId) + ' vein';
  return next.deposit;
}
