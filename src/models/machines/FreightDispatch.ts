import { conveyorPaths, networkSpan } from './ConveyorNetwork';
import { automationCapability } from './MachineAutomation';
import {
  goalBelt,
  goalBeltAllows,
  goalInputs,
  goalReserve,
  goalRouteKey,
  manualGoalLimit,
  storageGoal,
} from './GoalFreight';
import { goalRoutes, type GoalRoute } from './GoalRoutes';
import { REFINERY, refineryIntake } from './Refinery';
import { atmosphericProcess } from './AtmosphericProcessing';
import { constructionPorts, workAt, queueOf, orderId } from './Worksite';
import { buildInput, buildReserve, type BuildFreight } from './BuildFreight';
import { acceptsLoad } from './FactoryJunctions';
import { recipeOutputs, CraftingRegistry } from '@/models/building/CraftingRecipe';
import { planetIndustry, TARGET_MET } from './PlanetIndustry';
import { ingredientId } from './FactoryBays';
import { isModular, type FactoryAllocation } from './FactoryEnergy';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import type { FreightRoute } from './FreightOrders';
import { groundDistance, ROVER_DRIVE, type GroundEnvironment } from './GroundNavigation';
import { productionItemIds, type ProductionSite, type ProductionState } from './Production';
import { beltAccepts } from '../building/SitePlan';
import { worldPosition, type Point2 } from './Spatial';
import { tradeOffer } from './Trade';

// Project the tray and its belt outlet as one pickup. Both Terr-D and the
// belt debit the original stores. Seed, soil and pantry balances stay private.
export function gardenCargo(
  state: ProductionState,
  site: ProductionSite
): Record<string, number> | undefined {
  const tray = site.blueprintId === 'hydroponics_01' && state.soy?.[site.id];
  if (!tray) return;
  const stock = state.units[site.id]?.stock;
  return {
    get food() {
      return stock?.food ?? 0;
    },
    get biomass() {
      return tray.biomass + (stock?.biomass ?? 0);
    },
    set biomass(quantity: number) {
      // Consume the shared outlet before the unallocated harvest.
      if (stock?.biomass) stock.biomass = Math.max(0, quantity - tray.biomass);
      tray.biomass = quantity - (stock?.biomass ?? 0);
    },
  };
}

function freightStock(state: ProductionState, site: ProductionSite) {
  return gardenCargo(state, site) ?? state.units[site.id]?.stock;
}

export interface FreightJob extends FreightRoute {
  quantity: number;
  reason: string;
}

export interface FreightOptions {
  origin?: Point2;
  ground?: GroundEnvironment;
  power?: (site: ProductionSite) => number;
  colonyLevel?: number;
  energy?: FactoryAllocation;
  gridEfficiency?: number;
  skip?: readonly string[];
}

export function freightKey(job: FreightRoute) {
  return JSON.stringify([job.sourceId, job.destinationId, job.itemId]);
}

const key = (id: string, item: string) => JSON.stringify([id, item]);
const depot = (site: ProductionSite) => site.blueprintId === 'storage_depot_01';
const processor = (site: ProductionSite) =>
  site.blueprintId === 'industrial_factory_01' ||
  site.blueprintId === 'replicator_01' ||
  site.blueprintId === 'refinery_01';

function add(map: Map<string, number>, id: string, quantity: number) {
  map.set(id, (map.get(id) ?? 0) + quantity);
}

interface Demand {
  collection?: BuildFreight;
  routes?: GoalRoute[];
  site: ProductionSite;
  item: string;
  recipe: string;
  next: number;
  total: number;
}

// The order still owns its ingredients while processing. Machine-to-machine
// inlets never read shared stock, even when their dedicated belt stalls.
function orders(state: ProductionState, sites: ProductionSite[], options: FreightOptions) {
  const outputs = new Set<string>();
  const local = new Map<string, number>();
  const needs = new Map<string, Demand>();
  const returning = new Map<string, number>();
  const outputSpace = new Map<string, number>();
  let running = false;
  const { energy, colonyLevel = 1, power } = options;
  for (const site of sites) {
    const unit = state.units[site.id];
    const industry = planetIndustry(site.blueprintId);
    if (industry && (power?.(site) ?? 1) > 0 && unit?.status !== TARGET_MET) {
      // Target one truckload. Commitments below include cargo already in transit.
      running = true;
      const { item, name, quantity } = industry;
      needs.set(key(site.id, item), {
        site,
        item,
        recipe: name,
        next: unit?.planetSeconds ? 0 : quantity,
        total: Math.max(quantity, ROVER_DRIVE.loadSize),
      });
      continue;
    }
    if (!unit) continue;
    const process = atmosphericProcess(site.blueprintId);
    if (process) {
      for (const item of Object.keys(process.outputs)) outputs.add(key(site.id, item));
      if ((power?.(site) ?? 1) > 0) {
        running = true;
        const consumed = Object.values(process.inputs).reduce((n, q) => n + q, 0);
        add(
          outputSpace,
          site.id,
          Math.max(0, Object.values(process.outputs).reduce((n, q) => n + q, 0) - consumed)
        );
        for (const [item, amount] of Object.entries(process.inputs)) {
          const id = key(site.id, item);
          add(local, id, amount);
          needs.set(id, { site, item, recipe: process.name, next: amount, total: amount });
        }
      }
      continue;
    }
    if (!processor(site)) continue;
    for (const belt of unit.belts ?? []) {
      if (belt.to === -1 && belt.cargo && !belt.off && (!energy || energy.belt(site.id, belt))) {
        add(returning, key(site.id, belt.item), belt.cargo.quantity);
      }
    }
    const bays = isModular(site) ? (unit.bays ?? []) : [unit];
    for (const [index, order] of bays.entries()) {
      if (!order?.recipeId) continue;
      const recipe = CraftingRegistry.getById(order.recipeId);
      if (!recipe || recipe.retired) continue;
      const outlets = unit.belts?.filter((belt) => belt.from === index);
      if (!outlets?.length || outlets.some((b) => b.to === -1))
        for (const item of Object.keys(recipeOutputs(recipe))) outputs.add(key(site.id, item));
      if (!order.batches) continue;
      const bay = unit.bays?.[index];
      const active =
        !bay?.off &&
        (!bay || !energy || energy.bay(site.id, index)) &&
        (power?.(site) ?? 1) > 0 &&
        (recipe.level ?? 1) <= colonyLevel;
      if (active) {
        running = true;
        // Completion removes the inputs before adding outputs. A recipe
        // such as wire still needs a spare slot after its inputs arrive.
        const consumed = Object.values(recipe.inputs).reduce((sum, q) => sum + q, 0);
        add(
          outputSpace,
          site.id,
          Math.max(
            0,
            Object.values(recipeOutputs(recipe)).reduce((sum, q) => sum + q, 0) - consumed
          )
        );
      }
      for (const [name, amount] of Object.entries(recipe.inputs)) {
        const item = ingredientId(name);
        const feeds = unit.belts?.filter((b) => b.to === index && b.item === item) ?? [];
        const inlet = feeds.find((b) => b.from === -1);
        if (feeds.length && !inlet) continue;
        const staged = feeds.reduce(
          (n, b) => n + (b.cargo?.quantity ?? 0),
          bay?.received?.[item] ?? 0
        );
        const total = Math.max(0, amount * order.batches - staged);
        const id = key(site.id, item);
        add(local, id, total);
        if (
          !total ||
          !active ||
          inlet?.off ||
          (inlet && !acceptsLoad(inlet)) ||
          (inlet && energy && !energy.belt(site.id, inlet))
        )
          continue;
        const need = needs.get(id) ?? { site, item, recipe: recipe.name, next: 0, total: 0 };
        need.total += total;
        need.next += Math.max(0, amount - staged);
        needs.set(id, need);
      }
    }
  }
  return { needs, local, outputs, returning, outputSpace, running };
}

// Assignments are intentions only. The truck takes custody at the dock.
// Account for loads already aboard first, even when a vehicle is paused.
function commitments(
  state: ProductionState,
  live: Map<string, ProductionSite>,
  ownId: string,
  power?: FreightOptions['power']
) {
  const incoming = new Map<string, number>();
  const outgoing = new Map<string, number>();
  const goalPickups = new Map<string, number>();
  const space = new Map<string, number>();
  const reserve = (id: string, item: string, count: number) => {
    add(incoming, key(id, item), count);
    add(space, id, count);
  };
  const trucks = [...live.values()].filter((s) => s.blueprintId === 'hauler_01' && s.id !== ownId);
  for (const p of state.conveyorParcels ?? []) reserve(p.to, p.item, 1);
  // Loaded trucks still own real cargo even outside the local site list.
  for (const u of Object.values(state.units)) {
    if (u.cargo && u.destinationId) reserve(u.destinationId, u.cargo.itemId, u.cargo.quantity);
  }
  for (const trade of Object.values(state.trades ?? {})) {
    if (!trade.enabled || trade.phase === 'complete') continue;
    const offer = tradeOffer(trade.offerId, trade.shipment);
    if (trade.phase === 'waiting') {
      for (const [item, q] of Object.entries(offer?.inputs ?? {}))
        add(outgoing, key(trade.sourceId, item), q);
    } else {
      for (const [item, q] of Object.entries(offer?.outputs ?? {}))
        reserve(trade.destinationId, item, q);
    }
  }
  for (const truck of trucks) {
    const u = state.units[truck.id];
    if (
      !u?.sourceId ||
      !u.destinationId ||
      !u.itemId ||
      u.cargo ||
      u.service ||
      (u.energyWh ?? 1) <= 0 ||
      (power?.(truck) ?? 1) <= 0
    )
      continue;
    const dest = live.get(u.destinationId);
    const origin = live.get(u.sourceId);
    if (!dest || !origin) continue;
    const source = key(u.sourceId, u.itemId);
    const q = Math.min(
      u.autopilot
        ? (u.dispatchQuantity ?? 0)
        : Math.min(ROVER_DRIVE.loadSize, manualGoalLimit(state, u) ?? Infinity),
      (freightStock(state, origin)?.[u.itemId] ?? 0) - (outgoing.get(source) ?? 0),
      workAt(state, dest.id)
        ? ROVER_DRIVE.loadSize
        : bufferCapacity(dest.blueprintId) -
            usedCapacity(state.units[dest.id]) -
            (space.get(dest.id) ?? 0)
    );
    if (q <= 0) continue;
    add(outgoing, source, q);
    add(goalPickups, goalRouteKey(u.sourceId, dest.id, u.itemId), q);
    reserve(dest.id, u.itemId, q);
  }
  return { incoming, outgoing, space, goalPickups };
}

function connections(
  state: ProductionState,
  live: Map<string, ProductionSite>,
  outputs: Set<string>,
  options: FreightOptions
) {
  const { energy, power, gridEfficiency = 1 } = options;
  const produces = (site: ProductionSite, item: string) =>
    outputs.has(key(site.id, item)) ||
    (site.blueprintId === 'hydroponics_01' &&
      (item === 'biomass' || item === 'food') &&
      !!state.soy?.[site.id]) ||
    !!atmosphericProcess(site.blueprintId)?.outputs[item] ||
    (processor(site) && (state.units[site.id]?.produced?.[item] ?? 0) > 0) ||
    (site.blueprintId === 'excavator_01' &&
      ['regolith', 'soil', 'iron_ore', 'silica_ore'].includes(item)) ||
    (site.blueprintId === 'polar_harvester_01' && ['water_ice', 'frozen_co2'].includes(item));

  // Respect explicit belt directions and reserves. A pickup is a producer
  // or its output depot, never a loose player stash or another input depot.
  const outlets = new Set<string>();
  const inputBelts = new Map<string, { dest: ProductionSite; reserve: number }[]>();
  const outputDepots = new Set<string>();
  const paths = new Map<string, string[]>();
  const link = (from: string, item: string, to: string) => {
    const slot = key(from, item);
    const next = paths.get(slot) ?? [];
    next.push(to);
    paths.set(slot, next);
  };
  for (const site of live.values()) {
    const u = state.units[site.id];
    // A rover-fed goal depot is also an output depot for downstream jobs.
    if (u?.goal?.storage) {
      const item = CraftingRegistry.getById(u.goal.recipeId)?.outputItemId;
      const store = live.get(u.goal.storage.id);
      if (item && store && depot(store) && (power?.(store) ?? 1) > 0)
        outputDepots.add(key(store.id, item));
    }
    if (site.blueprintId !== 'hauler_01') continue;
    if (u?.sourceId && u.itemId && u.destinationId && !u.autopilot)
      link(u.sourceId, u.itemId, u.destinationId);
  }
  for (const line of state.lines ?? []) {
    if (line.kind !== 'belt' || networkSpan(state, line)) continue;
    const a = live.get(line.from),
      b = live.get(line.to);
    const items =
      line.auto && b
        ? productionItemIds().filter((item) => beltAccepts(b.blueprintId, item))
        : [line.item];
    for (const item of items) {
      if (!goalBeltAllows(state, line, item)) continue;
      outlets.add(key(line.from, item));
      const target = key(line.to, item);
      const inputs = inputBelts.get(target) ?? [];
      inputBelts.set(target, inputs);
      if (!a || !b || line.paused) continue;
      const running =
        energy && (isModular(a) || isModular(b))
          ? energy.line(line.id)
          : gridEfficiency > 0 && (power?.(a) ?? 1) > 0 && (power?.(b) ?? 1) > 0;
      if (!running) continue;
      link(a.id, item, b.id);
      if (depot(b) && produces(a, item)) outputDepots.add(target);
      if (depot(a)) inputs.push({ dest: a, reserve: line.reserve });
    }
  }
  // Account for the two real docks of a shared path. A junction has no
  // inventory to offer a rover, nor can a rover bypass a closed outlet.
  const starts = new Set(
    state.lines?.filter((l) => networkSpan(state, l) && live.has(l.from)).map((l) => l.from)
  );
  for (const from of starts) {
    const a = live.get(from);
    if (!a) continue;
    const producer = automationCapability(a.blueprintId);
    for (const item of new Set(productionItemIds())) {
      for (const path of conveyorPaths(state, from, item, true)) {
        if (path.length < 2) continue;
        const to = path[path.length - 1].to,
          b = live.get(to);
        const auto = path.some((l) => !!l.auto);
        if (
          !b ||
          (auto &&
            (!automationCapability(b.blueprintId).accepts(item) ||
              (producer.fixedOutputs && producer.outputs() && !producer.outputs()?.includes(item))))
        )
          continue;
        const reserve = Math.max(...path.map((l) => l.reserve));
        if (!goalBeltAllows(state, { ...path[0], to, item, auto, reserve }, item)) continue;
        outlets.add(key(from, item));
        const target = key(to, item);
        const inputs = inputBelts.get(target) ?? [];
        inputBelts.set(target, inputs);
        if (
          !(power?.(a) ?? 1) ||
          !(power?.(b) ?? 1) ||
          path.some(
            (l) =>
              l.paused ||
              l.split?.weight === 0 ||
              (energy && (isModular(live.get(l.from)) || isModular(live.get(l.to)))
                ? !energy.line(l.id)
                : gridEfficiency <= 0)
          )
        )
          continue;
        link(from, item, to);
        if (depot(b) && produces(a, item)) outputDepots.add(target);
        if (depot(a) && !inputs.some((input) => input.dest === a))
          inputs.push({ dest: a, reserve });
      }
    }
  }
  // A directed return belt or a repeating manual route could send the
  // delivery back to its own pickup indefinitely. Walk only this item.
  const downstream = (dest: ProductionSite, item: string) => {
    const seen = new Set([dest.id]);
    for (const from of seen) {
      for (const to of paths.get(key(from, item)) ?? []) seen.add(to);
    }
    return seen;
  };
  const pickup = (site: ProductionSite, item: string) => {
    const slot = key(site.id, item);
    return !outlets.has(slot) && (outputDepots.has(slot) || produces(site, item));
  };
  return { inputBelts, downstream, pickup, outlets };
}

/** Pure snapshot for both route previews and the final check at pickup. */
export function freightDispatch(
  state: ProductionState,
  sites: readonly ProductionSite[],
  hauler: ProductionSite,
  options: FreightOptions = {}
): { job?: FreightJob; status: string } {
  const wait = (reason: string) => ({ status: 'Autopilot · ' + reason });
  const truck = state.units[hauler.id];
  if (truck?.cargo) return wait('finish the current delivery');
  // Prefer the approved quarry for the first real delivery, draining any
  // remainder first. Existing trips, demand and every dispatch guard still apply.
  const handoff =
    !truck?.sourceId &&
    state.quarryFreight?.find(
      (h) => h.truckId === hauler.id && h.kind === 'autopilot' && h.phase === 'assigned'
    );
  const preferredSource =
    handoff &&
    ((state.units[handoff.sourceId]?.stock[handoff.itemId] ?? 0) > 0
      ? handoff.sourceId
      : handoff.replacementId);
  const { origin = { x: 0, z: 0 }, ground, power } = options;
  const active = [...sites, ...constructionPorts(state, sites)]
    .filter((s) => state.recovery?.['building:' + s.id]?.phase !== 'reserved')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const { needs, local, outputs, returning, outputSpace, running } = orders(state, active, options);
  const builds = state.buildFreight?.filter((d) => d.area.includes(hauler.id)) ?? [];
  if (truck?.buildHaul)
    for (const [id, n] of needs)
      if (!builds.some((d) => buildInput(d, n.site.id, n.item))) needs.delete(id);
  const goals = goalRoutes(state);
  if (!goals.length && !needs.size && !builds.length)
    return wait(running ? 'orders supplied or using internal belts' : 'queue a powered recipe');
  const live = new Map(active.map((s) => [s.id, s]));
  const { incoming, outgoing, space, goalPickups } = commitments(state, live, hauler.id, power);
  const { inputBelts, downstream, pickup, outlets } = connections(state, live, outputs, options);
  const balance = (site: ProductionSite, item: string) =>
    (workAt(state, site.id)?.delivered[item] ?? freightStock(state, site)?.[item] ?? 0) -
    (outgoing.get(key(site.id, item)) ?? 0);
  const expected = (site: ProductionSite, item: string) =>
    balance(site, item) +
    (incoming.get(key(site.id, item)) ?? 0) +
    (returning.get(key(site.id, item)) ?? 0);
  const room = (site: ProductionSite) =>
    workAt(state, site.id)
      ? Number.MAX_SAFE_INTEGER
      : bufferCapacity(site.blueprintId) -
        usedCapacity(state.units[site.id]) -
        (space.get(site.id) ?? 0);
  const home = worldPosition(hauler, origin);
  const distance = (a: Point2, b: Point2) =>
    ground ? groundDistance(a, b, ground) : Math.hypot(a.x - b.x, a.z - b.z);
  // The goal planner can request an input before its batch becomes active
  // and collect output even after the refinery returns to its previous job.
  // Convert net demand to a target stock level; expected() deducts cargo and
  // other haulers' pending pickups once, just as for ordinary orders.
  if (!truck?.buildHaul) {
    for (const route of goals) {
      const { to, item, amount } = route;
      const site = live.get(to);
      const unit = state.units[to];
      const id = key(to, item);
      if (!site || !unit || (power?.(site) ?? 1) <= 0 || unit.queueSlot === -1) {
        needs.delete(id);
        continue;
      }
      const previous = needs.get(id);
      const routes = previous?.routes ?? [];
      routes.push(route);
      const stock = unit.stock[item] ?? 0;
      const limit = site.blueprintId === REFINERY ? refineryIntake(unit, item) : Infinity;
      const total = Math.min(stock + limit, (previous?.routes ? previous.total : stock) + amount);
      needs.set(id, {
        site,
        item,
        recipe: 'Production goal',
        routes,
        // A storage target can be filled one slot at a time. Only a
        // processor needs room for an entire batch before the first trip.
        next: depot(site) ? 0 : Math.min(total, previous?.next ?? total),
        total,
      });
    }
  }
  // Add only the outstanding construction stock as a sink. Cargo on another
  // truck and a second depot both count toward the same goal.
  for (const order of builds) {
    if (order.siteId) {
      const site = live.get(order.siteId),
        work = workAt(state, order.siteId);
      if (!site || !work) continue;
      for (const [item, total] of Object.entries(work.required)) {
        if (total > expected(site, item))
          needs.set(key(site.id, item), {
            site,
            item,
            total,
            next: 0,
            recipe: 'Construction',
            collection: order,
          });
      }
      continue;
    }
    const stores = active.filter(
      (s) => depot(s) && order.stores.includes(s.id) && (power?.(s) ?? 1) > 0
    );
    for (const [item, q] of Object.entries(order.cost)) {
      const remaining =
        q -
        (order.pack[item] ?? 0) -
        stores.reduce((n, s) => n + Math.max(0, expected(s, item)), 0);
      if (remaining <= 0) continue;
      const target = stores
        .filter(
          (s) => room(s) > 0 && !outlets.has(key(s.id, item)) && !inputBelts.has(key(s.id, item))
        )
        .sort(
          (a, b) =>
            distance(home, worldPosition(a, origin)) - distance(home, worldPosition(b, origin))
        )[0];
      if (!target) continue;
      const id = key(target.id, item);
      const total = expected(target, item) + remaining;
      const existing = needs.get(id);
      if (
        !(existing?.routes && existing.total > expected(target, item)) &&
        (existing?.total ?? 0) < total
      )
        needs.set(id, {
          site: target,
          item,
          recipe: 'Construction',
          next: 0,
          total,
          collection: order,
        });
    }
  }
  if (!needs.size) return wait('waiting for construction stock');
  const offers = new Map<
    string,
    { source: ProductionSite; available: number; scoped: boolean; reserved: number }[]
  >();
  for (const source of active) {
    for (const item of Object.keys(freightStock(state, source) ?? {})) {
      const slot = key(source.id, item);
      const available =
        balance(source, item) -
        Math.max(
          local.get(slot) ?? 0,
          buildReserve(state.units[source.id], item),
          goalInputs(state.units[source.id], item)
        );
      const scoped = !pickup(source, item);
      const reserved = storageGoal(state.units[source.id], item)
        ? Infinity
        : goalReserve(goals, source.id, item, state, goalPickups);
      if (
        available <= 0 ||
        (scoped &&
          !reserved &&
          (!depot(source) ||
            outlets.has(slot) ||
            !builds.some((d) => d.stores.includes(source.id)) ||
            (power?.(source) ?? 1) <= 0))
      )
        continue;
      const candidates = offers.get(item) ?? [];
      candidates.push({ source, available, scoped, reserved });
      offers.set(item, candidates);
    }
  }
  // Do not let bulk ingredients take the last slot needed by another input.
  const firstBatch = new Map<string, number>();
  for (const { site, item, next } of needs.values())
    add(firstBatch, site.id, Math.max(0, next - expected(site, item)));
  const claimed = new Map<string, number>();
  // Choose between reachable jobs only. Priority applies both to final
  // delivery and ingredient pickups for the assigned processors.
  const ranks = new Map(queueOf(state).map((o, i) => [orderId(o), i]));
  const priority = new Map<FreightJob, number>();
  const urgent: FreightJob[] = [],
    later: FreightJob[] = [];
  let waiting = 'orders supplied or in transit';
  let blocked = false,
    loop = false,
    full = false,
    distant = false,
    skipped = false;
  for (const [id, { site, item, recipe, next, total, collection, routes }] of needs) {
    if (truck?.goalHaul && !routes) continue;
    // A scheduled pickup may never leave. Only replenish storage after
    // the goods have actually been removed, crediting all inbound loads.
    const stock =
      routes && depot(site)
        ? (state.units[site.id]?.stock[item] ?? 0) + (incoming.get(id) ?? 0)
        : expected(site, item);
    let short = total - stock;
    if (short <= 0) continue;
    // A depot may feed several factories. Allocate its projected inventory
    // only once, including orders covered by other haulers on their way.
    const inputs = routes ? undefined : inputBelts.get(id);
    const targets: { dest: ProductionSite; reserve: number }[] = [];
    if (!inputs) targets.push({ dest: site, reserve: 0 });
    else
      for (const { dest, reserve } of inputs) {
        const slot = key(dest.id, item);
        const available = expected(dest, item) - (claimed.get(slot) ?? 0) - reserve;
        const supplied = Math.min(short, Math.max(0, available));
        add(claimed, slot, supplied);
        short -= supplied;
        targets.push({ dest, reserve: Math.max(0, -available) });
      }
    if (short <= 0) continue;
    if (!targets.length) blocked = true;
    const otherInputs = (firstBatch.get(site.id) ?? 0) - Math.max(0, next - stock);
    const capacity = room(site) - otherInputs - (outputSpace.get(site.id) ?? 0);
    let best: { job: FreightJob; cost: number } | undefined;
    for (const { dest, reserve } of targets) {
      const free = room(dest);
      if (free <= reserve || capacity <= 0 || capacity < Math.max(0, next - stock)) {
        full = true;
        continue;
      }
      waiting = 'waiting for ' + item.replaceAll('_', ' ') + ' at a producer or output storage';
      const reached = downstream(dest, item);
      for (const { source, available, scoped, reserved } of offers.get(item) ?? []) {
        const supply = routes
          ? Math.min(available, goalReserve(routes, source.id, item, state, goalPickups))
          : available - reserved;
        if (supply <= 0) continue;
        if (routes) {
          if (goalBelt(state, source.id, site.id, item, true, active)) {
            blocked = true;
            continue;
          }
          if ((power?.(source) ?? 1) <= 0) continue;
        }
        if (
          collection &&
          (!collection.area.includes(source.id) ||
            (depot(source) && (!collection.siteId || !collection.stores.includes(source.id))))
        )
          continue;
        if (
          scoped &&
          !routes &&
          !collection?.siteId &&
          !builds.some((d) => d.stores.includes(source.id) && buildInput(d, site.id, item))
        )
          continue;
        if (
          truck?.buildHaul &&
          !builds.some((d) => d.area.includes(source.id) && d.area.includes(site.id))
        )
          continue;
        if (source.id === site.id || source.id === dest.id) continue;
        if (reached.has(source.id)) {
          loop = true;
          continue;
        }
        const quantity = Math.min(
          supply,
          ROVER_DRIVE.loadSize,
          free,
          Math.min(short, capacity) + reserve
        );
        if (quantity <= 0) continue;
        const a = worldPosition(source, origin),
          b = worldPosition(dest, origin);
        const leg = distance(a, b);
        if (Math.max(distance(home, a), distance(home, b), leg) > ROVER_DRIVE.range) {
          distant = true;
          continue;
        }
        const job = {
          sourceId: source.id,
          destinationId: dest.id,
          itemId: item,
          quantity,
          reason: collection
            ? collection.siteId
              ? 'Construction · deliver'
              : 'Construction · collect'
            : recipe + (depot(dest) ? ' via input storage' : ''),
        };
        if (options.skip?.includes(freightKey(job))) {
          skipped = true;
          continue;
        }
        if (
          (!goals.length &&
            ranks.size < 2 &&
            truck?.sourceId === source.id &&
            truck.destinationId === dest.id &&
            truck.itemId === item) ||
          (handoff &&
            preferredSource === source.id &&
            handoff.destinationId === dest.id &&
            handoff.itemId === item)
        )
          return { job, status: 'Autopilot · ' + job.reason };
        const travel = (distance(truck?.motion?.position ?? home, a) + leg) / ROVER_DRIVE.speed;
        const cost = (travel + 2 * ROVER_DRIVE.dockSeconds) / quantity;
        if (!best || cost < best.cost) best = { job, cost };
      }
    }
    if (best) {
      const rank = collection?.siteId
        ? ranks.get(collection.siteId)
        : Math.min(
            Infinity,
            ...builds
              .filter((d) => d.siteId && buildInput(d, site.id, item))
              .map((d) => ranks.get(d.siteId ?? '') ?? Infinity)
          );
      priority.set(best.job, routes ? -1 : (rank ?? Infinity));
      (total - short < next ? urgent : later).push(best.job);
    }
  }
  // Rotate comparable shortages after each truckload. A nearby factory can
  // consume its entire load during the round trip and otherwise win forever.
  const top = Math.min(Infinity, ...priority.values());
  const preferred = urgent.filter((j) => priority.get(j) === top);
  const ready = preferred.length ? preferred : later.filter((j) => priority.get(j) === top);
  // A priority change can redirect an empty rover at a stop. Never turn
  // around a loaded vehicle, nor abandon a bridge or road mid-crossing.
  const retained = ready.find(
    (j) =>
      j.sourceId === truck?.sourceId &&
      j.destinationId === truck?.destinationId &&
      j.itemId === truck?.itemId
  );
  if (retained) return { job: retained, status: 'Autopilot · ' + retained.reason };
  if (ready.length) {
    const job = ready[Math.floor(state.hauled / ROVER_DRIVE.loadSize) % ready.length];
    return { job, status: 'Autopilot · ' + job.reason };
  }
  if (skipped) return wait('no clear route · check docks and roads');
  if (distant) return wait('no match within ' + ROVER_DRIVE.range + ' m');
  if (full) return wait('clear space at the delivery port');
  if (loop) return wait('remove the return belt or reverse route');
  if (blocked) return wait('waiting for the configured input belt');
  return wait(waiting);
}
