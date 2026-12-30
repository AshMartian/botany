import { workAt } from './Worksite';
import type { SiteLine } from '../building/SitePlan';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import { ingredientId } from './FactoryBays';
import { onFreightRoad, setManualFreight, switchAutopilot } from './FreightOrders';
import type { ProductionSite, ProductionState, ProductionUnit } from './Production';

type Stock = Record<string, number>;
// The request is a stock target. Only a belt settlement or a dock operation
// moves material. Store identifiers rather than copies of buffers or cargo.
export interface BuildFreight {
  siteId?: string;
  cost: Stock;
  /** Accessible materials outside the haul network (pack and longer-range building stock). */
  pack: Stock;
  area: string[];
  stores: string[];
  jobs: { id: string; recipeId: string }[];
}

export function sameCost(a: Stock, b: Stock) {
  return (
    Object.keys(a).length === Object.keys(b).length &&
    Object.entries(a).every(([id, n]) => b[id] === n)
  );
}
export function validBuildFreight(value: unknown, items: string[]) {
  if (value === undefined) return true;
  const stock = (v: unknown) =>
    v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.entries(v).every(([id, q]) => items.includes(id) && Number.isSafeInteger(q) && q >= 0);
  const ids = (v: unknown) =>
    Array.isArray(v) && v.every((id) => typeof id === 'string') && new Set(v).size === v.length;
  return (
    Array.isArray(value) &&
    value.every(
      (d) =>
        d &&
        stock(d.cost) &&
        Object.values(d.cost).every((q) => Number(q) > 0) &&
        Object.keys(d.cost).length > 0 &&
        stock(d.pack) &&
        ids(d.area) &&
        (d.siteId === undefined || (typeof d.siteId === 'string' && d.area.includes(d.siteId))) &&
        ids(d.stores) &&
        d.stores.every((id: string) => d.area.includes(id)) &&
        Array.isArray(d.jobs) &&
        d.jobs.every(
          (j: BuildFreight['jobs'][number]) =>
            j && d.area.includes(j.id) && !!CraftingRegistry.getById(j.recipeId)
        )
    )
  );
}
export function buildInput(d: BuildFreight, site: string, item: string) {
  return d.jobs.some(
    (j) =>
      j.id === site &&
      Object.keys(CraftingRegistry.getById(j.recipeId)?.inputs ?? {}).some(
        (name) => ingredientId(name) === item
      )
  );
}
export function buildReserve(unit: ProductionUnit | undefined, item: string) {
  if (!unit) return 0;
  let quantity = 0;
  for (const [index, order] of (unit.bays ?? [unit]).entries()) {
    if (!order?.batches) continue;
    const feeds = unit.belts?.filter((b) => b.to === index && b.item === item) ?? [];
    if (feeds.length && !feeds.some((b) => b.from === -1)) continue;
    let need = 0;
    for (const job of [order, ...(order.upcoming ?? [])]) {
      if (!job.recipeId) continue;
      const recipe = CraftingRegistry.getById(job.recipeId);
      for (const [name, n] of Object.entries(recipe?.inputs ?? {}))
        if (ingredientId(name) === item) need += n * job.batches;
    }
    const held = feeds.reduce(
      (n, b) => n + (b.cargo?.quantity ?? 0),
      unit.bays?.[index]?.received?.[item] ?? 0
    );
    quantity += Math.max(0, need - held);
  }
  return quantity;
}
// Only affect runs that actually supply an ingredient or return a requested item.
export function buildBelt(request: BuildFreight, line: SiteLine) {
  if (line.kind !== 'belt' || !request.area.includes(line.from) || !request.area.includes(line.to))
    return false;
  return buildTarget(request, line.to, line.item);
}
function buildTarget(request: BuildFreight, to: string, item: string) {
  return (
    (to === request.siteId && !!request.cost[item]) ||
    buildInput(request, to, item) ||
    (request.stores.includes(to) &&
      (!!request.cost[item] || request.jobs.some((j) => buildInput(request, j.id, item))))
  );
}

// Allocate each depot slot and each item once across all the requested jobs.
// Staging is part of the enqueue transaction. Subsequent ticks cannot debit the pack.
export function planBuildStaging(
  state: ProductionState,
  request: BuildFreight,
  stock: Stock,
  rover: boolean,
  siteNeeds: Stock = {}
) {
  const pack = { ...stock };
  const deposits: { depot: string; item: string; quantity: number }[] = [];
  const stores = request.stores.map((id) => ({
    id,
    stock: { ...state.units[id]?.stock },
    space: bufferCapacity('storage_depot_01') - usedCapacity(state.units[id]),
  }));
  // Reserve processor inputs first. A site can use the remaining loose stock
  // from the same depot, including when the player refreshes an existing order.
  function allocate(item: string, needed: number, processor?: string) {
    if (!pack[item] || needed <= 0) return;
    const feeds = processor
      ? state.lines?.filter(
          (l) => l.kind === 'belt' && l.to === processor && (l.auto || l.item === item)
        )
      : undefined;
    const eligible = stores.filter((store) =>
      feeds?.length
        ? feeds.some((l) => l.from === store.id)
        : rover &&
          !state.lines?.some(
            (l) => l.kind === 'belt' && l.from === store.id && (l.auto || l.item === item)
          )
    );
    for (const depot of eligible) {
      const used = Math.min(needed, depot.stock[item] ?? 0);
      needed -= used;
      depot.stock[item] = (depot.stock[item] ?? 0) - used;
    }
    for (const depot of eligible) {
      const quantity = Math.min(needed, pack[item], depot.space);
      if (quantity <= 0) continue;
      deposits.push({ depot: depot.id, item, quantity });
      depot.space -= quantity;
      pack[item] -= quantity;
      needed -= quantity;
    }
  }
  for (const id of new Set(request.jobs.map((j) => j.id))) {
    const unit = state.units[id];
    if (!unit) continue;
    for (const item of Object.keys(pack)) {
      if (!pack[item] || !buildInput(request, id, item)) continue;
      const arriving = Object.values(state.units).reduce(
        (q, u) => q + (u.destinationId === id && u.cargo?.itemId === item ? u.cargo.quantity : 0),
        0
      );
      allocate(item, buildReserve(unit, item) - (unit.stock[item] ?? 0) - arriving, id);
    }
  }
  if (rover && request.siteId) for (const [item, n] of Object.entries(siteNeeds)) allocate(item, n);
  return deposits;
}

export function eligibleHauler(
  state: ProductionState,
  site: ProductionSite,
  disabled: Record<string, boolean>
) {
  const unit = state.units[site.id];
  return (
    site.blueprintId === 'hauler_01' &&
    !disabled[site.id] &&
    state.recovery?.['building:' + site.id]?.phase !== 'reserved' &&
    (unit?.autopilot
      ? !unit.stopAfterDelivery
      : !unit?.sourceId &&
        !unit?.destinationId &&
        !unit?.cargo &&
        !unit?.service &&
        !onFreightRoad(unit))
  );
}

export function startBuildFreight(
  state: ProductionState,
  sites: readonly ProductionSite[],
  request: BuildFreight,
  disabled: Record<string, boolean> = {}
) {
  state.buildFreight = [
    ...(state.buildFreight ?? []).filter((d) =>
      request.siteId ? request.siteId !== d.siteId : d.siteId || !sameCost(d.cost, request.cost)
    ),
    request,
  ];
  for (const site of sites) {
    if (!request.area.includes(site.id) || !eligibleHauler(state, site, disabled)) continue;
    const unit = (state.units[site.id] ??= { stock: {}, progress: 0, batches: 0 });
    if (unit.autopilot) continue;
    switchAutopilot(unit, true);
    unit.buildHaul = true;
  }
}
// Structure payments reach farther than trucks. Credit other accessible depots
// toward the goal without dispatching a vehicle to them or counting a depot twice.
export function refreshBuildStock(
  state: ProductionState,
  pack: Stock,
  sources: readonly ProductionSite[]
) {
  for (const d of state.buildFreight ?? []) {
    if (d.siteId) continue;
    const outside = sources.filter(
      (s) => !d.stores.includes(s.id) && state.recovery?.['building:' + s.id]?.phase !== 'reserved'
    );
    d.pack = Object.fromEntries(
      Object.keys(d.cost).map((item) => [
        item,
        outside.reduce((sum, s) => sum + (state.units[s.id]?.stock[item] ?? 0), pack[item] ?? 0),
      ])
    );
  }
}

export function finishBuildFreight(state: ProductionState, sites: readonly ProductionSite[]) {
  if (!state.buildFreight) return;
  const available = new Set(
    sites
      .filter(
        (s) =>
          s.blueprintId === 'storage_depot_01' &&
          state.recovery?.['building:' + s.id]?.phase !== 'reserved'
      )
      .map((s) => s.id)
  );
  state.buildFreight = state.buildFreight.filter((d) => {
    if (d.siteId) {
      const site = workAt(state, d.siteId);
      return (
        site && Object.entries(site.required).some(([item, q]) => (site.delivered[item] ?? 0) < q)
      );
    }
    return Object.entries(d.cost).some(
      ([item, q]) =>
        d.stores.reduce(
          (n, id) => n + (available.has(id) ? (state.units[id]?.stock[item] ?? 0) : 0),
          d.pack[item] ?? 0
        ) < q
    );
  });
  let windingDown = false;
  for (const [id, u] of Object.entries(state.units)) {
    if (!u.buildHaul || state.buildFreight.some((d) => d.area.includes(id))) continue;
    if (u.cargo || onFreightRoad(u)) {
      windingDown = true;
      continue;
    }
    setManualFreight(u);
  }
  if (!state.buildFreight.length && !windingDown) delete state.buildFreight;
}

export function deliveryView(
  state: ProductionState,
  sites: readonly ProductionSite[],
  cost: Stock,
  siteId?: string
) {
  const request = state.buildFreight?.find((d) =>
    siteId ? d.siteId === siteId : !d.siteId && sameCost(d.cost, cost)
  );
  const routes: {
    id: string;
    kind: 'belt' | 'rover';
    from: string;
    to: string;
    item: string;
    amount: number;
    active: boolean;
    blocked: boolean;
    status: string;
  }[] = [];
  if (!request) return { request, routes };
  for (const line of state.lines ?? []) {
    if (!buildBelt(request, line)) continue;
    const stock = state.units[line.from]?.stock[line.item] ?? 0;
    const reserved = stock > 0 && stock <= line.reserve && line.status === 'Waiting for stock';
    const active = !line.paused && !!line.drive && line.status === 'Moving';
    const status = line.paused
      ? 'Paused'
      : reserved
        ? 'Reserved · keep ' + line.reserve
        : (line.status ?? 'Waiting');
    routes.push({
      id: line.id,
      kind: 'belt',
      from: line.from,
      to: line.to,
      item: line.item,
      amount: 0,
      active,
      blocked: !active && /off|paused|full|closed|unavailable|lost|reserved/i.test(status),
      status,
    });
  }
  for (const s of sites) {
    if (!request.area.includes(s.id) || s.blueprintId !== 'hauler_01') continue;
    const u = state.units[s.id];
    if (!u?.autopilot) continue;
    const item = u.cargo?.itemId ?? u.itemId ?? '';
    const from = u.sourceId ?? '',
      to = u.destinationId ?? '';
    const message = (u.status ?? u.dispatchReason ?? 'Waiting').replace(/^Autopilot · /, '');
    const blocked =
      /block|no clear|clear space|unloaded|not loaded|no road exit|stop missing|cargo held|offline|power|paused|full|charge|exhausted|road changed|unavailable|80 m|battery|no match|obstruct|return belt|range/i.test(
        message
      );
    if (!from && (!blocked || !u.buildHaul)) continue;
    if (from && !buildTarget(request, to, item)) continue;
    const active =
      !!from && !blocked && !!u.motion?.path[u.motion.waypoint] && u.motion.phase.startsWith('to-');
    routes.push({
      id: s.id,
      kind: 'rover',
      from,
      to,
      item,
      amount: u.cargo?.quantity ?? 0,
      active,
      blocked,
      status: blocked
        ? message
        : u.motion?.phase === 'loading'
          ? 'Loading'
          : !u.cargo
            ? 'Pickup'
            : u.motion?.phase === 'unloading'
              ? 'Unloading'
              : 'Delivery',
    });
  }
  return { request, routes };
}
