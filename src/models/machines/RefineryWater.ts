import { v4 as uuid } from 'uuid';
import type { useColonyStore } from '@/stores/colonyStore';
import { CAPACITY, PIPE, TANK } from './Irrigation';
import { REFINERY, refineryIntake } from './Refinery';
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

/** Called inside the serialized inventory transaction after belt deliveries.
 * One buffered litre remains recoverable until the production receipt commits. */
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

  // The refinery's final inlet may be connected through any number of water
  // junctions. Trunk pipes are bidirectional, as in the irrigation network.
  // A closed, paused or disabled span never grants access to a tank.
  const byId = new Map(sites.map((site) => [site.id, site]));
  const waterLines = (state.lines ?? []).filter(
    (line) => line.kind === 'pipe' && line.item === 'water'
  );
  for (const line of waterLines)
    if (line.status === 'Fed 1 L' || line.status === 'Fed 1 L reverse') line.status = undefined;
  type Path = { tank: string; lines: typeof waterLines; reserve: number };
  function paths(feed: (typeof waterLines)[number]): Path[] {
    if (feed.paused || feed.split?.weight === 0) return [];
    const paths: Path[] = [];
    const queue = [{ id: feed.from, lines: [feed], reserve: feed.reserve }];
    const best = new Map<string, number>();
    while (queue.length) {
      const current = queue.shift()!;
      if ((best.get(current.id) ?? Infinity) <= current.reserve) continue;
      best.set(current.id, current.reserve);
      const node = byId.get(current.id);
      if (
        !node ||
        ![TANK, PIPE].includes(node.blueprintId) ||
        colony.data.disabled[current.id] ||
        state.recovery?.['building:' + current.id]?.phase === 'reserved'
      )
        continue;
      if (node.blueprintId === TANK)
        paths.push({ tank: current.id, lines: current.lines, reserve: current.reserve });
      for (const line of waterLines) {
        if (line === feed || line.paused || line.split?.weight === 0) continue;
        const previous =
          line.to === current.id ? line.from : line.from === current.id ? line.to : undefined;
        if (!previous || current.lines.includes(line)) continue;
        queue.push({
          id: previous,
          lines: [...current.lines, line],
          reserve: Math.max(current.reserve, line.reserve),
        });
      }
    }
    return paths.sort((a, b) => a.lines.length - b.lines.length || a.tank.localeCompare(b.tank));
  }

  let draws: RefineryDraws | undefined;
  return (site: ProductionSite, unit: ProductionUnit) => {
    const feeds = waterLines.filter((line) => line.to === site.id);
    if (!feeds.length) return;
    for (const line of feeds) line.status = 'On demand';
    if (
      !unit.recipeId ||
      !unit.batches ||
      unit.queueSlot === -1 ||
      unit.refinery?.allowRegolith === false ||
      refineryIntake(unit, 'water') < 1
    )
      return;
    const inputs = recipeInputs(unit.recipeId);
    // Ore refining is water-free. Keep the tank untouched when enough ore is
    // already available; otherwise prefill one litre for the wet fallback so
    // an empty refinery is visibly supplied before regolith arrives.
    if (
      inputs.water !== 1 &&
      Object.entries(inputs).some(([id, n]) => id.endsWith('_ore') && (unit.stock[id] ?? 0) >= n)
    )
      return;
    if (unit.stock.water >= 1) {
      for (const line of feeds) line.status = 'Water buffered';
      return;
    }
    for (const feed of feeds) {
      if (feed.paused) continue;
      if (feed.split?.weight === 0) {
        feed.status = 'Outlet closed';
        continue;
      }
      if (usedCapacity(unit) >= bufferCapacity(REFINERY)) {
        feed.status = 'Buffer full';
        continue;
      }
      const candidates = paths(feed);
      if (!candidates.length) {
        feed.status = 'No connected tank';
        continue;
      }
      feed.status = 'Need 1 L';
      for (const path of candidates) {
        const stock = colony.data.stored[path.tank] ?? 0;
        if (stock < path.reserve + 1) continue;
        const next: RefineryDraws = {
          id: draws?.id ?? uuid(),
          tanks: [...(draws?.tanks ?? []), path.tank],
        };
        if (
          !colony.savePatch({
            stored: { ...colony.data.stored, [path.tank]: stock - 1 },
            refineryDraws: next,
          })
        ) {
          feed.status = 'Save failed';
          return;
        }
        draws = next;
        state.refineryReceipt = next.id;
        unit.stock.water = 1;
        let downstream = site.id;
        for (const line of path.lines) {
          line.status = line.to === downstream ? 'Fed 1 L' : 'Fed 1 L reverse';
          downstream = line.from === downstream ? line.to : line.from;
        }
        return;
      }
    }
  };
}
