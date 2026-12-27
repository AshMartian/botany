import { planetIndustry, TARGET_MET } from './PlanetIndustry';
import { CraftingRegistry } from '@/models/building/CraftingRecipe';
import { ingredientId } from './FactoryBays';
import { isModular, type FactoryAllocation } from './FactoryEnergy';
import { bufferCapacity, usedCapacity } from './FactoryFlow';
import type { FreightRoute } from './FreightOrders';
import { groundDistance, ROVER_DRIVE, type GroundEnvironment } from './GroundNavigation';
import type { ProductionSite, ProductionState } from './Production';
import { worldPosition, type Point2 } from './Spatial';
import { tradeOffer } from './Trade';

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
  site.blueprintId === 'industrial_factory_01' || site.blueprintId === 'replicator_01';

function add(map: Map<string, number>, id: string, quantity: number) {
  map.set(id, (map.get(id) ?? 0) + quantity);
}

interface Demand {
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
    if (!unit || !processor(site)) continue;
    for (const belt of unit.belts ?? []) {
      if (belt.to === -1 && belt.cargo && !belt.off && (!energy || energy.belt(site.id, belt))) {
        add(returning, key(site.id, belt.item), belt.cargo.quantity);
      }
    }
    const bays = isModular(site) ? (unit.bays ?? []) : [unit];
    for (const [index, order] of bays.entries()) {
      if (!order?.recipeId) continue;
      const recipe = CraftingRegistry.getById(order.recipeId);
      if (!recipe) continue;
      const outlet = unit.belts?.find((belt) => belt.from === index);
      if (!outlet || outlet.to === -1) outputs.add(key(site.id, recipe.outputItemId));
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
        add(outputSpace, site.id, Math.max(0, recipe.outputQuantity - consumed));
      }
      for (const [name, amount] of Object.entries(recipe.inputs)) {
        const item = ingredientId(name);
        const inlet = unit.belts?.find((b) => b.to === index && b.item === item);
        if (inlet && inlet.from !== -1) continue;
        const staged = inlet ? (inlet.cargo?.quantity ?? 0) + (bay?.received?.[item] ?? 0) : 0;
        const total = Math.max(0, amount * order.batches - staged);
        const id = key(site.id, item);
        add(local, id, total);
        if (!total || !active || inlet?.off || (inlet && energy && !energy.belt(site.id, inlet)))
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
  const space = new Map<string, number>();
  const reserve = (id: string, item: string, count: number) => {
    add(incoming, key(id, item), count);
    add(space, id, count);
  };
  const trucks = [...live.values()].filter((s) => s.blueprintId === 'hauler_01' && s.id !== ownId);
  for (const truck of trucks) {
    const u = state.units[truck.id];
    if (u?.cargo && u.destinationId) reserve(u.destinationId, u.cargo.itemId, u.cargo.quantity);
  }
  for (const trade of Object.values(state.trades ?? {})) {
    if (!trade.enabled || trade.phase === 'complete') continue;
    const offer = tradeOffer(trade.offerId);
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
    if (!dest || !live.has(u.sourceId)) continue;
    const source = key(u.sourceId, u.itemId);
    const q = Math.min(
      u.autopilot ? (u.dispatchQuantity ?? 0) : ROVER_DRIVE.loadSize,
      (state.units[u.sourceId]?.stock[u.itemId] ?? 0) - (outgoing.get(source) ?? 0),
      bufferCapacity(dest.blueprintId) -
        usedCapacity(state.units[dest.id]) -
        (space.get(dest.id) ?? 0)
    );
    if (q <= 0) continue;
    add(outgoing, source, q);
    reserve(dest.id, u.itemId, q);
  }
  return { incoming, outgoing, space };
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
    if (site.blueprintId !== 'hauler_01') continue;
    const u = state.units[site.id];
    if (u?.sourceId && u.itemId && u.destinationId && !u.autopilot)
      link(u.sourceId, u.itemId, u.destinationId);
  }
  for (const line of state.lines ?? []) {
    if (line.kind !== 'belt') continue;
    outlets.add(key(line.from, line.item));
    const target = key(line.to, line.item);
    const inputs = inputBelts.get(target) ?? [];
    inputBelts.set(target, inputs);
    const a = live.get(line.from),
      b = live.get(line.to);
    if (!a || !b || line.paused) continue;
    const running =
      energy && (isModular(a) || isModular(b))
        ? energy.line(line.id)
        : gridEfficiency > 0 && (power?.(a) ?? 1) > 0 && (power?.(b) ?? 1) > 0;
    if (!running) continue;
    link(a.id, line.item, b.id);
    if (depot(b) && produces(a, line.item)) outputDepots.add(target);
    if (depot(a)) inputs.push({ dest: a, reserve: line.reserve });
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
  return { inputBelts, downstream, pickup };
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
  const preferred =
    handoff &&
    ((state.units[handoff.sourceId]?.stock[handoff.itemId] ?? 0) > 0
      ? handoff.sourceId
      : handoff.replacementId);
  const { origin = { x: 0, z: 0 }, ground, power } = options;
  const active = sites
    .filter((s) => state.recovery?.['building:' + s.id]?.phase !== 'reserved')
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const { needs, local, outputs, returning, outputSpace, running } = orders(state, active, options);
  if (!needs.size)
    return wait(running ? 'orders supplied or using internal belts' : 'queue a powered recipe');
  const live = new Map(active.map((s) => [s.id, s]));
  const { incoming, outgoing, space } = commitments(state, live, hauler.id, power);
  const { inputBelts, downstream, pickup } = connections(state, live, outputs, options);
  const balance = (site: ProductionSite, item: string) =>
    (state.units[site.id]?.stock[item] ?? 0) - (outgoing.get(key(site.id, item)) ?? 0);
  const expected = (site: ProductionSite, item: string) =>
    balance(site, item) +
    (incoming.get(key(site.id, item)) ?? 0) +
    (returning.get(key(site.id, item)) ?? 0);
  const room = (site: ProductionSite) =>
    bufferCapacity(site.blueprintId) -
    usedCapacity(state.units[site.id]) -
    (space.get(site.id) ?? 0);
  const home = worldPosition(hauler, origin);
  const distance = (a: Point2, b: Point2) =>
    ground ? groundDistance(a, b, ground) : Math.hypot(a.x - b.x, a.z - b.z);
  const offers = new Map<string, { source: ProductionSite; available: number }[]>();
  for (const source of active) {
    for (const item of Object.keys(state.units[source.id]?.stock ?? {})) {
      const slot = key(source.id, item);
      const available = balance(source, item) - (local.get(slot) ?? 0);
      if (available <= 0 || !pickup(source, item)) continue;
      const candidates = offers.get(item) ?? [];
      candidates.push({ source, available });
      offers.set(item, candidates);
    }
  }
  // Do not let bulk ingredients take the last slot needed by another input.
  const firstBatch = new Map<string, number>();
  for (const { site, item, next } of needs.values())
    add(firstBatch, site.id, Math.max(0, next - expected(site, item)));
  const claimed = new Map<string, number>();
  const urgent: FreightJob[] = [],
    later: FreightJob[] = [];
  let waiting = 'orders supplied or in transit';
  let blocked = false,
    loop = false,
    full = false,
    distant = false,
    skipped = false;
  for (const [id, { site, item, recipe, next, total }] of needs) {
    const stock = expected(site, item);
    let short = total - stock;
    if (short <= 0) continue;
    // A depot may feed several factories. Allocate its projected inventory
    // only once, including orders covered by other haulers on their way.
    const inputs = inputBelts.get(id);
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
      for (const { source, available } of offers.get(item) ?? []) {
        if (source.id === site.id || source.id === dest.id) continue;
        if (reached.has(source.id)) {
          loop = true;
          continue;
        }
        const quantity = Math.min(
          available,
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
          reason: recipe + (depot(dest) ? ' via input storage' : ''),
        };
        if (options.skip?.includes(freightKey(job))) {
          skipped = true;
          continue;
        }
        if (
          (truck?.sourceId === source.id &&
            truck.destinationId === dest.id &&
            truck.itemId === item) ||
          (handoff &&
            preferred === source.id &&
            handoff.destinationId === dest.id &&
            handoff.itemId === item)
        )
          return { job, status: 'Autopilot · ' + job.reason };
        const travel = (distance(truck?.motion?.position ?? home, a) + leg) / ROVER_DRIVE.speed;
        const cost = (travel + 2 * ROVER_DRIVE.dockSeconds) / quantity;
        if (!best || cost < best.cost) best = { job, cost };
      }
    }
    if (best) (total - short < next ? urgent : later).push(best.job);
  }
  // Rotate comparable shortages after each truckload. A nearby factory can
  // consume its entire load during the round trip and otherwise win forever.
  const ready = urgent.length ? urgent : later;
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
