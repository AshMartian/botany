import { activeFreight, onFreightRoad, setManualFreight, type FreightRoute } from './FreightOrders';
import { groundDistance, planDockRoute, ROVER_DRIVE } from './GroundNavigation';
import { haulDock, haulDrive } from './HaulEnvironment';
import { bufferMismatch } from './PlanetIndustry';
import { worldPosition } from './Spatial';
import type {
  ProductionNavigation,
  ProductionSite,
  ProductionState,
  ProductionUnit,
} from './Production';

/** A player's selection. It is also the snapshot checked again after payment. */
export interface QuarryRoute {
  truckId: string;
  destinationId: string;
  kind: 'manual' | 'autopilot' | 'belt';
  lineId?: string;
}

export interface QuarryHandoff extends QuarryRoute {
  sourceId: string;
  replacementId: string;
  itemId: string;
  phase: 'waiting' | 'assigned' | 'delivered';
}

const id = (v: unknown) => typeof v === 'string' && !!v && !Object.hasOwn(Object.prototype, v);

export function validQuarryRoute(route: QuarryRoute): boolean {
  return (
    !!route &&
    id(route.truckId) &&
    id(route.destinationId) &&
    route.truckId !== route.destinationId &&
    (route.kind === 'belt'
      ? id(route.lineId)
      : (route.kind === 'manual' || route.kind === 'autopilot') && route.lineId === undefined)
  );
}

export function validQuarryFreight(jobs: QuarryHandoff[]): boolean {
  return (
    Array.isArray(jobs) &&
    jobs.every(
      (job) =>
        validQuarryRoute(job) &&
        id(job.sourceId) &&
        id(job.replacementId) &&
        new Set([job.sourceId, job.replacementId, job.destinationId, job.truckId]).size === 4 &&
        ['regolith', 'iron_ore', 'silica_ore'].includes(job.itemId) &&
        ['waiting', 'assigned', 'delivered'].includes(job.phase)
    ) &&
    new Set(jobs.map((job) => job.truckId)).size === jobs.length
  );
}

function available(state: ProductionState, site?: ProductionSite): site is ProductionSite {
  return !!site && state.recovery?.['building:' + site.id]?.phase !== 'reserved';
}

function idle(truck?: ProductionUnit) {
  return (
    !truck?.autopilot &&
    !truck?.cargo &&
    !truck?.sourceId &&
    !truck?.destinationId &&
    !truck?.itemId &&
    !onFreightRoad(truck)
  );
}

function supplies(route: FreightRoute | undefined, sourceId: string, itemId: string) {
  return route?.sourceId === sourceId && route.itemId === itemId;
}

function outlet(state: ProductionState, sourceId: string, itemId: string) {
  return (
    state.lines?.filter(
      (line) =>
        line.kind === 'belt' && line.from === sourceId && line.item === itemId && !line.paused
    ) ?? []
  );
}

/** External belts debit and deliver in one tick. A reserve deliberately stays
 * at the original site and must not block replacement indefinitely. */
export function quarryAwaitingPickup(
  state: ProductionState,
  sourceId: string,
  itemId: string,
  routes: readonly QuarryRoute[]
) {
  const stock = state.units[sourceId]?.stock[itemId] ?? 0;
  if (!stock || routes.some((route) => route.kind !== 'belt')) return stock > 0;
  const lines = outlet(state, sourceId, itemId);
  return !lines.length || lines.some((line) => stock > line.reserve);
}

/** Paid belts stay in place. An idle truck is offered only to serve their original receiver. */
export function quarryTruckOptions(
  state: ProductionState,
  sites: readonly ProductionSite[],
  sourceId: string,
  itemId: string
): QuarryRoute[] {
  const live = new Map(sites.filter((s) => available(state, s)).map((s) => [s.id, s]));
  const options: QuarryRoute[] = [];
  if (live.get(sourceId)?.blueprintId !== 'excavator_01') return options;
  const belts = outlet(state, sourceId, itemId).filter((line) => live.has(line.to));
  let next = 0;
  for (const { id: truckId, blueprintId } of live.values()) {
    if (
      blueprintId !== 'hauler_01' ||
      state.quarryFreight?.some((h) => h.truckId === truckId && h.phase !== 'delivered')
    )
      continue;
    const truck = state.units[truckId];
    const route =
      truck && [truck.manualRoute, activeFreight(truck)].find((r) => supplies(r, sourceId, itemId));
    if (route && !truck.stopAfterDelivery && live.has(route.destinationId)) {
      options.push({
        truckId,
        destinationId: route.destinationId,
        kind: truck.autopilot ? 'autopilot' : 'manual',
      });
    } else if (belts.length && idle(truck)) {
      const line = belts[next++ % belts.length];
      options.push({ truckId, destinationId: line.to, kind: 'belt', lineId: line.id });
    }
  }
  return options;
}

// Autopilot may legitimately have completed an order between approval and deployment.
// A parked truck or a changed manual route is a withdrawal of consent.
function unchanged(state: ProductionState, route: QuarryRoute, sourceId: string, itemId: string) {
  const truck = state.units[route.truckId];
  if (route.kind === 'belt')
    return (
      idle(truck) &&
      outlet(state, sourceId, itemId).some(
        (l) => l.id === route.lineId && l.to === route.destinationId
      )
    );
  if (route.kind === 'autopilot') return truck?.autopilot && !truck.stopAfterDelivery;
  return (
    truck &&
    !truck.autopilot &&
    truck.sourceId === sourceId &&
    truck.destinationId === route.destinationId &&
    truck.itemId === itemId
  );
}

function checkDrive(
  state: ProductionState,
  live: ReadonlyMap<string, ProductionSite>,
  truck: ProductionSite,
  pickup: ProductionSite,
  destination: ProductionSite,
  navigation: ProductionNavigation
) {
  const { home, environment } = haulDrive(state, [...live.values()], truck, navigation);
  const origin = navigation.engineOrigin;
  const a = worldPosition(pickup, origin),
    b = worldPosition(destination, origin);
  if (
    groundDistance(a, b, environment) > ROVER_DRIVE.range ||
    groundDistance(home, a, environment) > ROVER_DRIVE.range ||
    groundDistance(home, b, environment) > ROVER_DRIVE.range
  )
    return 'Choose a route within ' + ROVER_DRIVE.range + ' m of both stops and the Terr-D base.';
  const start = state.units[truck.id]?.motion?.position ?? home;
  const toSource = planDockRoute(start, haulDock(pickup, live, origin), environment);
  if (toSource.status !== 'ready') return toSource.reason;
  const toDestination = planDockRoute(
    toSource.points.at(-1) ?? start,
    haulDock(destination, live, origin),
    environment
  );
  return toDestination.status !== 'ready' ? toDestination.reason : undefined;
}

/** No stock, reservations or vehicle changes during candidate search. */
export function quarryFreightPlan(
  state: ProductionState,
  sites: readonly ProductionSite[],
  sourceId: string,
  itemId: string,
  truckIds: readonly (string | QuarryRoute)[],
  replacement?: ProductionSite,
  navigation?: ProductionNavigation
): { routes: QuarryRoute[]; issue?: string } {
  const issue = (message: string) => ({ routes: [], issue: message });
  if (!truckIds.length)
    return issue('Select a Terr-D serving this quarry or an idle Terr-D for its belt.');
  const live = new Map(sites.map((s) => [s.id, s]));
  const old = live.get(sourceId);
  if (!available(state, old) || old.blueprintId !== 'excavator_01')
    return issue('Original quarry unavailable.');
  if (replacement) {
    if (
      replacement.id === sourceId ||
      replacement.blueprintId !== 'excavator_01' ||
      !available(state, replacement)
    )
      return issue('Replacement quarry unavailable.');
    live.set(replacement.id, replacement);
    if (!navigation) return issue('Load the quarry terrain to check the haul route.');
  }
  const options = quarryTruckOptions(state, sites, sourceId, itemId);
  const routes: QuarryRoute[] = [];
  for (const selection of truckIds) {
    const route =
      typeof selection === 'string' ? options.find((r) => r.truckId === selection) : selection;
    if (!route || !validQuarryRoute(route) || !unchanged(state, route, sourceId, itemId))
      return issue('Terr-D route changed. Review the selected haulers.');
    const truck = live.get(route.truckId),
      destination = live.get(route.destinationId);
    if (
      !available(state, truck) ||
      truck.blueprintId !== 'hauler_01' ||
      routes.some((r) => r.truckId === route.truckId) ||
      state.quarryFreight?.some((h) => h.truckId === route.truckId && h.phase !== 'delivered')
    )
      return issue('Select a Terr-D available for this handoff.');
    if (
      !available(state, destination) ||
      destination.blueprintId === 'hauler_01' ||
      destination.id === sourceId ||
      destination.id === replacement?.id ||
      bufferMismatch(destination.blueprintId, itemId)
    )
      return issue('Check the quarry delivery port.');
    if (replacement && navigation) {
      const reason = checkDrive(state, live, truck, replacement, destination, navigation);
      if (reason) return issue(reason);
    }
    routes.push(route);
  }
  return { routes };
}

/** Queue only against a paid replacement. Replaying a receipt cannot reset progress. */
export function queueQuarryFreight(
  state: ProductionState,
  sourceId: string,
  replacementId: string,
  itemId: string,
  routes: readonly QuarryRoute[]
) {
  const jobs = (state.quarryFreight ??= []);
  for (const route of routes) {
    const prior = jobs.find((h) => h.truckId === route.truckId);
    if (prior?.replacementId === replacementId || (prior && prior.phase !== 'delivered')) continue;
    if (prior) jobs.splice(jobs.indexOf(prior), 1);
    jobs.push({ ...route, sourceId, replacementId, itemId, phase: 'waiting' });
  }
}

/** Run inside the same production transaction as loading, movement and unloading. */
export function advanceQuarryFreight(
  state: ProductionState,
  live: ReadonlyMap<string, ProductionSite>
) {
  if (!state.quarryFreight?.length) return;
  state.quarryFreight = state.quarryFreight.filter((job) => {
    if (job.phase === 'delivered') return true;
    const { truckId, sourceId, itemId, replacementId, destinationId } = job;
    // The other tab's newly committed site might not yet be in this scene.
    // Only a durable dismantle receipt proves the stop is actually gone.
    const missing = [replacementId, truckId, destinationId].filter((id) => !live.has(id));
    if (missing.length)
      return missing.every((id) => {
        const removal = state.recovery?.['building:' + id];
        return !removal || removal.phase === 'reserved';
      });
    if (
      live.get(truckId)?.blueprintId !== 'hauler_01' ||
      live.get(replacementId)?.blueprintId !== 'excavator_01' ||
      !live.has(destinationId)
    )
      return false;
    const truck = (state.units[truckId] ??= { stock: {}, progress: 0, batches: 0 });
    if (job.phase === 'assigned') {
      if (truck.autopilot) return job.kind === 'autopilot';
      return (
        truck.sourceId === replacementId &&
        truck.destinationId === destinationId &&
        truck.itemId === itemId
      );
    }
    if (!unchanged(state, job, sourceId, itemId)) return false;
    if (![replacementId, truckId, destinationId].every((id) => available(state, live.get(id))))
      return true;
    const next = { sourceId: replacementId, destinationId, itemId };
    if (job.kind === 'autopilot') {
      // The dispatcher owns active jobs and rechecks actual demand at pickup.
      // Switch only the saved fallback, never a live consignment.
      if (
        supplies(truck.manualRoute, sourceId, itemId) &&
        truck.manualRoute?.destinationId === destinationId
      )
        truck.manualRoute = next;
    } else {
      if (truck.cargo || onFreightRoad(truck)) return true;
      if (
        job.kind === 'manual' &&
        live.has(sourceId) &&
        (state.units[sourceId]?.stock[itemId] ?? 0) > 0
      )
        return true;
      setManualFreight(truck, next);
    }
    job.phase = 'assigned';
    return true;
  });
  if (!state.quarryFreight.length) delete state.quarryFreight;
}

/** Called only on a committed unload, before the dispatcher clears the route. */
export function recordQuarryDelivery(
  state: ProductionState,
  truckId: string,
  truck: ProductionUnit
) {
  const job = state.quarryFreight?.find((h) => h.truckId === truckId);
  if (
    job?.phase === 'assigned' &&
    truck.sourceId === job.replacementId &&
    truck.destinationId === job.destinationId &&
    truck.itemId === job.itemId &&
    (state.units[job.replacementId]?.produced?.[job.itemId] ?? 0) > 0
  )
    job.phase = 'delivered';
}
