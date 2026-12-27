import type { SiteLine } from '@/models/building/SitePlan';
import { resourcePosition, type SpatialContext } from './Spatial';
import type { PlacedBuildingData } from '@/stores/buildingStore';
export const HOSE_RANGE = 18;
export const MATURE_LITRES = 2;
export const EXTRACTOR = 'water_extractor_01';
export const SEEDER = 'moss_seeder_01';
export const TANK = 'water_tank_01';
export const PIPE = 'pipe_joint_01';
export const FARM = 'hydroponics_01';
export const LANDER = 'landing_pad_01';
export const PAD = 'terrain_pad_01';
export const CAPACITY = 24;
export const CELL = 12;
export type Site = Pick<
  PlacedBuildingData,
  'id' | 'position' | 'globalPosition' | 'blueprintId' | 'irrigatedLitres'
>;
export const MAX_PANTRY = 264;
export const FOOD_PER_LITRE = 2;
export const RATION_SECONDS = 300;
export function pantryCapacity(sites: readonly Pick<Site, 'blueprintId'>[]) {
  return Math.min(
    MAX_PANTRY,
    24 + 48 * sites.filter((s) => s.blueprintId === 'mycelium_dome_01').length
  );
}
export type Quantities = Record<string, number>;

// Use the same fixed base coordinates as saved buildings. Every well in a cell shares a lens.
export function survey({ x, z }: { x: number; z: number }, spent: Quantities = {}) {
  const col = Math.floor((x + CELL / 2) / CELL),
    row = Math.floor((z + CELL / 2) / CELL);
  const key = col + ',' + row;
  const seed = (Math.imul(col, 73856093) ^ Math.imul(row, 19349663)) >>> 0;
  const capacity = seed % 5 === 4 ? 0 : 12 + (seed % 37);
  return {
    key,
    x: col * CELL,
    z: row * CELL,
    capacity,
    left: Math.max(0, capacity - (spent[key] ?? 0)),
  };
}
/** Query a stable field while accepting the same local coordinates used by placement/HUD. */
export function surveyLocal(
  point: { x: number; z: number },
  spent: Quantities = {},
  context?: SpatialContext
) {
  return survey(context ? resourcePosition(point, context) : point, spent);
}
export function surveySite(site: Site, spent: Quantities = {}, context?: SpatialContext) {
  const point =
    context && site.globalPosition
      ? {
          x: site.globalPosition.x - context.resourceFrame.origin.x,
          z: site.globalPosition.z - context.resourceFrame.origin.z,
        }
      : context
        ? resourcePosition(site.position, context)
        : site.position;
  return survey(point, spent);
}
export interface Circuit {
  source?: Site;
  clients: number;
  litresPerMinute: number;
  status: string;
  // Each span belongs to one endpoint, including branches.
  links: Site[];
  storedDelta: number;
  drawn: number;
  /** Address chosen during allocation; debit this exact deposit even if the origin moves. */
  depositKey?: string;
}
export function separation(a: Site['position'], b: Site['position']) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}
export function routeWater(
  sites: readonly Site[],
  disabled: Record<string, boolean>,
  efficiency: number,
  spent: Quantities = {},
  stored: Quantities = {},
  boost = 1,
  // Food space left this tick. Boolean callers can still preview full flow or idle.
  farmDemand: number | boolean = true,
  inlets: Record<string, string> = {},
  context?: SpatialContext,
  tankReservations: Quantities = {},
  mossRate = 2,
  lines: readonly SiteLine[] = []
) {
  // Paid runs take precedence over automatic hoses. Pausing returns to auto.
  const pipes = lines.filter((l) => l.kind === 'pipe' && !l.paused);
  const spansById = new Set(
    pipes.flatMap((l) => [JSON.stringify([l.from, l.to]), JSON.stringify([l.to, l.from])])
  );
  const dedicated = new Map(pipes.map((l) => [l.to, l.from]));
  const farmLitres =
    typeof farmDemand === 'boolean'
      ? farmDemand
        ? Infinity
        : 0
      : Math.max(0, farmDemand) / FOOD_PER_LITRE;
  const circuits = new Map<string, Circuit>();
  const eligible = sites
    .filter((s) => [EXTRACTOR, PIPE, TANK, SEEDER, FARM].includes(s.blueprintId))
    .sort((a, b) => a.id.localeCompare(b.id));
  const hubs: Site[] = [],
    beds: Site[] = [];
  const get = (s: Site) => circuits.get(s.id)!;
  for (const s of eligible) {
    const c: Circuit = {
      clients: 0,
      litresPerMinute: 0,
      status: 'Standby',
      links: [],
      storedDelta: 0,
      drawn: 0,
    };
    circuits.set(s.id, c);
    if (disabled[s.id]) continue;
    if (s.blueprintId === SEEDER || s.blueprintId === FARM) {
      c.status = 'No pump in range';
      if (s.blueprintId === SEEDER && (s.irrigatedLitres ?? 0) >= MATURE_LITRES)
        c.status = 'Primed · flow stopped';
      else if (s.blueprintId === FARM && !farmLitres) c.status = 'Pantry full';
      else beds.push(s);
    } else hubs.push(s);
  }
  // Connect trunk nodes with a minimum spanning forest. Pumps cannot relay to other pumps directly.
  const parent = new Map(hubs.map((s) => [s, s]));
  function root(s: Site) {
    while (parent.get(s) !== s) s = parent.get(s)!;
    return s;
  }
  const spans: { a: Site; b: Site; d: number }[] = [];
  hubs.forEach((a, i) => {
    for (let j = 0; j < i; j++) {
      const b = hubs[j];
      if (a.blueprintId === EXTRACTOR && b.blueprintId === EXTRACTOR) continue;
      const d = separation(a.position, b.position);
      if (pipes.length && spansById.has(JSON.stringify([a.id, b.id]))) spans.push({ a, b, d: 0 });
      else if (d <= HOSE_RANGE) spans.push({ a, b, d });
    }
  });
  for (const { a, b } of spans.sort((a, b) => a.d - b.d)) {
    if (root(a) === root(b)) continue;
    parent.set(root(a), root(b));
    get(a).links.push(b);
  }
  const groups = new Map<Site, Site[]>();
  for (const h of hubs) {
    const r = root(h);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(h);
  }
  for (const bed of beds) {
    const inlet = dedicated.get(bed.id) ?? inlets[bed.id];
    let distance = Infinity;
    for (const h of hubs) {
      if (inlet && inlet !== h.id) continue;
      const d = separation(h.position, bed.position);
      if ((dedicated.has(bed.id) || d <= HOSE_RANGE) && d < distance) {
        get(bed).source = h;
        distance = d;
      }
    }
    const source = get(bed).source;
    if (!source && inlet) get(bed).status = 'Selected inlet offline';
    if (source) {
      get(bed).links.push(source);
      groups.get(root(source))!.push(bed);
    }
  }
  // One-second material balance. Reserve shared ice across disconnected grids too.
  const reserved: Quantities = {};
  const sum = (arr: Site[], f: (s: Site) => number) => arr.reduce((n, s) => n + f(s), 0);
  // A single shared pantry should only be refilled once, even across separate hoses.
  // Dry networks and orphaned beds cannot claim a share of the available space.
  let farms = 0;
  for (const group of groups.values()) {
    const supplied = group.some(
      (s) =>
        (s.blueprintId === TANK && stored[s.id] > 0) ||
        (s.blueprintId === EXTRACTOR && surveySite(s, spent, context).left > 0)
    );
    if (supplied) farms += group.filter((s) => s.blueprintId === FARM).length;
  }
  const farmFlow = Math.min(efficiency / 60, farmLitres / Math.max(1, farms));
  for (const group of groups.values()) {
    const pumps = group.filter((s) => s.blueprintId === EXTRACTOR);
    const tanks = group.filter((s) => s.blueprintId === TANK);
    const clients = group.filter((s) => get(s).source);
    const stock = sum(tanks, (t) => stored[t.id] ?? 0);
    const need = (s: Site) =>
      s.blueprintId === FARM
        ? farmFlow
        : Math.min(MATURE_LITRES - (s.irrigatedLitres ?? 0), (mossRate * efficiency) / 60);
    const demand = sum(clients, need);
    let room = Math.max(
      0,
      demand + CAPACITY * tanks.length - stock - sum(tanks, (t) => tankReservations[t.id] ?? 0)
    );
    for (const p of pumps) {
      const ice = surveySite(p, spent, context);
      const c = get(p);
      c.depositKey = ice.key;
      c.drawn = Math.max(
        0,
        Math.min(room, ice.left - (reserved[ice.key] ?? 0), 0.1 * efficiency * boost)
      );
      reserved[ice.key] = (reserved[ice.key] ?? 0) + c.drawn;
      room -= c.drawn;
      c.litresPerMinute = c.drawn * 60;
    }
    const output = sum(pumps, (p) => get(p).drawn);
    const ratio = demand ? Math.min(1, (output + stock) / demand) : 0;
    let balance = output - demand * ratio;
    for (const t of tanks) {
      const fill = stored[t.id] ?? 0;
      const delta = Math.max(
        -fill,
        Math.min(Math.max(0, CAPACITY - fill - (tankReservations[t.id] ?? 0)), balance)
      );
      get(t).storedDelta = delta;
      get(t).litresPerMinute = Math.abs(delta) * 60;
      balance -= delta;
    }
    for (const s of group) {
      const c = get(s);
      c.clients = clients.length;
      if (c.source) c.litresPerMinute = need(s) * ratio * 60;
      if (s.blueprintId === PIPE) c.litresPerMinute = Math.max(output, demand * ratio) * 60;
      c.status =
        efficiency <= 0
          ? 'No power'
          : s.blueprintId === EXTRACTOR && surveySite(s, spent, context).left <= 0
            ? 'Dry lens'
            : c.storedDelta > 1e-9
              ? 'Filling'
              : c.storedDelta < -1e-9
                ? 'Discharging'
                : !demand
                  ? 'Idle'
                  : !ratio
                    ? 'No water'
                    : ratio < 1
                      ? 'Supply limited'
                      : efficiency < 1
                        ? 'Limited by power'
                        : 'Irrigating';
    }
  }
  return circuits;
}
export function irrigate(litres: number, rate: number, seconds: number) {
  const next = litres + (rate * seconds) / 60;
  return next >= MATURE_LITRES - 1e-9 ? MATURE_LITRES : next;
}
