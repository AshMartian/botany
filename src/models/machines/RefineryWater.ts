import { v4 as uuid } from 'uuid';
import type { useColonyStore } from '@/stores/colonyStore';
import { CAPACITY, TANK } from './Irrigation';
import { REFINERY } from './Refinery';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import {
  recipeInputs,
  type ProductionSite,
  type ProductionState,
  type ProductionUnit,
} from './Production';

// One id per inventory transaction, one entry per litre debited from colony storage.
// All of a tick's production changes (including its receipt) commit or fail together.
export interface RefineryDraws {
  id: string;
  tanks: string[];
}
type Colony = ReturnType<typeof useColonyStore>;

function refund(draws: RefineryDraws, colony: Colony, state: ProductionState, tanks: Set<string>) {
  const stored = { ...colony.data.stored };
  const waterOutbox = { ...colony.data.waterOutbox };
  for (const [i, tankId] of draws.tanks.entries()) {
    const stock = stored[tankId] ?? 0;
    const held = Object.values(state.waterCredits ?? {})
      .filter(
        (x) => x.tankId === tankId && x.status === 'pending' && !colony.data.waterReceipts[x.id]
      )
      .reduce((n, x) => n + x.litres, 0);
    if (tanks.has(tankId) && stock + held + 1 <= CAPACITY) stored[tankId] = stock + 1;
    // A dismantled or refilled tank has no room. Use the existing retriable bottle delivery.
    else waterOutbox[draws.id + '-' + i] = { tankId, litres: 1 };
  }
  return colony.savePatch({ stored, waterOutbox, refineryDraws: null });
}

/** Called inside the serialized inventory transaction. Never consume tank stock
 * until belts have settled and the running processor has chosen a wet batch. */
export function refineryWater(
  state: ProductionState,
  sites: readonly ProductionSite[],
  colony: Colony
) {
  const pending = colony.data.refineryDraws;
  if (!pending && !state.lines?.some((l) => l.kind === 'pipe' && l.item === 'water')) return;
  const tanks = new Set(sites.filter((s) => s.blueprintId === TANK).map((s) => s.id));
  if (pending && pending.id !== state.refineryReceipt && !refund(pending, colony, state, tanks))
    return;

  let draws: RefineryDraws | undefined;
  return (site: ProductionSite, unit: ProductionUnit) => {
    const feeds = state.lines?.filter(
      (l) => l.kind === 'pipe' && l.item === 'water' && l.to === site.id
    );
    if (!feeds?.length) return;
    for (const line of feeds) line.status = 'On demand';
    if (
      !unit.recipeId ||
      !unit.batches ||
      unit.queueSlot === -1 ||
      unit.refinery?.allowRegolith === false
    )
      return;
    const inputs = recipeInputs(unit.recipeId);
    if (inputs.water !== 1 || !(unit.stock.regolith >= inputs.regolith)) return;
    if (unit.stock.water >= 1) {
      for (const line of feeds) line.status = 'Water buffered';
      return;
    }
    for (const line of feeds) {
      const tank = line.from;
      if (
        line.paused ||
        !tanks.has(tank) ||
        colony.data.disabled[tank] ||
        state.recovery?.['building:' + tank]?.phase === 'reserved'
      )
        continue;
      if (line.split?.weight === 0) {
        line.status = 'Outlet closed';
        continue;
      }
      if (usedCapacity(unit) >= bufferCapacity(REFINERY)) {
        line.status = 'Buffer full';
        continue;
      }
      const stock = colony.data.stored[tank] ?? 0;
      if (stock < line.reserve + 1) {
        line.status = 'Need 1 L';
        continue;
      }
      const next: RefineryDraws = {
        id: draws?.id ?? uuid(),
        tanks: [...(draws?.tanks ?? []), tank],
      };
      if (
        !colony.savePatch({
          stored: { ...colony.data.stored, [tank]: stock - 1 },
          refineryDraws: next,
        })
      ) {
        line.status = 'Save failed';
        return;
      }
      draws = next;
      state.refineryReceipt = next.id;
      unit.stock.water = 1;
      line.status = 'Fed 1 L';
      return;
    }
  };
}
