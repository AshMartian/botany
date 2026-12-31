import type { ProductionNavigation, ProductionSite, ProductionState } from './Production';
import { unitFor } from './Production';
import {
  quarryAwaitingPickup,
  type QuarryRoute,
  quarryFreightPlan,
  queueQuarryFreight,
  validQuarryRoute,
} from './QuarryFreight';
import {
  type QuarryCandidate,
  type QuarryReserve,
  discoverQuarryOre,
  quarryReserve,
  surveyQuarry,
  validateQuarry,
} from './QuarrySurvey';
import { worldPosition, localPosition, type Point2, type WorldPoint } from './Spatial';
import { lowReserve } from './SupplyRunway';

export const SCAN_SECONDS = 8;
const RETRY_SECONDS = 20;
const MOBILE_QUARRY_HOLD = 'Return Terr-C home before replacing this quarry';
const MINE_QUARRY_HOLD = 'Stop the mine and remove its lift before replacing this quarry';
export const MAX_REPLACEMENTS = 5;
export const DEPOT_RANGE = 80;
export interface QuarryOrder {
  sourceId: string;
  key: string;
  itemId: QuarryReserve['itemId'];
  routes: QuarryRoute[];
  /** Zero always requires a separate approval. Positive values are a finite purchase limit. */
  budget: number;
  wait: number;
  candidate?: QuarryCandidate;
  skip?: string;
  cursor?: number;
  hold?: string;
}
export interface QuarryOrders {
  proven?: true;
  lastDelivery?: string;
  orders: QuarryOrder[];
}
const text = (x: unknown) => typeof x === 'string' && x.length > 0;
export function validQuarryOrders(data: QuarryOrders) {
  if (!data || (data.proven !== undefined && data.proven !== true) || !Array.isArray(data.orders))
    return false;
  if (data.lastDelivery !== undefined && !text(data.lastDelivery)) return false;
  const sources = new Set<string>();
  const trucks = new Set<string>();
  for (const order of data.orders) {
    if (
      !order ||
      !text(order.sourceId) ||
      sources.has(order.sourceId) ||
      !text(order.key) ||
      !['regolith', 'iron_ore', 'silica_ore'].includes(order.itemId) ||
      !Number.isInteger(order.wait) ||
      order.wait < 0 ||
      order.wait > RETRY_SECONDS ||
      !Number.isInteger(order.budget) ||
      order.budget < 0 ||
      order.budget > MAX_REPLACEMENTS ||
      (order.budget > 0 && !data.proven) ||
      (order.cursor !== undefined && (!Number.isSafeInteger(order.cursor) || order.cursor < 0)) ||
      (order.skip !== undefined && !text(order.skip)) ||
      (order.hold !== undefined && !text(order.hold)) ||
      !Array.isArray(order.routes) ||
      !order.routes.length
    )
      return false;
    sources.add(order.sourceId);
    for (const route of order.routes) {
      if (!route || !validQuarryRoute(route) || trucks.has(route.truckId)) return false;
      trucks.add(route.truckId);
    }
    const c = order.candidate;
    if (
      c !== undefined &&
      (!c ||
        !text(c.key) ||
        c.key === order.key ||
        c.itemId !== order.itemId ||
        (c.itemId === 'regolith' ? c.oreDepositId !== undefined : !text(c.oreDepositId)) ||
        !Number.isSafeInteger(c.capacity) ||
        !Number.isSafeInteger(c.left) ||
        c.left <= 0 ||
        c.left > c.capacity ||
        !c.position ||
        ![c.position.x, c.position.y, c.position.z, c.distance].every(Number.isFinite))
    )
      return false;
  }
  return true;
}

type Site = ProductionSite & { replacesQuarryId?: string };
export interface QuarryContext {
  sites: readonly Site[];
  disabled: Record<string, boolean>;
  powered: boolean;
  navigation: ProductionNavigation;
}
export function orderFor(state: ProductionState, sourceId: string) {
  return state.quarries?.orders.find((o) => o.sourceId === sourceId);
}
export function cancelOrder(state: ProductionState, sourceId: string) {
  if (state.quarries)
    state.quarries.orders = state.quarries.orders.filter((o) => o.sourceId !== sourceId);
  // A loaded vehicle must finish its current job. Revoke any future switch,
  // without changing custody, resetting an active route or refunding the rig.
  if (state.quarryFreight)
    state.quarryFreight = state.quarryFreight.filter((h) => h.replacementId !== sourceId);
}
export function hasQuarryDepot(
  state: ProductionState,
  sites: readonly ProductionSite[],
  disabled: Record<string, boolean>,
  origin: Point2,
  point: WorldPoint
) {
  return sites.some((site) => {
    if (site.blueprintId !== 'rover_pad_01' || disabled[site.id] || reserved(state, site.id))
      return false;
    const pad = worldPosition(site, origin);
    return Math.hypot(pad.x - point.x, pad.z - point.z) <= DEPOT_RANGE;
  });
}
function reserved(state: ProductionState, id: string) {
  return state.recovery?.['building:' + id]?.phase === 'reserved';
}
export function setQuarryOrder(
  state: ProductionState,
  sites: readonly Site[],
  sourceId: string,
  truckIds: string[],
  budget: number
) {
  const site = sites.find((s) => s.id === sourceId && s.blueprintId === 'excavator_01');
  const reserve = site && quarryReserve(site, state);
  if (!reserve || reserved(state, sourceId) || sites.some((s) => s.replacesQuarryId === sourceId))
    throw Error('Select a working quarry or an assigned ore vein.');
  if (
    !Number.isInteger(budget) ||
    budget < 0 ||
    budget > MAX_REPLACEMENTS ||
    (budget && !state.quarries?.proven)
  )
    throw Error('Approve a replacement and deliver its first load to earn automatic deployment.');
  if (
    !truckIds.length ||
    state.quarries?.orders.some(
      (o) => o.sourceId !== sourceId && o.routes.some((r) => truckIds.includes(r.truckId))
    )
  )
    throw Error('Choose a Terr-D that is not reserved by another quarry.');
  const previous = orderFor(state, sourceId);
  if (
    previous &&
    previous.key === reserve.key &&
    previous.routes.length === truckIds.length &&
    previous.routes.every((r) => truckIds.includes(r.truckId))
  ) {
    // Changing the spending limit is independent of the current load. Never
    // re-authorize a changed destination or skip an in-progress survey here.
    previous.budget = budget;
    if (!budget && previous.hold && previous.candidate) delete previous.hold;
    return;
  }
  const plan = quarryFreightPlan(state, sites, sourceId, reserve.itemId, truckIds);
  if (plan.issue || !plan.routes.length) throw Error(plan.issue || 'Choose a pickup route first.');
  cancelOrder(state, sourceId);
  (state.quarries ??= { orders: [] }).orders.push({
    sourceId,
    key: reserve.key,
    itemId: reserve.itemId,
    routes: plan.routes,
    budget,
    wait: SCAN_SECONDS,
  });
}

function routeProblem(
  state: ProductionState,
  order: QuarryOrder,
  ctx: QuarryContext,
  point?: WorldPoint
) {
  if (
    order.routes.some(
      (r) =>
        ctx.disabled[r.truckId] ||
        ctx.disabled[r.destinationId] ||
        reserved(state, r.truckId) ||
        reserved(state, r.destinationId)
    )
  )
    return 'Enable the selected trucks and their destinations.';
  const candidate = point
    ? {
        id: 'proposed-quarry',
        blueprintId: 'excavator_01',
        position: localPosition(point, ctx.navigation.engineOrigin),
        globalPosition: point,
      }
    : undefined;
  return quarryFreightPlan(
    state,
    ctx.sites,
    order.sourceId,
    order.itemId,
    order.routes,
    candidate,
    ctx.navigation
  ).issue;
}
function otherClaim(state: ProductionState, order: QuarryOrder, key: string) {
  return state.quarries?.orders.some((o) => o !== order && o.candidate?.key === key);
}
function readiness(
  state: ProductionState,
  order: QuarryOrder,
  ctx: QuarryContext,
  site: ProductionSite
) {
  if (ctx.disabled[site.id] || reserved(state, site.id))
    return 'Resume this excavator before scouting.';
  if (!ctx.powered) return 'Restore grid power to continue.';
  if (
    order.budget &&
    (!state.quarries?.proven ||
      !hasQuarryDepot(
        state,
        ctx.sites,
        ctx.disabled,
        ctx.navigation.engineOrigin,
        worldPosition(site, ctx.navigation.engineOrigin)
      ))
  )
    return 'Power a Service Depot within 80 m of this quarry or switch to review.';
  return routeProblem(state, order, ctx);
}
export function dispatchProblem(state: ProductionState, expected: QuarryOrder, ctx: QuarryContext) {
  const order = orderFor(state, expected.sourceId);
  const site = ctx.sites.find((s) => s.id === expected.sourceId);
  if (!site || !order?.candidate || JSON.stringify(order) !== JSON.stringify(expected))
    return 'The plan changed. Review this quarry again.';
  const reserve = quarryReserve(site, state);
  if (!reserve || reserve.key !== order.key || reserve.itemId !== order.itemId || reserve.left)
    return 'Wait for the selected reserve to run dry.';
  if (quarryAwaitingPickup(state, site.id, order.itemId, order.routes))
    return 'Waiting for the final pickup.';
  const reason = readiness(state, order, ctx, site);
  if (reason) return reason;
  const candidate = order.candidate;
  if (otherClaim(state, order, candidate.key)) return 'Another quarry has claimed this deposit.';
  return (
    validateQuarry(candidate, site, ctx.sites, state, ctx.navigation) ||
    routeProblem(state, order, ctx, candidate.position) ||
    null
  );
}

/** The building commit and production save use separate databases. Replay this
 * edge before the first production second, including after interrupted saves. */
export function commissionQuarries(state: ProductionState, sites: readonly Site[]) {
  const retire: string[] = [];
  if (!state.quarries?.orders.length) return retire;
  for (const order of state.quarries.orders) {
    if (state.units[order.sourceId]?.mine?.enabled || state.units[order.sourceId]?.mine?.lift) {
      order.hold = MINE_QUARRY_HOLD;
      continue;
    }
    if (state.units[order.sourceId]?.terrC) {
      order.hold = MOBILE_QUARRY_HOLD;
      continue;
    }
    if (order.hold === MOBILE_QUARRY_HOLD || order.hold === MINE_QUARRY_HOLD) delete order.hold;
    const next = sites.find((s) => s.replacesQuarryId === order.sourceId);
    const candidate = order.candidate;
    if (
      !next ||
      !candidate ||
      !next.globalPosition ||
      Math.hypot(
        next.globalPosition.x - candidate.position.x,
        next.globalPosition.z - candidate.position.z
      ) > 0.01
    )
      continue;
    const unit = unitFor(state, next.id);
    if (candidate.oreDepositId) unit.oreDepositId = candidate.oreDepositId;
    queueQuarryFreight(state, order.sourceId, next.id, order.itemId, order.routes);
    retire.push(order.sourceId);
    order.sourceId = next.id;
    order.key = candidate.key;
    delete order.cursor;
    order.budget = Math.max(0, order.budget - 1);
    order.routes = order.routes.map((r) =>
      r.kind === 'belt' ? { kind: 'manual', truckId: r.truckId, destinationId: r.destinationId } : r
    );
    order.wait = SCAN_SECONDS;
    delete order.candidate;
    delete order.hold;
    delete order.skip;
  }
  return retire;
}

/** At most one terrain search and one automatic dispatch per production second.
 * No elapsed real-world time, synthetic resources or catch-up while the game is closed. */
export function advanceQuarryOrders(
  state: ProductionState,
  ctx: QuarryContext
): string | undefined {
  const book = state.quarries;
  if (!book) return;
  const delivered = state.quarryFreight?.find((h) => h.phase === 'delivered');
  if (delivered && state.quarryFreight) {
    book.lastDelivery = delivered.replacementId;
    book.proven = true;
    state.quarryFreight = state.quarryFreight.filter((h) => h.phase !== 'delivered');
  }
  let scanned = false;
  for (const order of book.orders) {
    if (state.units[order.sourceId]?.mine?.enabled || state.units[order.sourceId]?.mine?.lift) {
      order.hold = MINE_QUARRY_HOLD;
      continue;
    }
    if (state.units[order.sourceId]?.terrC) {
      order.hold = MOBILE_QUARRY_HOLD;
      continue;
    }
    if (order.hold === MOBILE_QUARRY_HOLD || order.hold === MINE_QUARRY_HOLD) delete order.hold;
    const site = ctx.sites.find((s) => s.id === order.sourceId);
    // Another tab may have committed the rig before this scene loaded it.
    if (!site) {
      const removal = state.recovery?.['building:' + order.sourceId];
      if (removal && removal.phase !== 'reserved') cancelOrder(state, order.sourceId);
      continue;
    }
    const reserve = quarryReserve(site, state);
    if (!reserve || reserve.key !== order.key || reserve.itemId !== order.itemId) {
      cancelOrder(state, order.sourceId);
      continue;
    }
    if (!lowReserve(reserve.left, reserve.capacity, 0.2)) continue;
    if (order.wait > 0 && --order.wait) continue;
    if (
      order.candidate &&
      (!order.budget ||
        reserve.left ||
        quarryAwaitingPickup(state, site.id, order.itemId, order.routes))
    )
      continue;
    if (scanned) continue;
    const issue = readiness(state, order, ctx, site);
    if (issue) {
      order.hold = issue;
      order.wait = RETRY_SECONDS;
      continue;
    }
    if (!order.candidate) {
      scanned = true;
      if (reserve.oreDepositId) discoverQuarryOre(site, state, ctx.navigation);
      order.candidate = surveyQuarry(site, ctx.sites, state, ctx.navigation, {
        cursor: order.cursor,
        onCursor: (cursor) => {
          order.cursor = cursor;
        },
        excludedKeys: book.orders
          .flatMap((o) => (o.candidate ? [o.candidate.key] : []))
          .concat(order.skip ?? []),
        canPlace: (point) => !routeProblem(state, order, ctx, point),
      });
      if (
        !order.candidate ||
        otherClaim(state, order, order.candidate.key) ||
        order.candidate.key === order.skip
      ) {
        delete order.candidate;
        order.hold = 'Checking terrain and routes again shortly. Keep both docks clear.';
        order.wait = RETRY_SECONDS;
        delete order.skip;
        continue;
      }
      delete order.hold;
      delete order.cursor;
      delete order.skip;
    }
    if (
      order.budget &&
      !reserve.left &&
      !quarryAwaitingPickup(state, site.id, order.itemId, order.routes)
    ) {
      order.wait = RETRY_SECONDS;
      return order.sourceId;
    }
  }
}
