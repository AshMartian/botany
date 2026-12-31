import { conveyorPaths } from './ConveyorNetwork';
import { getItemDisplayName as label } from '../inventory/ItemIconRegistry';
import { CraftingRegistry } from '../building/CraftingRecipe';
import { eligibleHauler } from './BuildFreight';
import { switchAutopilot, onFreightRoad } from './FreightOrders';
import { goalBelt, goalIncoming, manualGoalRoute } from './GoalFreight';
import type { ProductionGoal } from './GoalRoutes';
import { refreshStorageGoal, STOCK_CAPACITY, storageTargets } from './StorageGoals';
import { ROVER_DRIVE } from './GroundNavigation';
import { oreTargetAt } from './OreTargets';
import {
  productionItemIds,
  bufferCapacity,
  usedCapacity,
  recipeInputs,
  unitFor,
  type ProductionSite,
  type ProductionState,
  type ProductionUnit,
} from './Production';
import { REFINERY, metals, refineryRoutes, releaseIdleOrder, starterRefinery } from './Refinery';
import { worldPosition, type Point2 } from './Spatial';

const MINER = 'excavator_01',
  BENCH = 'replicator_01';

export function validGoalRecipe(id: string, level = Infinity) {
  const r = CraftingRegistry.getById(id);
  return !!r && !r.retired && !r.requiresFactory && !r.poweredOnly && (r.level ?? 1) <= level;
}

export function validateGoal(unit: ProductionUnit) {
  const g = unit.goal;
  const id = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 256;
  if (
    g !== undefined &&
    (!g ||
      !validGoalRecipe(g.recipeId) ||
      !Number.isInteger(g.batches) ||
      g.batches < 1 ||
      g.batches > 100 ||
      !Number.isInteger(g.remaining) ||
      g.remaining < 0 ||
      g.remaining > g.batches ||
      (g.storage !== undefined &&
        (!g.storage ||
          !id(g.storage.id) ||
          g.batches !== 1 ||
          !Number.isSafeInteger(g.storage.target) ||
          g.storage.target < 1 ||
          g.storage.target > STOCK_CAPACITY)) ||
      !Array.isArray(g.routes) ||
      g.routes.length > 64 ||
      g.routes.some(
        (r) =>
          !r ||
          !id(r.from) ||
          !id(r.to) ||
          !productionItemIds().includes(r.item) ||
          r.from === r.to ||
          !Number.isSafeInteger(r.amount) ||
          r.amount < 0
      ) ||
      (g.blocked !== undefined && typeof g.blocked !== 'boolean') ||
      (g.status !== undefined && typeof g.status !== 'string') ||
      [g.miner, g.refinery, g.hauling].some((v) => v !== undefined && !id(v)))
  )
    return false;
  const saved = unit.goalDrill;
  return (
    (unit.supplyFor === undefined || id(unit.supplyFor)) &&
    (saved === undefined ||
      (!!saved &&
        id(saved.owner) &&
        (saved.deposit === undefined || id(saved.deposit)) &&
        (saved.cursor === undefined ||
          (Number.isSafeInteger(saved.cursor) && saved.cursor >= 0 && saved.cursor <= 512)) &&
        (saved.held === undefined || typeof saved.held === 'boolean')))
  );
}

export function goalRemovalBlock(state: ProductionState, id: string) {
  const u = state.units[id];
  if (storageTargets(state, id).length) return 'Stop the Replicator storage target first.';
  if (u?.drill?.item || u?.drill?.phase === 'return') return 'Wait for Terr-C to dock.';
  if (u?.goal?.storage || u?.goal?.remaining || u?.goalDrill || u?.supplyFor)
    return 'Stop the Replicator goal first.';
}
export function stopGoal(state: ProductionState, owner: string) {
  const unit = state.units[owner];
  if (unit) {
    if (unit.goal?.storage && !unit.batches && unit.status === 'Monitoring storage')
      unit.status = 'Select recipe and batches';
    delete unit.goal;
  }
  for (const u of Object.values(state.units)) {
    if (u.supplyFor === owner) {
      releaseIdleOrder(u);
      if (!u.batches) u.status = 'Select recipe and batches';
      delete u.supplyFor;
    }
    if (u.goalDrill?.owner === owner) returnDrill(u);
  }
}

function returnDrill(u: ProductionUnit) {
  const prior = u.goalDrill;
  if (!prior || u.drill?.item) return;
  if (u.drill?.travel && u.oreDepositId !== prior.deposit) {
    u.drill.phase = 'return';
    u.progress = 0;
    prior.held = false;
    return;
  }
  if (u.oreDepositId !== prior.deposit) {
    u.oreDepositId = prior.deposit;
    u.oreCursor = prior.cursor;
    delete u.drill;
    u.progress = 0;
  }
  delete u.goalDrill;
}

function automaticBatch(u: ProductionUnit, owner: string, recipe: string) {
  u.recipeId = recipe;
  u.batches = 1;
  u.automatic = true;
  u.supplyFor = owner;
}

function available(u?: ProductionUnit) {
  return !u?.batches || (!!u.automatic && !u.progress && !u.upcoming?.length);
}

// Expand only the next unpaid cycle. As soon as a component is made, the actual
// stock (including surplus per batch) determines what remains to be done.
function nextAssembly(
  recipe: string,
  stock: Record<string, number>,
  level: number,
  hasSupply: (item: string) => boolean
) {
  const seen = new Set<string>();
  while (!seen.has(recipe)) {
    seen.add(recipe);
    const missing = Object.entries(recipeInputs(recipe)).find(([item, n]) => {
      if ((stock[item] ?? 0) >= n || hasSupply(item)) return false;
      return CraftingRegistry.getAllRecipes().some(
        (r) => r.outputItemId === item && validGoalRecipe(r.id, level)
      );
    });
    if (!missing) break;
    const part = CraftingRegistry.getAllRecipes().find(
      (r) => r.outputItemId === missing[0] && validGoalRecipe(r.id, level)
    );
    if (!part) break;
    recipe = part.id;
  }
  return recipe;
}

export function finishGoalBatch(unit: ProductionUnit, recipeId: string) {
  const g = unit.goal;
  if (unit.supplyFor && g?.remaining && !g.storage && recipeId === g.recipeId) {
    g.remaining--;
    if (!g.remaining) {
      delete g.blocked;
      g.status = 'Goal complete';
      g.routes = [];
    }
  }
  delete unit.supplyFor;
}

export function planGoals(
  state: ProductionState,
  sites: readonly ProductionSite[],
  power: (site: ProductionSite) => number,
  origin: Point2,
  level: number
) {
  const active = sites.filter(
    (s) =>
      s.blueprintId === BENCH &&
      (state.units[s.id]?.goal?.remaining || state.units[s.id]?.goal?.storage)
  );
  const units = Object.values(state.units);
  if (!active.length && !units.some((u) => u.goalDrill || u.supplyFor || u.goalHaul)) return;
  const idle = new Set<ProductionUnit>();
  for (const u of units) {
    if (u.supplyFor && (!u.progress || !u.automatic)) {
      releaseIdleOrder(u);
      delete u.supplyFor;
    }
    if (u.goalDrill) {
      if (!active.some((s) => s.id === u.goalDrill?.owner)) returnDrill(u);
      else u.goalDrill.held = !u.drill?.item;
    }
    if (u.goalHaul) idle.add(u);
  }
  for (const site of active.sort((a, b) => a.id.localeCompare(b.id))) {
    const unit = state.units[site.id];
    if (!unit.goal) continue;
    const g = unit.goal;
    delete g.hauling;
    const previous = g.routes;
    g.routes = [];
    delete g.blocked;
    g.status = planCycle(state, sites, site, unit, g, power, origin, level, idle);
    // Keep already satisfied inputs at the receiver until consumed.
    for (const r of previous)
      if (
        !g.routes.some((n) => n.to === r.to && n.item === r.item) &&
        (state.units[r.to]?.stock[r.item] ?? 0) > 0 &&
        recipeInputs(state.units[r.to]?.recipeId ?? g.recipeId)[r.item]
      )
        g.routes.push({ ...r, amount: 0 });
  }
  for (const u of units) {
    if (u.goalDrill?.held && !state.units[u.goalDrill.owner]?.goal?.remaining) returnDrill(u);
    if (u.goalDrill?.held && u.drill?.travel) {
      u.drill.phase = 'return';
      u.progress = 0;
    }
  }
  for (const truck of idle) {
    if (truck.motion?.bore || onFreightRoad(truck)) continue;
    if (truck.autopilot && !truck.buildHaul) switchAutopilot(truck, false);
    delete truck.goalHaul;
  }
}

function planCycle(
  state: ProductionState,
  sites: readonly ProductionSite[],
  bench: ProductionSite,
  unit: ProductionUnit,
  g: ProductionGoal,
  power: (site: ProductionSite) => number,
  origin: Point2,
  level: number,
  idle: Set<ProductionUnit>
) {
  // A waiting order can have healthy freight in transit. Report only a
  // required intervention as a fault, without parsing the displayed text.
  const block = (message: string) => {
    g.blocked = true;
    return message;
  };
  const distance = (a: ProductionSite, b: ProductionSite) => {
    const p = worldPosition(a, origin),
      q = worldPosition(b, origin);
    return Math.hypot(p.x - q.x, p.z - q.z);
  };
  const local = sites.filter(
    (s) =>
      s.id !== bench.id &&
      distance(s, bench) <= ROVER_DRIVE.range &&
      state.recovery?.['building:' + s.id]?.phase !== 'reserved' &&
      power(s) > 0
  );
  const trucks = local.filter(
    (s) =>
      eligibleHauler(state, s, {}) &&
      !state.units[s.id]?.goalOptOut &&
      !state.units[s.id]?.buildHaul &&
      !state.units[s.id]?.motion?.bore
  );
  const rover = (a: ProductionSite, b: ProductionSite) =>
    trucks.find((t) => distance(t, a) <= ROVER_DRIVE.range && distance(t, b) <= ROVER_DRIVE.range);
  const belt = (a: ProductionSite, b: ProductionSite, item: string) =>
    goalBelt(state, a.id, b.id, item, false, sites);
  function missingRoute(a: ProductionSite, b: ProductionSite, item: string) {
    if (goalBelt(state, a.id, b.id, item, true, sites)) {
      const paused = conveyorPaths(state, a.id, item, true).some(
        (path) => path[path.length - 1].to === b.id && path.some((l) => l.paused)
      );
      return paused
        ? 'Resume the ' + label(item) + ' belt'
        : 'Restore the ' + label(item) + ' belt share';
    }
    return 'Connect a ' + label(item) + ' belt or add Terr-D';
  }
  const route = (a: ProductionSite, b: ProductionSite, item: string, n: number) => {
    const amount = Math.max(0, n - (state.units[b.id]?.stock[item] ?? 0));
    if (a.id !== bench.id) g.routes.push({ from: a.id, to: b.id, item, amount });
    if (!amount || belt(a, b, item)) return true;
    if (goalBelt(state, a.id, b.id, item, true, sites)) return false;
    const truck = rover(a, b);
    if (!truck) return false;
    const t = unitFor(state, truck.id);
    if (!t.autopilot) {
      switchAutopilot(t, true);
      t.goalHaul = true;
    }
    idle.delete(t);
    g.hauling = truck.id;
    return true;
  };
  const incoming = (to: string, item: string) => goalIncoming(state, to, item);
  const rank = (a: ProductionSite, b: ProductionSite, item: string) =>
    belt(a, b, item) ? 0 : !goalBelt(state, a.id, b.id, item, true, sites) && rover(a, b) ? 1 : 2;
  const stocked = (to: ProductionSite, item: string) =>
    local
      .filter(
        (s) =>
          s.id !== to.id &&
          ['storage_depot_01', MINER, REFINERY, 'polar_harvester_01'].includes(s.blueprintId) &&
          (state.units[s.id]?.stock[item] ?? 0) > 0 &&
          rank(s, to, item) < 2 &&
          (s.blueprintId !== REFINERY || metals.some((m) => m === item))
      )
      .sort(
        (a, b) => rank(a, to, item) - rank(b, to, item) || distance(a, to) - distance(b, to)
      )[0];
  const deliveryStatus = (supply: ProductionSite, to: ProductionSite, item: string) => {
    const path = conveyorPaths(state, supply.id, item).find(
      (path) => path[path.length - 1].to === to.id
    );
    const line = path?.[0];
    if (line && path) {
      if (path.some((l) => l.reserve >= state.units[supply.id].stock[item]))
        return block('Lower the ' + label(item) + ' belt reserve');
      if (
        line.status &&
        !line.drive &&
        line.status !== 'Cargo en route' &&
        line.status !== 'Input supplied' &&
        line.status !== 'Waiting for stock'
      )
        return block('Belt · ' + line.status);
      return 'Belt · ' + label(item);
    }
    const t = g.hauling && state.units[g.hauling];
    if (t && t.blockedJobs?.length) return block('Terr-D · ' + t.blockedJobs[0].reason);
    if (t && t.service) return 'Terr-D · ' + (t.status || 'Charging');
    return 'Terr-D · ' + label(item);
  };
  const carry = (to: ProductionSite, item: string, n: number) => {
    const supply = stocked(to, item);
    if (supply && route(supply, to, item, n)) return deliveryStatus(supply, to, item);
    if (incoming(to.id, item) > 0) {
      const truck = Object.values(state.units).find(
        (t) => t.destinationId === to.id && t.cargo?.itemId === item
      );
      if (truck) idle.delete(truck);
      return label(item) + ' in transit';
    }
    return '';
  };
  const miners = local.filter(
    (s) =>
      s.blueprintId === MINER &&
      !state.units[s.id]?.borer &&
      (!state.units[s.id]?.goalDrill || state.units[s.id].goalDrill?.owner === bench.id)
  );
  const minerFor = (to: ProductionSite, item: string) =>
    miners
      .filter(
        (s) =>
          item === 'regolith' ||
          oreTargetAt(s, state.ore, item, state.units[s.id]?.oreDepositId)?.assignable
      )
      .sort(
        (a, b) =>
          rank(a, to, item) - rank(b, to, item) ||
          Number(b.id === g.miner) - Number(a.id === g.miner) ||
          distance(a, to) - distance(b, to)
      )[0];
  function dig(to: ProductionSite, item: string, n: number) {
    const miner = minerFor(to, item);
    if (!miner)
      return block(
        !miners.length ? 'Build or power Terr-C' : 'Survey ' + label(item) + ' 6–24 m from Terr-C'
      );
    if (!route(miner, to, item, n)) return block(missingRoute(miner, to, item));
    const m = unitFor(state, miner.id);
    const deposit =
      item === 'regolith'
        ? undefined
        : oreTargetAt(miner, state.ore, item, m.oreDepositId)?.deposit.id;
    if (m.oreDepositId !== deposit && m.drill?.item) return 'Terr-C returning to station';
    if (m.oreDepositId !== deposit && m.drill?.travel) {
      m.drill.phase = 'return';
      m.progress = 0;
      return 'Terr-C returning to station';
    }
    m.goalDrill ??= { owner: bench.id, deposit: m.oreDepositId, cursor: m.oreCursor };
    if (m.oreDepositId !== deposit) {
      delete m.drill;
      m.oreDepositId = deposit;
      m.progress = 0;
      m.oreCursor = 0;
    }
    m.goalDrill.held = false;
    g.miner = miner.id;
    if (usedCapacity(m) >= bufferCapacity(MINER)) return block('Empty the Terr-C output buffer');
    if (
      m.status &&
      /Clear the tracks|Load the local terrain|Return to the surveyed vein|blocked|relocate|unavailable|exhausted/i.test(
        m.status
      )
    )
      return block('Terr-C · ' + m.status);
    return 'Terr-C · ' + label(item);
  }

  const balance = refreshStorageGoal(state, bench.id, g);
  if (balance && g.storage) {
    const depot = sites.find((s) => s.id === g.storage?.id && s.blueprintId === 'storage_depot_01');
    if (
      !depot ||
      distance(bench, depot) > ROVER_DRIVE.range ||
      state.recovery?.['building:' + depot.id]?.phase === 'reserved'
    )
      return block('Storage unavailable · choose another zone');
    if (!balance.deficit) return 'Stocked · watching supply';
    if (!balance.needed)
      return balance.incoming ? 'Terr-D · delivering to storage' : block('Make room in storage');
    if (!power(depot)) return block('Power the Storage Zone');
    if (!power(bench)) return block('Power the Replicator');
    const item = balance.item;
    const manual =
      !goalBelt(state, bench.id, depot.id, item, true, sites) &&
      manualGoalRoute(state, bench.id, depot.id, item);
    if (!manual && rank(bench, depot, item) === 2) return block(missingRoute(bench, depot, item));
    if ((unit.stock[item] ?? 0) > 0) {
      if (manual) return 'Terr-D · manual delivery';
      if (!route(bench, depot, item, g.storage.target))
        return block(missingRoute(bench, depot, item));
      return deliveryStatus(bench, depot, item);
    }
  }
  if (!power(bench)) return block('Power the Replicator');
  if (!validGoalRecipe(g.recipeId, level)) return block('Recipe locked');
  if (unit.batches && unit.supplyFor !== bench.id && !available(unit))
    return 'After current orders';
  const recipe =
    unit.progress && unit.recipeId
      ? unit.recipeId
      : nextAssembly(
          g.recipeId,
          unit.stock,
          level,
          (id) => !!incoming(bench.id, id) || !!stocked(bench, id)
        );
  automaticBatch(unit, bench.id, recipe);
  for (const [item, n] of Object.entries(recipeInputs(recipe))) {
    if ((unit.stock[item] ?? 0) >= n) continue;
    if (usedCapacity(unit) >= bufferCapacity(BENCH)) return block('Empty the Replicator buffer');
    const moving = carry(bench, item, n);
    if (moving) return moving;
    if (item === 'regolith') return dig(bench, item, n);
    const metal = metals.find((m) => m === item);
    if (!metal) return block('Supply ' + label(item) + ' to Replicator');
    const refineries = local.filter((s) => s.blueprintId === REFINERY);
    const mill = refineries
      .filter((s) => {
        const u = state.units[s.id];
        return (
          (!u?.supplyFor && available(u) && u?.refinery?.auto !== false) ||
          u?.supplyFor === bench.id
        );
      })
      .sort(
        (a, b) =>
          rank(a, bench, item) - rank(b, bench, item) ||
          Number(b.id === g.refinery) - Number(a.id === g.refinery) ||
          distance(a, bench) - distance(b, bench)
      )[0];
    if (!mill)
      return block(refineries.length ? 'Set a free Refinery to Auto' : 'Build or power a Refinery');
    if (!route(mill, bench, item, n)) return block(missingRoute(mill, bench, item));
    const m = unitFor(state, mill.id);
    const [primary, wet] = refineryRoutes(metal);
    const raw = metal === 'iron' ? 'iron_ore' : 'silica_ore';
    const wetAllowed = wet && (m.refinery ?? starterRefinery).allowRegolith;
    const ore =
      wet &&
      ((m.stock[raw] ?? 0) + incoming(mill.id, raw) >= 2 ||
        stocked(mill, raw) ||
        minerFor(mill, raw));
    const work = m.progress && m.recipeId ? m.recipeId : wetAllowed && !ore ? wet : primary;
    automaticBatch(m, bench.id, work);
    g.refinery = mill.id;
    for (const [input, count] of Object.entries(recipeInputs(work))) {
      if ((m.stock[input] ?? 0) >= count) continue;
      if (usedCapacity(m) >= bufferCapacity(REFINERY)) return block('Empty the Refinery buffer');
      const travel = carry(mill, input, count);
      if (travel) return travel;
      if (input === 'water') return block('Feed Water to Refinery or survey ' + label(raw));
      return dig(mill, input, count);
    }
    return 'Refinery · ' + label(item);
  }
  if (unit.status === 'Output buffer full') return block('Empty the Replicator buffer');
  return 'Making ' + label(CraftingRegistry.getById(recipe)?.outputItemId ?? recipe);
}
