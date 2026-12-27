import { wiredSites } from '@/models/building/SitePlan';
import { DOME, GLASSHOUSE } from '@/models/biology/Biosphere';
import {
  CAPACITY,
  FARM,
  MATURE_LITRES,
  RATION_SECONDS,
  SEEDER,
  TANK,
  type Circuit,
  type Site,
} from '@/models/machines/Irrigation';
import {
  getMachineDemandKw,
  getMachineGenerationKw,
  getMachineInternalPowerKw,
  MachineRegistry,
} from '@/models/machines/MachineSDK';
import type { ProductionState } from '@/models/machines/Production';
import { finitePoint, worldPosition, type Point2 } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';

/**
 * Accelerated game economy. The mixed reservoir stores gas amounts per million
 * starting molecules. Converting CO2 binds carbon and releases one O2 molecule.
 * Venting adds mass, so HUD percentages are always computed from the new total.
 * Local fields are short-lived anomalies, never a second source of gas or XP.
 */
export const EXCHANGE = 'atmosphere_exchange_01';
export const AIR = {
  oxygen: 1300,
  oxygenTarget: 21,
  co2: 953200,
  inert: 45500,
  temperature: -63,
  radius: 120,
  spacing: 600,
  seconds: 60,
  // O2 equivalent per second at full growth.
  moss: 0.5,
  hydroponics: 1,
  glasshouse: 2,
  recycling: 0.9,
  canopy: 0.95,
  living: 1.5,
  respiration: 0.002,
  ventPerKw: 0.012,
  heatPerKw: 0.00002,
  flightHeatKj: 80,
  flightCo2: 2,
  coolantCo2: 16,
  // Plume mixing and planetary cooling are on different timescales.
  plumeSeconds: 90,
  coolingSeconds: 720,
} as const;
export const CLIMATE_GOALS = [
  { name: 'Second settlement', districts: 2, inhabited: 0, oxygen: 0, xp: 10 },
  { name: 'Oxygen network', districts: 3, inhabited: 0, oxygen: 1, xp: 30 },
  { name: 'Terraformed atmosphere', districts: 3, inhabited: 3, oxygen: 20, xp: 60 },
] as const;
export const CONDENSATE_AWARD = 2;

interface Gas {
  oxygen: number;
  co2: number;
  heat: number;
}
interface Station {
  id: string;
  seconds: number;
}
export interface Atmosphere extends Gas {
  version: 1;
  cells: Record<string, Gas>;
  stations: Station[];
  awards: number;
  paidFlights: number | null;
  coolantReceipts: Record<string, number>;
}
export interface ExchangeStatus extends Station {
  enabled: boolean;
  power: boolean;
  greenery: number;
  generation: number;
  demand: number;
  home: boolean;
  water: number;
  counts: boolean;
  recycling: boolean;
  residents: number;
  canopy: number;
}
export interface ClimateReport {
  districts: number;
  inhabitedDistricts: number;
  multiplier: number;
  stations: ExchangeStatus[];
  captured: number;
  regulating: boolean;
  vented: number;
  respiration: number;
  heatKw: number;
  residentsRecycling: number;
  residentsCondensing: number;
  waterSavedPerMinute: number;
}
export function newAtmosphere(): Atmosphere {
  return {
    version: 1,
    oxygen: AIR.oxygen,
    co2: AIR.co2,
    heat: 0,
    cells: {},
    stations: [],
    awards: 0,
    paidFlights: null,
    coolantReceipts: {},
  };
}
const clamp = (value: number, lo = 0, hi = 1) =>
  Number.isFinite(value) ? Math.max(lo, Math.min(hi, value)) : lo;
const between = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
const CELL = 64;
const COLUMNS = WorldManager.WORLD_WIDTH / CELL;
const LIMIT = 5e6;
const localLimit = 1e6;
const maxHeat = 60;
const maxCells = 2048;
const column = (n: number) => ((n % COLUMNS) + COLUMNS) % COLUMNS;
const safeCount = (v: unknown, max: number): v is number =>
  between(v, 0, max) && Number.isInteger(v);

export function restoreAtmosphere(value: unknown): Atmosphere {
  const raw = value as Partial<Atmosphere> | null;
  const clean = newAtmosphere();
  if (raw?.version !== 1) return clean;
  if (
    raw.coolantReceipts &&
    typeof raw.coolantReceipts === 'object' &&
    !Array.isArray(raw.coolantReceipts)
  )
    clean.coolantReceipts = Object.fromEntries(
      Object.entries(raw.coolantReceipts).filter(([, q]) => safeCount(q, Number.MAX_SAFE_INTEGER))
    );
  if (safeCount(raw.paidFlights, Number.MAX_SAFE_INTEGER)) clean.paidFlights = raw.paidFlights;
  if (safeCount(raw.awards, CLIMATE_GOALS.length)) clean.awards = raw.awards;
  if (
    !between(raw.oxygen, 0, LIMIT) ||
    !between(raw.co2, 0, LIMIT) ||
    !between(raw.heat, 0, maxHeat) ||
    raw.oxygen + raw.co2 < AIR.oxygen + AIR.co2 - 0.01 ||
    raw.oxygen + raw.co2 > LIMIT + 0.01
  )
    return clean;
  clean.oxygen = raw.oxygen;
  clean.co2 = raw.co2;
  clean.heat = raw.heat;
  if (raw.cells && typeof raw.cells === 'object' && !Array.isArray(raw.cells)) {
    for (const [key, cell] of Object.entries(raw.cells).slice(0, maxCells)) {
      if (
        !/^\d{1,3},-?\d{1,9}$/.test(key) ||
        !cell ||
        !between(cell.heat, 0, maxHeat) ||
        !between(cell.co2, -localLimit, localLimit) ||
        !between(cell.oxygen, -localLimit, localLimit)
      )
        continue;
      clean.cells[key] = { oxygen: cell.oxygen, co2: cell.co2, heat: cell.heat };
    }
  }
  if (Array.isArray(raw.stations)) {
    const ids = new Set<string>();
    for (const s of raw.stations) {
      if (
        !s ||
        typeof s.id !== 'string' ||
        !s.id ||
        ids.has(s.id) ||
        !safeCount(s.seconds, AIR.seconds)
      )
        continue;
      ids.add(s.id);
      clean.stations.push({ id: s.id, seconds: s.seconds });
    }
  }
  return clean;
}

/** Bilinear splats make a plume cross cell boundaries and the map seam smoothly. */
function neighbours(p: Point2, visit: (k: string, w: number) => void) {
  const x = p.x / CELL,
    z = p.z / CELL,
    i = Math.floor(x),
    j = Math.floor(z);
  for (let dz = 0; dz < 2; dz++)
    for (let dx = 0; dx < 2; dx++) {
      const w = (1 - Math.abs(x - i - dx)) * (1 - Math.abs(z - j - dz));
      if (w > 0) visit(column(i + dx) + ',' + (j + dz), w);
    }
}
function addPlume(
  cells: Record<string, Gas>,
  count: number,
  position: Point2,
  oxygen: number,
  co2: number,
  kw: number
) {
  neighbours(position, (key, w) => {
    const prev = cells[key];
    if (!prev && count >= maxCells) return;
    if (!prev) count++;
    cells[key] = {
      oxygen: clamp((prev?.oxygen ?? 0) + w * 24 * oxygen, -localLimit, localLimit),
      co2: clamp((prev?.co2 ?? 0) + w * 24 * co2, -localLimit, localLimit),
      heat: clamp((prev?.heat ?? 0) + w * 0.0009 * kw, 0, maxHeat),
    };
  });
  return count;
}

/** Apply a paid hand craft immediately without advancing the simulation clock. */
export function releaseCoolant(previous: Atmosphere, quantity: number, position: Point2) {
  if (!safeCount(quantity, Number.MAX_SAFE_INTEGER) || !quantity) return previous;
  const amount = Math.min(quantity * AIR.coolantCo2, LIMIT - previous.oxygen - previous.co2);
  if (amount <= 0) return previous;
  const next = { ...previous, co2: previous.co2 + amount, cells: { ...previous.cells } };
  if (finitePoint(position))
    addPlume(next.cells, Object.keys(next.cells).length, position, 0, amount, 0);
  return next;
}

const separation = (a: Point2, b: Point2) => {
  const dx = Math.abs(a.x - b.x) % WorldManager.WORLD_WIDTH;
  return Math.hypot(Math.min(dx, WorldManager.WORLD_WIDTH - dx), a.z - b.z);
};

export function airAt(air: Atmosphere, position?: Point2) {
  let { oxygen, co2, heat } = air;
  if (position && finitePoint(position))
    neighbours(position, (k, w) => {
      const c = air.cells[k];
      if (c) {
        oxygen += w * c.oxygen;
        co2 += w * c.co2;
        heat += w * c.heat;
      }
    });
  oxygen = Math.max(0, oxygen);
  co2 = Math.max(0, co2);
  const total = oxygen + co2 + AIR.inert;
  const temperature = AIR.temperature + heat + 12 * Math.log(Math.max(0.25, co2 / AIR.co2));
  const o2Percent = (100 * oxygen) / total;
  // Hot air drives particle lift. Biological conversion diminishes airborne dust.
  const dustFactor = clamp(
    1 + (temperature - AIR.temperature) * 0.025 - (o2Percent - AIR.oxygen / 10000) * 0.04,
    0.45,
    1.65
  );
  return { oxygen: o2Percent, co2: (100 * co2) / total, temperature, dustFactor };
}

interface Inputs {
  sites: readonly Site[];
  origin: Point2;
  routes: ReadonlyMap<string, Circuit>;
  efficiency: number;
  production: ProductionState;
  productionReady?: boolean;
  disabled: Record<string, boolean>;
  stored: Record<string, number>;
  residents: readonly { home: string }[];
}
function flux(site: Site, input: Inputs, wired: Set<string>) {
  const { id, blueprintId: type } = site;
  const point = worldPosition(site, input.origin);
  const def = MachineRegistry.get(type);
  const enabled = !input.disabled[id];
  const nameplate = enabled && def ? getMachineDemandKw(def) * (wired.has(id) ? 0.9 : 1) : 0;
  const internal = enabled && def ? getMachineInternalPowerKw(def) : 0;
  const generation = enabled && def ? getMachineGenerationKw(def) : 0;
  const fraction = enabled ? clamp(input.efficiency) : 0;
  const meter =
    enabled && type === 'industrial_factory_01' ? input.production.units[id]?.meter : undefined;
  const demand = meter ? clamp(meter.demandKw, 0, 1000) : Math.max(0, nameplate - internal);
  // Factory meters include local battery dispatch. Terr-B has onboard generation.
  const kw = meter
    ? clamp(meter.drawKw, 0, 1000)
    : Math.min(internal, nameplate) + demand * fraction;
  const bed = input.production.biology?.beds[id];
  let capture = 0;
  if (enabled) {
    if (type === SEEDER) capture = AIR.moss * clamp((site.irrigatedLitres ?? 0) / MATURE_LITRES);
    if (type === FARM)
      capture =
        AIR.hydroponics * Math.min(fraction, clamp(input.routes.get(id)?.litresPerMinute ?? 0));
    if (type === GLASSHOUSE && fraction === 1) capture = AIR.glasshouse * clamp(bed?.forest ?? 0);
    if (type === DOME && bed)
      capture =
        AIR.living * clamp(bed.growth) * clamp(bed.health ?? 1) * (0.4 + 0.6 * clamp(bed.forest));
  }
  const industrial = [
    'industrial_factory_01',
    'replicator_01',
    'excavator_01',
    'polar_harvester_01',
    'soil_reclaimer_01',
  ].includes(type);
  return {
    id,
    type,
    point,
    enabled,
    demand,
    generation,
    kw,
    capture,
    canopy:
      capture &&
      (type === GLASSHOUSE || (type === DOME && bed?.growth === 1 && (bed.health ?? 1) >= 0.5))
        ? clamp(bed?.forest ?? 0)
        : 0,
    mature:
      capture > 0 &&
      ((type === SEEDER && capture === AIR.moss) ||
        (type === GLASSHOUSE && capture >= AIR.glasshouse / 2) ||
        (type === DOME && bed?.growth === 1 && (bed.health ?? 1) >= 0.5)),
    vent: industrial ? AIR.ventPerKw * kw : 0,
  };
}
type Flux = ReturnType<typeof flux>;

function network(
  prev: Atmosphere,
  sites: Flux[],
  input: Inputs,
  occupants: ReadonlyMap<string, number>
) {
  const streak = new Map(prev.stations.map((s) => [s.id, s.seconds]));
  const covered = new Set<string>();
  const districts: Point2[] = [];
  const inhabited: Point2[] = [];
  const recyclingHomes = new Set<string>();
  const condensateHomes = new Set<string>();
  const stations: ExchangeStatus[] = [];
  // Select a deterministic set. Neighbouring pumps cannot multiply a plant's yield twice.
  const exchanges = sites
    .filter((s) => s.type === EXCHANGE)
    .sort((a, b) => a.point.x - b.point.x || a.point.z - b.point.z || a.id.localeCompare(b.id));
  for (const e of exchanges) {
    const power = e.enabled && e.demand > 0 && clamp(input.efficiency) === 1;
    const homes: string[] = [];
    let generation = 0,
      demand = 0,
      water = 0,
      greenery = 0,
      canopy = 0,
      mature = false;
    for (const s of sites) {
      if (!s.enabled || separation(e.point, s.point) > AIR.radius) continue;
      generation += s.generation;
      demand += s.demand;
      if (s.type === TANK) water += clamp(input.stored[s.id] ?? 0, 0, CAPACITY);
      if (s.type === 'habitat_dome_01' || s.type === 'residential_tower_01') homes.push(s.id);
      if (s.capture > 0) {
        greenery++;
        canopy = Math.max(canopy, s.canopy);
        if (s.mature) mature = true;
        if (power) covered.add(s.id);
      }
    }
    const home = homes.length > 0;
    const sustained =
      power && generation > 0 && generation >= demand && home && water >= 1 && greenery > 0;
    const seconds = sustained ? Math.min(AIR.seconds, (streak.get(e.id) ?? 0) + 1) : 0;
    const residents = homes.reduce((n, id) => n + (occupants.get(id) ?? 0), 0);
    const sustainedNow = seconds === AIR.seconds;
    const separated = (p: Point2) => separation(e.point, p) >= AIR.spacing;
    const counts = sustainedNow && districts.every(separated);
    if (counts) districts.push(e.point);
    // Test the occupied stations themselves. Two exchanges serving one home
    // could otherwise straddle the spacing boundary of an unoccupied site.
    if (sustainedNow && residents && inhabited.every(separated)) inhabited.push(e.point);
    const recycling = mature && sustainedNow;
    if (recycling) {
      for (const id of homes) {
        recyclingHomes.add(id);
        if (canopy >= AIR.canopy) condensateHomes.add(id);
      }
    }
    stations.push({
      id: e.id,
      enabled: e.enabled,
      power,
      greenery,
      generation,
      demand,
      home,
      water,
      seconds,
      counts,
      recycling,
      residents,
      canopy,
    });
  }
  const multiplier = 1 + Math.min(4, Math.max(0, districts.length - 1)) * 0.25;
  return {
    covered,
    stations,
    recyclingHomes,
    condensateHomes,
    districts: districts.length,
    inhabitedDistricts: Math.min(districts.length, inhabited.length),
    multiplier,
  };
}

/** One simulation second. Return a replacement ledger for the colony's atomic save. */
export function advanceAtmosphere(previous: Atmosphere, input: Inputs) {
  const wired = wiredSites(input.sites, input.disabled, input.production.lines ?? []);
  const sites = input.sites.map((s) => flux(s, input, wired)).filter((s) => finitePoint(s.point));
  const occupants = new Map<string, number>();
  for (const r of input.residents)
    if (r.home) occupants.set(r.home, (occupants.get(r.home) ?? 0) + 1);
  const net = network(previous, sites, input, occupants);
  // Transit persists its paid takeoff counter before showing a drone. Baseline
  // existing saves after production loads, then only vent newly paid launches.
  const deck = input.production.flightDeck;
  const total = deck?.flights ?? 0;
  const paidFlights =
    input.productionReady === false || !safeCount(total, Number.MAX_SAFE_INTEGER)
      ? previous.paidFlights
      : Math.max(previous.paidFlights ?? 0, total);
  const launches = previous.paidFlights === null ? 0 : (paidFlights ?? 0) - previous.paidFlights;
  // DistrictTransit keys are origin-destination-time-attempt. Prefer the longest
  // matching site ID. Keep emissions global if the launch site was dismantled.
  const launchSite =
    launches && deck?.lastFlight
      ? sites
          .filter((s) => deck.lastFlight?.startsWith(s.id + '-'))
          .sort((a, b) => b.id.length - a.id.length)[0]
      : undefined;
  const exhaust = launches * AIR.flightCo2;
  const combustion = launches * AIR.flightHeatKj;
  if (launchSite) {
    launchSite.vent += exhaust;
    launchSite.kw += combustion;
  }
  // The production transaction owns the spend counter. The colony commits
  // matching receipts with the air, so retries and reloads cannot vent twice.
  const coolantReceipts = { ...previous.coolantReceipts };
  const releases = new Map<string, number>();
  if (input.productionReady !== false) {
    for (const [id, spent] of Object.entries(input.production.ventedCoolant ?? {})) {
      const paid = coolantReceipts[id] ?? 0;
      if (!safeCount(spent, Number.MAX_SAFE_INTEGER) || spent <= paid) continue;
      releases.set(id, (spent - paid) * AIR.coolantCo2);
      coolantReceipts[id] = spent;
    }
  }
  let capture = 0,
    respiration = 0,
    vent = launchSite ? 0 : exhaust,
    heatKw = launchSite ? 0 : combustion;
  for (const s of sites) {
    s.vent += releases.get(s.id) ?? 0;
    releases.delete(s.id);
    if (net.covered.has(s.id)) s.capture *= 2 * net.multiplier;
    capture += s.capture;
    respiration += (occupants.get(s.id) ?? 0) * AIR.respiration;
    vent += s.vent;
    heatKw += s.kw;
  }
  // Dismantled since the batch completed. The global budget still applies.
  for (const amount of releases.values()) vent += amount;
  const breathScale = respiration ? Math.min(1, previous.oxygen / respiration) : 0;
  const ventScale = vent ? clamp((LIMIT - previous.co2 - previous.oxygen) / vent) : 0;
  const breathed = Math.min(respiration, previous.oxygen),
    vented = vent * ventScale;
  // Respiration and photosynthesis exchange equal gas amounts. Only venting
  // increases the mixture total. Throttle new conversion, never remove excess
  // oxygen from old saves or credit unavailable CO₂ to the local plumes.
  const mixture = AIR.inert + previous.co2 + previous.oxygen + vented;
  const headroom = Math.max(0, (mixture * AIR.oxygenTarget) / 100 - (previous.oxygen - breathed));
  const captured = Math.min(capture, previous.co2, headroom);
  const captureScale = capture ? captured / capture : 0;
  const next: Atmosphere = {
    version: 1,
    oxygen: previous.oxygen - breathed + captured,
    co2: previous.co2 - captured + breathed + vented,
    heat: clamp(previous.heat * (1 - 1 / AIR.coolingSeconds) + AIR.heatPerKw * heatKw, 0, maxHeat),
    cells: {},
    stations: net.stations.map(({ id, seconds }) => ({ id, seconds })),
    awards: previous.awards,
    paidFlights,
    coolantReceipts,
  };
  const decay = 1 - 1 / AIR.plumeSeconds;
  let count = 0;
  for (const [key, c] of Object.entries(previous.cells)) {
    if (Math.max(Math.abs(c.oxygen), Math.abs(c.co2), c.heat * 1000) < 0.01) continue;
    next.cells[key] = { heat: c.heat * decay, oxygen: c.oxygen * decay, co2: c.co2 * decay };
    count++;
  }
  for (const s of sites) {
    const output =
      s.capture * captureScale - (occupants.get(s.id) ?? 0) * AIR.respiration * breathScale;
    if (!s.kw && !output && !s.vent) continue;
    count = addPlume(next.cells, count, s.point, output, s.vent * ventScale - output, s.kw);
  }
  const oxygen = airAt(next).oxygen;
  let xp = 0;
  for (const goal of CLIMATE_GOALS.slice(next.awards)) {
    if (
      net.districts < goal.districts ||
      net.inhabitedDistricts < goal.inhabited ||
      oxygen < goal.oxygen
    )
      break;
    next.awards++;
    xp += goal.xp;
  }
  const residentsRecycling = input.residents.filter((r) => net.recyclingHomes.has(r.home)).length;
  const residentsCondensing =
    next.awards >= CONDENSATE_AWARD
      ? input.residents.filter((r) => net.condensateHomes.has(r.home)).length
      : 0;
  const savedRations =
    (residentsRecycling - residentsCondensing) * AIR.recycling + residentsCondensing;
  const report: ClimateReport = {
    districts: net.districts,
    inhabitedDistricts: net.inhabitedDistricts,
    multiplier: net.multiplier,
    stations: net.stations,
    captured,
    regulating: headroom < capture,
    respiration: breathed,
    vented,
    heatKw,
    residentsRecycling,
    residentsCondensing,
    waterSavedPerMinute: (savedRations * 60) / RATION_SECONDS,
  };
  return { next, report, xp };
}
