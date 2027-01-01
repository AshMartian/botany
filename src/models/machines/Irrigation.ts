import { tankCapacity } from '@/models/building/StructureUpgrades';
import { gasPipe } from './PipeMedia';
import { routeShares, type Sink } from './BranchFlow';
import { balanceTanks } from './TankBalance';
import type { SiteLine } from '@/models/building/SitePlan';
import {
  regionalDistance,
  worldPosition,
  localPosition,
  resourcePosition,
  type SpatialContext,
} from './Spatial';
import type { PlacedBuildingData } from '@/stores/buildingStore';
export const HOSE_RANGE = 18;
/** An extractor can draw from its cell and the eight cells sharing an edge or corner. */
export const INTAKE_CELLS = 1;
export const MATURE_LITRES = 2;
export const EXTRACTOR = 'water_extractor_01';
export const SEEDER = 'moss_seeder_01';
export const TANK = 'water_tank_01';
export const PIPE = 'pipe_joint_01';
export const FARM = 'hydroponics_01';
export const LANDER = 'landing_pad_01';
export const PAD = 'terrain_pad_01';
export const CAPACITY = tankCapacity();
export const CELL = 12;
export const MAX_LENS_LITRES = 48;
export type Site = Pick<
  PlacedBuildingData,
  'id' | 'position' | 'globalPosition' | 'blueprintId' | 'irrigatedLitres' | 'upgradeLevel'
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
  const capacity = seed % 5 === 4 ? 0 : 12 + (seed % (MAX_LENS_LITRES - 12 + 1));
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
  if (context?.engineOrigin.chart)
    return surveyLocal(
      site.globalPosition
        ? localPosition(site.globalPosition, context.engineOrigin)
        : site.position,
      spent,
      context
    );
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
/** Prefer the richest reachable lens; shared reservations prevent double allocation. */
export function surveyIntakeCells(
  site: Site,
  spent: Quantities = {},
  context?: SpatialContext,
  reserved: Quantities = {}
) {
  const center = surveySite(site, spent, context);
  const cells = [center];
  for (let z = -INTAKE_CELLS; z <= INTAKE_CELLS; z++)
    for (let x = -INTAKE_CELLS; x <= INTAKE_CELLS; x++) {
      if (!x && !z) continue;
      const candidate = survey({ x: center.x + x * CELL, z: center.z + z * CELL }, spent);
      cells.push(candidate);
    }
  return cells.sort(
    (a, b) =>
      Math.max(0, b.left - (reserved[b.key] ?? 0)) - Math.max(0, a.left - (reserved[a.key] ?? 0))
  );
}
export function surveyIntake(
  site: Site,
  spent: Quantities = {},
  context?: SpatialContext,
  reserved: Quantities = {}
) {
  return surveyIntakeCells(site, spent, context, reserved)[0];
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
export function siteSeparation(a: Site, b: Site, context?: SpatialContext) {
  if (!context?.engineOrigin.chart) return separation(a.position, b.position);
  const first = worldPosition(a, context.engineOrigin),
    second = worldPosition(b, context.engineOrigin);
  return Math.hypot(regionalDistance(first, second, context.engineOrigin), second.y - first.y);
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
  lines: readonly SiteLine[] = [],
  siteEfficiency?: ReadonlyMap<string, number>,
  // Unspecified for layout previews with a fully planted tray.
  cropDemand?: (id: string) => number,
  // A connected tray with room for a whole ration can grow independently of pantry demand.
  exportRoom?: (id: string) => boolean,
  harvestBlocked?: (id: string) => boolean
) {
  // Paid runs take precedence over automatic hoses. Pausing returns to auto.
  const gasHubs = new Set(lines.filter((l) => gasPipe(l)).flatMap((l) => [l.from, l.to]));
  const pipes = lines.filter((l) => l.kind === 'pipe' && !gasPipe(l) && !l.paused);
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
    .filter(
      (s) => [EXTRACTOR, PIPE, TANK, SEEDER, FARM].includes(s.blueprintId) && !gasHubs.has(s.id)
    )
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
      else if (s.blueprintId === FARM && harvestBlocked?.(s.id)) c.status = 'Buffer full';
      else if (s.blueprintId === FARM && cropDemand && !cropDemand(s.id)) c.status = 'Sow soy';
      else if (s.blueprintId === FARM && !farmLitres && !exportRoom?.(s.id))
        c.status = 'Pantry full';
      else beds.push(s);
    } else hubs.push(s);
  }
  // Connect trunk nodes with a minimum spanning forest. Pumps relay only on paid runs.
  const parent = new Map(hubs.map((s) => [s, s]));
  function root(s: Site) {
    while (parent.get(s) !== s) s = parent.get(s)!;
    return s;
  }
  const spans: { a: Site; b: Site; d: number }[] = [];
  hubs.forEach((a, i) => {
    for (let j = 0; j < i; j++) {
      const b = hubs[j];
      if (
        a.blueprintId === EXTRACTOR &&
        b.blueprintId === EXTRACTOR &&
        !spansById.has(JSON.stringify([a.id, b.id]))
      )
        continue;
      const d = siteSeparation(a, b, context);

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
      const d = siteSeparation(h, bed, context);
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
  const power = (s: Site) => siteEfficiency?.get(s.id) ?? efficiency;
  const valves = new Map(
    pipes.filter((l) => l.split).map((l) => [JSON.stringify([l.from, l.to]), l])
  );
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
        (s.blueprintId === EXTRACTOR && surveyIntake(s, spent, context).left > 0)
    );
    if (supplied)
      farms += group.filter((s) => s.blueprintId === FARM && !exportRoom?.(s.id)).length;
  }
  for (const group of groups.values()) {
    const pumps = group.filter((s) => s.blueprintId === EXTRACTOR);
    const tanks = group.filter((s) => s.blueprintId === TANK);
    const clients = group.filter((s) => get(s).source);
    const stock = sum(tanks, (t) => stored[t.id] ?? 0);
    const need = (s: Site) =>
      s.blueprintId === FARM
        ? Math.min(
            (power(s) * (cropDemand?.(s.id) ?? 1)) / 60,
            exportRoom?.(s.id) ? Infinity : farmLitres / Math.max(1, farms)
          )
        : Math.min(MATURE_LITRES - (s.irrigatedLitres ?? 0), (mossRate * power(s)) / 60);
    const demand = sum(clients, need);
    let output = 0,
      served = 0;
    if (valves.size && group.some((s) => pipes.some((l) => l.split && l.from === s.id))) {
      // Walk the actual hose/paid forest from each source. A reversed span
      // is an inlet at that junction, never a second outbound allocation.
      const neighbours = new Map(group.map((s) => [s, [] as Site[]]));
      for (const s of group)
        for (const next of get(s).links) {
          neighbours.get(s)?.push(next);
          neighbours.get(next)?.push(s);
        }
      const supply = (source: Site, budget: number, pump: boolean) => {
        const paths = new Map<Site, SiteLine[]>([[source, []]]);
        for (const [s, path] of paths)
          for (const next of neighbours.get(s) ?? []) {
            if (paths.has(next)) continue;
            const valve =
              valves.get(JSON.stringify([s.id, next.id])) ??
              valves.get(JSON.stringify([next.id, s.id]));
            paths.set(next, valve ? [...path, valve] : path);
          }
        let used = 0;
        const sinks: Sink[] = clients.map((s) => ({
          path: paths.get(s) ?? [],
          capacity: need(s) - get(s).litresPerMinute / 60,
          receive(n) {
            get(s).litresPerMinute += n * 60;
            used += n;
            served += n;
          },
        }));
        if (pump)
          for (const t of tanks) {
            sinks.push({
              path: paths.get(t) ?? [],
              capacity:
                tankCapacity(t) -
                (stored[t.id] ?? 0) -
                (tankReservations[t.id] ?? 0) -
                get(t).storedDelta,
              receive(n) {
                get(t).storedDelta += n;
                used += n;
              },
            });
          }
        routeShares(budget, sinks);
        return used;
      };
      for (const p of pumps) {
        const ice = surveyIntake(p, spent, context, reserved),
          c = get(p);
        c.depositKey = ice.key;
        c.drawn = supply(
          p,
          Math.max(0, Math.min(ice.left - (reserved[ice.key] ?? 0), 0.1 * power(p) * boost)),
          true
        );
        reserved[ice.key] = (reserved[ice.key] ?? 0) + c.drawn;
        c.litresPerMinute = c.drawn * 60;
        output += c.drawn;
      }
      for (const t of tanks) {
        const c = get(t);
        if (c.storedDelta <= 0) c.storedDelta -= supply(t, stored[t.id] ?? 0, false);
        c.litresPerMinute = Math.abs(c.storedDelta) * 60;
      }
    } else {
      let room = Math.max(
        0,
        demand + sum(tanks, tankCapacity) - stock - sum(tanks, (t) => tankReservations[t.id] ?? 0)
      );
      for (const p of pumps) {
        const ice = surveyIntake(p, spent, context, reserved);
        const c = get(p);
        c.depositKey = ice.key;
        c.drawn = Math.max(
          0,
          Math.min(room, ice.left - (reserved[ice.key] ?? 0), 0.1 * power(p) * boost)
        );
        reserved[ice.key] = (reserved[ice.key] ?? 0) + c.drawn;
        room -= c.drawn;
        c.litresPerMinute = c.drawn * 60;
      }
      output = sum(pumps, (p) => get(p).drawn);
      const ratio = demand ? Math.min(1, (output + stock) / demand) : 0;
      served = demand * ratio;
      for (const s of clients) get(s).litresPerMinute = need(s) * ratio * 60;
      let balance = output - served;
      for (const t of tanks) {
        const fill = stored[t.id] ?? 0;
        const delta = Math.max(
          -fill,
          Math.min(Math.max(0, tankCapacity(t) - fill - (tankReservations[t.id] ?? 0)), balance)
        );
        get(t).storedDelta = delta;
        get(t).litresPerMinute = Math.abs(delta) * 60;
        balance -= delta;
      }
    }
    balanceTanks(group, tanks, circuits, stored, tankReservations, tankCapacity, pipes);
    for (const s of group) {
      const c = get(s);
      c.clients = clients.length;
      const ratio = c.source ? c.litresPerMinute / (need(s) * 60 || 1) : served / (demand || 1);
      if (s.blueprintId === PIPE) c.litresPerMinute = Math.max(output, served) * 60;
      c.status =
        power(s) <= 0
          ? 'No power'
          : s.blueprintId === EXTRACTOR && surveyIntake(s, spent, context).left <= 0
            ? 'Dry lens'
            : c.storedDelta > 1e-9
              ? 'Filling'
              : c.storedDelta < -1e-9
                ? 'Discharging'
                : !demand
                  ? c.litresPerMinute > 1e-8
                    ? 'Supplying storage'
                    : 'Idle'
                  : !ratio
                    ? 'No water'
                    : ratio < 1 - 1e-8
                      ? 'Supply limited'
                      : power(s) < 1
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
