import { pendingWater } from '@/models/machines/UtilityTransfers';
import { v4 as uuid } from 'uuid';
import type { ColonyDraft as Colony } from '@/services/ColonySession';
import { EXTRACTOR, PIPE, TANK, surveyIntakeCells, type Circuit } from './Irrigation';
import { tankCapacity } from '@/models/building/StructureUpgrades';
import { REFINERY, refineryIntake } from './Refinery';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import {
  recipeInputs,
  unitFor,
  type ProductionSite,
  type ProductionState,
  type ProductionUnit,
} from './Production';

// One id per inventory transaction, one entry per litre debited from colony storage.
// All of a tick's production changes (including its receipt) commit or fail together.
export interface RefineryDraws {
  id: string;
  tanks: string[];
  wells?: { key: string; pump: string; litres?: number }[];
}

function refund(
  draws: RefineryDraws,
  colony: Colony,
  state: ProductionState,
  tanks: ReadonlyMap<string, number>
) {
  const { stored, waterOutbox, spent, waterProduced } = colony.data;
  for (const well of draws.wells ?? []) {
    const amount = well.litres ?? 1;
    spent[well.key] = Math.max(0, (spent[well.key] ?? 0) - amount);
    waterProduced[well.pump] = Math.max(0, (waterProduced[well.pump] ?? 0) - amount);
  }
  for (const [i, tankId] of draws.tanks.entries()) {
    const stock = stored[tankId] ?? 0;
    const held = pendingWater(state)
      .filter(
        (x) => x.tankId === tankId && x.status === 'pending' && !colony.data.waterReceipts[x.id]
      )
      .reduce((n, x) => n + x.litres, 0);
    if (tanks.has(tankId) && stock + held + 1 <= tanks.get(tankId)!) stored[tankId] = stock + 1;
    // A dismantled or refilled tank has no room. Use the existing retriable bottle delivery.
    else waterOutbox[draws.id + '-' + i] = { tankId, litres: 1 };
  }
  colony.stage({ refineryDraws: null });
}

// A legacy refund must be visible to route planning as well as the refinery.
export function settleRefineryDraw(
  state: ProductionState,
  sites: readonly ProductionSite[],
  colony: Colony
) {
  const pending = colony.data.refineryDraws;
  if (!pending) return;
  if (pending.id === state.refineryReceipt) return colony.stage({ refineryDraws: null });
  const tanks = new Map(
    sites.filter((s) => s.blueprintId === TANK).map((s) => [s.id, tankCapacity(s)])
  );
  refund(pending, colony, state, tanks);
}

/** Called inside the serialized inventory transaction after belt deliveries.
 * One buffered litre remains recoverable until the production receipt commits. */
export function refineryWater(
  state: ProductionState,
  sites: readonly ProductionSite[],
  colony: Colony,
  power: (site: ProductionSite) => number = () => 1,
  circuits: ReadonlyMap<string, Circuit> = new Map()
) {
  settleRefineryDraw(state, sites, colony);
  if (!state.lines?.some((l) => l.kind === 'pipe' && l.item === 'water')) return;
  // Irrigation is charged by the colony tick later in the same draft.
  // Reserve its finite sources first, across all pumps sharing each lens.
  const reserved = new Map<string, number>();
  for (const route of circuits.values()) {
    if (route.depositKey && route.drawn > 0)
      reserved.set(route.depositKey, (reserved.get(route.depositKey) ?? 0) + route.drawn);
  }
  function availableCells(site: ProductionSite) {
    return surveyIntakeCells(site, colony.data.spent, colony.waterContext()).map((cell) => ({
      ...cell,
      left: Math.max(0, cell.left - (reserved.get(cell.key) ?? 0)),
    }));
  }
  // The refinery's final inlet may be connected through any number of water
  // junctions. Trunk pipes are bidirectional, as in the irrigation network.
  // A closed, paused or disabled span never grants access to a tank.
  const byId = new Map(sites.map((site) => [site.id, site]));
  const waterLines = (state.lines ?? []).filter(
    (line) => line.kind === 'pipe' && line.item === 'water'
  );
  for (const line of waterLines)
    if (line.status === 'Fed 1 L' || line.status === 'Fed 1 L reverse') line.status = undefined;
  type Path = { source: string; pump: boolean; lines: typeof waterLines; reserve: number };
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
        ![TANK, PIPE, EXTRACTOR].includes(node.blueprintId) ||
        colony.data.disabled[current.id] ||
        state.recovery?.['building:' + current.id]?.phase === 'reserved'
      )
        continue;
      if (node.blueprintId === TANK || node.blueprintId === EXTRACTOR)
        paths.push({
          source: current.id,
          pump: node.blueprintId === EXTRACTOR,
          lines: current.lines,
          reserve: current.reserve,
        });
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
    return paths.sort(
      (a, b) =>
        Number(a.pump) - Number(b.pump) ||
        a.lines.length - b.lines.length ||
        a.source.localeCompare(b.source)
    );
  }

  // Credit only the powered capacity not already used by irrigation. This is
  // throughput, not water: a lens is debited atomically when a litre is delivered.
  const pumps = new Set<string>();
  for (const refinery of sites.filter(
    (s) => s.blueprintId === REFINERY && !colony.data.disabled[s.id]
  ))
    for (const feed of waterLines.filter((line) => line.to === refinery.id))
      for (const path of paths(feed)) if (path.pump) pumps.add(path.source);
  for (const id of pumps) {
    const site = byId.get(id)!;
    const cells = availableCells(site);
    if (cells.reduce((sum, cell) => sum + cell.left, 0) < 1 - 1e-9) continue;
    const rate = 0.1 * power(site) * (colony.data.upgrades.includes('pumping') ? 1.25 : 1);
    const available = Math.max(0, rate - (circuits.get(id)?.drawn ?? 0));
    const pump = unitFor(state, id);
    const accumulated = (pump.waterExtractionCredit ?? 0) + available;
    pump.waterExtractionCredit = accumulated >= 1 - 1e-9 ? 1 : accumulated;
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
    if (unit.stock.water >= (inputs.water || 1)) {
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
        feed.status = 'No connected water source';
        continue;
      }
      feed.status = 'Need 1 L';
      for (const path of candidates) {
        const pump = path.pump ? byId.get(path.source) : undefined;
        const cells = pump ? availableCells(pump) : [];
        const credit = pump ? (unitFor(state, pump.id).waterExtractionCredit ?? 0) : 0;
        const stock = colony.data.stored[path.source] ?? 0;
        if (
          pump
            ? !power(pump) ||
              credit < 1 - 1e-9 ||
              cells.reduce((sum, cell) => sum + cell.left, 0) < path.reserve + 1 - 1e-9
            : stock + Math.min(0, circuits.get(path.source)?.storedDelta ?? 0) < path.reserve + 1
        )
          continue;
        const { spent, waterProduced, stored } = colony.data;
        let left = 1;
        const wells: NonNullable<RefineryDraws['wells']> = [];
        if (pump)
          for (const cell of cells) {
            const litres = Math.min(left, cell.left);
            if (litres <= 1e-9) continue;
            wells.push({ key: cell.key, pump: pump.id, litres });
            left -= litres;
            if (left <= 1e-9) break;
          }
        const next: RefineryDraws = {
          id: draws?.id ?? uuid(),
          tanks: [...(draws?.tanks ?? []), ...(pump ? [] : [path.source])],
          ...(pump
            ? { wells: [...(draws?.wells ?? []), ...wells] }
            : draws?.wells
              ? { wells: draws.wells }
              : {}),
        };
        colony.stage({ refineryDraws: next });
        for (const well of wells) spent[well.key] = (spent[well.key] ?? 0) + (well.litres ?? 1);
        if (pump) waterProduced[pump.id] = (waterProduced[pump.id] ?? 0) + 1;
        else stored[path.source] = stock - 1;
        draws = next;
        if (pump) unitFor(state, pump.id).waterExtractionCredit = 0;
        state.refineryReceipt = next.id;
        unit.stock.water = (unit.stock.water ?? 0) + 1;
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
