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
import {
  AIR_TERMINAL,
  CARBON_VAULT,
  PLANET_INDUSTRY,
  SOLAR_MIRROR,
} from '@/models/machines/PlanetIndustry';
import type { ProductionState } from '@/models/machines/Production';
import { finitePoint, worldPosition, type Point2 } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';

/**
 * Accelerated game economy. The mixed reservoir stores gas amounts per million
 * starting molecules. Converting CO2 binds carbon and releases one O2 molecule.
 * Each native unit carries the same pressure in this simplified game model.
 * Venting adds gas, vaults bind it in rock and imports add well-mixed air.
 * Local anomalies affect safety without contributing to global inventories.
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
  // Planetary engineering. One paid powered second controls an orbital fleet
  // or a field of vaults. Pressure is in kPa, temperature in °C.
  initialPressure: 0.61,
  importTarget: 100,
  importPerSecond: 0.02,
  co2Target: 0.04,
  sequestrationPerSecond: 180,
  temperatureTarget: 12,
  solarPerSecond: 0.055,
  solarDecaySeconds: 1800,
  exchangeBoost: 40,
  pressureMin: 80,
  pressureMax: 110,
  oxygenMin: 19.5,
  oxygenMax: 23.5,
  oxygenKPaMin: 18,
  oxygenKPaMax: 23,
  co2Max: 0.1,
  temperatureMin: 5,
  temperatureMax: 32,
  stableSeconds: 120,
  // Plume mixing and planetary cooling are on different timescales.
  plumeSeconds: 90,
  coolingSeconds: 720,
} as const;
export const CLIMATE_GOALS = [
  { name: 'Second settlement', districts: 2, inhabited: 0, oxygen: 0, xp: 10 },
  { name: 'Oxygen network', districts: 3, inhabited: 0, oxygen: 1, xp: 30 },
  { name: 'Oxygen reserve', districts: 3, inhabited: 3, oxygen: 20, xp: 60 },
  { name: 'Open sky', districts: 3, inhabited: 3, oxygen: 0, xp: 100 },
] as const;
export const CONDENSATE_AWARD = 2;
export const OPEN_SKY_AWARD = 4;
const kPaPerUnit = AIR.initialPressure / (AIR.oxygen + AIR.co2 + AIR.inert);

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
  planetReceipts: Record<string, number>;
  imported: number; // kPa of imported 21% oxygen, 79% inert buffer
  sequestered: number; // Native CO₂ units bound in rock
  solarHeat: number;
  stableSeconds: number;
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
  safeDistricts: number;
  multiplier: number;
  stations: ExchangeStatus[];
  captured: number;
  regulating: boolean;
  vented: number;
  co2KPaPerMinute: number;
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
    planetReceipts: {},
    imported: 0,
    sequestered: 0,
    solarHeat: 0,
    stableSeconds: 0,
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
const greenhouse = (co2: number) => 12 * Math.log(Math.max(0.25, co2 / AIR.co2));
const maxSolarHeat = AIR.temperatureTarget - AIR.temperature - greenhouse(0);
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
  if (
    raw.planetReceipts &&
    typeof raw.planetReceipts === 'object' &&
    !Array.isArray(raw.planetReceipts)
  )
    clean.planetReceipts = Object.fromEntries(
      Object.entries(raw.planetReceipts).filter(([, q]) => between(q, 0, Number.MAX_SAFE_INTEGER))
    );
  if (safeCount(raw.paidFlights, Number.MAX_SAFE_INTEGER)) clean.paidFlights = raw.paidFlights;
  if (safeCount(raw.awards, CLIMATE_GOALS.length)) clean.awards = raw.awards;
  // Original v1 saves predate vaults, air terminals and mirrors.
  const sequestered = raw.sequestered ?? 0;
  if (
    !between(sequestered, 0, LIMIT) ||
    !between(raw.oxygen, 0, LIMIT) ||
    !between(raw.co2, 0, LIMIT) ||
    !between(raw.heat, 0, maxHeat) ||
    raw.oxygen + raw.co2 + sequestered < AIR.oxygen + AIR.co2 - 0.01 ||
    raw.oxygen + raw.co2 + sequestered > LIMIT + 0.01 ||
    // An impossible vault balance would strand the player without enough CO₂
    // to finish the oxygen reserve. Pre-vault saves may have very little CO₂.
    (sequestered > 0 &&
      raw.co2 < protectedCO2(raw.oxygen, AIR.inert + raw.oxygen + raw.co2 + sequestered) - 0.01)
  )
    return clean;
  clean.oxygen = raw.oxygen;
  clean.co2 = raw.co2;
  clean.heat = raw.heat;
  clean.sequestered = sequestered;
  if (between(raw.imported, 0, AIR.importTarget)) clean.imported = raw.imported;
  if (between(raw.solarHeat, 0, maxSolarHeat)) clean.solarHeat = raw.solarHeat;
  if (
    clean.awards >= OPEN_SKY_AWARD - 1 &&
    safeCount(raw.stableSeconds, AIR.stableSeconds) &&
    airAt(clean).breathable
  )
    clean.stableSeconds = raw.stableSeconds;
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
  const amount = Math.min(
    quantity * AIR.coolantCo2,
    LIMIT - previous.oxygen - previous.co2 - previous.sequestered
  );
  if (amount <= 0) return previous;
  const next = { ...previous, co2: previous.co2 + amount, cells: { ...previous.cells } };
  if (finitePoint(position))
    addPlume(next.cells, Object.keys(next.cells).length, position, 0, amount, 0);
  if (!airAt(next).breathable) next.stableSeconds = 0;
  return next;
}

const separation = (a: Point2, b: Point2) => {
  const dx = Math.abs(a.x - b.x) % WorldManager.WORLD_WIDTH;
  return Math.hypot(Math.min(dx, WorldManager.WORLD_WIDTH - dx), a.z - b.z);
};

// Milestones measure the colony's own conversion work. Importing oxygen or
// removing CO₂ cannot improve this fraction by changing the denominator.
const inventory = (air: Atmosphere) => AIR.inert + air.oxygen + air.co2 + air.sequestered;
export const nativeOxygen = (air: Atmosphere) => (100 * air.oxygen) / inventory(air);

// Protect the feedstock needed to complete the native oxygen reserve even
// when vaults start before the first plants. Keep a further 0.04 kPa aloft.
function protectedCO2(oxygen: number, total: number) {
  return Math.max(0, (total * AIR.oxygenTarget) / 100 - oxygen) + AIR.co2Target / kPaPerUnit;
}

function availableCO2(air: Atmosphere) {
  return Math.max(0, air.co2 - protectedCO2(air.oxygen, inventory(air)));
}

export function exchangeMultiplier(air: Atmosphere, network: number) {
  return 2 * network * (1 + (AIR.exchangeBoost - 1) * (air.imported / AIR.importTarget));
}

export function atClimateTarget(air: Atmosphere, blueprintId: string) {
  if (blueprintId === AIR_TERMINAL) return air.imported >= AIR.importTarget;
  // Wait for a full second's worth of new emissions before restarting.
  if (blueprintId === CARBON_VAULT) return availableCO2(air) < AIR.sequestrationPerSecond;
  // Mirrors must remain supplied even at the target temperature.
  return false;
}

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
  const pressure = (oxygen + co2 + AIR.inert) * kPaPerUnit + air.imported;
  const oxygenKPa = oxygen * kPaPerUnit + (air.imported * AIR.oxygenTarget) / 100;
  const co2KPa = co2 * kPaPerUnit;
  const temperature = AIR.temperature + heat + greenhouse(co2) + air.solarHeat;
  const o2Percent = (100 * oxygenKPa) / pressure;
  const breathable =
    between(pressure, AIR.pressureMin, AIR.pressureMax) &&
    between(o2Percent, AIR.oxygenMin, AIR.oxygenMax) &&
    between(oxygenKPa, AIR.oxygenKPaMin, AIR.oxygenKPaMax) &&
    co2KPa <= AIR.co2Max &&
    between(temperature, AIR.temperatureMin, AIR.temperatureMax);
  // Hot air drives particle lift. Greenery and dense air reduce airborne dust.
  const lift = clamp(
    1 + (temperature - AIR.temperature) * 0.025 - (o2Percent - AIR.oxygen / 10000) * 0.04,
    0.45,
    1.65
  );
  const dustFactor = lift * (1 - 0.58 * (air.imported / AIR.importTarget));
  return {
    oxygen: o2Percent,
    co2: (100 * co2KPa) / pressure,
    temperature,
    dustFactor,
    pressure,
    oxygenKPa,
    co2KPa,
    breathable,
  };
}

/** A permanent milestone never overrides an unsafe outdoor reading. */
export function canUnseal(air: Atmosphere, position?: Point2) {
  return (
    air.awards >= OPEN_SKY_AWARD &&
    airAt(air).breathable &&
    (position === undefined || (finitePoint(position) && airAt(air, position).breathable))
  );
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
    inhabited,
    inhabitedDistricts: Math.min(districts.length, inhabited.length),
    multiplier,
  };
}

// Production pays first. Consume only the uncredited part of each cumulative
// counter, including fractional power and work pending across a failed save.
function applyPlanetWork(next: Atmosphere, sites: Flux[], input: Inputs) {
  let imports = 0,
    sequestration = 0,
    solar = 0;
  const cycles = input.production.planetCycles;
  if (input.productionReady !== false && cycles) {
    const types = new Map(sites.map((s) => [s.id, s.type]));
    for (const [id, paid] of Object.entries(cycles)) {
      const recorded = next.planetReceipts[id] ?? 0;
      if (!between(paid, 0, Number.MAX_SAFE_INTEGER) || paid <= recorded) continue;
      // A building may have been dismantled since production saved its last
      // delivery. Placed building IDs retain the blueprint prefix.
      const type = types.get(id) ?? PLANET_INDUSTRY.find((s) => id.startsWith(s.id + '_'))?.id;
      const delta = paid - recorded;
      if (type === AIR_TERMINAL) imports += delta * AIR.importPerSecond;
      else if (type === CARBON_VAULT) sequestration += delta * AIR.sequestrationPerSecond;
      else if (type === SOLAR_MIRROR) solar += delta * AIR.solarPerSecond;
      else continue;
      next.planetReceipts[id] = paid;
    }
  }
  next.imported = Math.min(AIR.importTarget, next.imported + imports);
  const bound = Math.min(availableCO2(next), sequestration);
  next.co2 -= bound;
  next.sequestered += bound;

  // Solar forcing decays without paid maintenance. Aim the reflectors using
  // the new CO₂ inventory so mineralization cannot strand the planet frozen.
  const required = AIR.temperatureTarget - AIR.temperature - next.heat - greenhouse(next.co2);
  next.solarHeat = Math.min(
    Math.max(0, required),
    next.solarHeat * (1 - 1 / AIR.solarDecaySeconds) + solar
  );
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
  // Pressurized exchange networks support larger growing areas. Unconnected
  // greenery keeps its normal rate and every converted unit still costs CO₂.
  const boost = exchangeMultiplier(previous, net.multiplier);
  for (const s of sites) {
    s.vent += releases.get(s.id) ?? 0;
    releases.delete(s.id);
    if (net.covered.has(s.id)) s.capture *= boost;
    capture += s.capture;
    respiration += (occupants.get(s.id) ?? 0) * AIR.respiration;
    vent += s.vent;
    heatKw += s.kw;
  }
  // Dismantled since the batch completed. The global budget still applies.
  for (const amount of releases.values()) vent += amount;
  const breathScale = respiration ? Math.min(1, previous.oxygen / respiration) : 0;
  const ventScale = vent
    ? clamp((LIMIT - previous.co2 - previous.oxygen - previous.sequestered) / vent)
    : 0;
  const breathed = Math.min(respiration, previous.oxygen),
    vented = vent * ventScale;
  // Respiration and photosynthesis exchange equal gas amounts. Only venting
  // increases the mixture total. Throttle new conversion, never remove excess
  // oxygen from old saves or credit unavailable CO₂ to the local plumes.
  const mixture = inventory(previous) + vented;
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
    planetReceipts: { ...previous.planetReceipts },
    imported: previous.imported,
    sequestered: previous.sequestered,
    solarHeat: previous.solarHeat,
    stableSeconds: 0,
  };
  applyPlanetWork(next, sites, input);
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
  const oxygen = nativeOxygen(next);
  const safeDistricts = net.inhabited.filter((point) => airAt(next, point).breathable).length;
  const openSky = CLIMATE_GOALS[OPEN_SKY_AWARD - 1];
  if (
    previous.awards >= OPEN_SKY_AWARD - 1 &&
    net.districts >= openSky.districts &&
    safeDistricts >= openSky.inhabited &&
    airAt(next).breathable
  )
    next.stableSeconds = Math.min(AIR.stableSeconds, previous.stableSeconds + 1);
  let xp = 0;
  for (const goal of CLIMATE_GOALS.slice(next.awards)) {
    if (
      net.districts < goal.districts ||
      net.inhabitedDistricts < goal.inhabited ||
      oxygen < goal.oxygen ||
      (goal === openSky && next.stableSeconds < AIR.stableSeconds)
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
    safeDistricts,
    multiplier: net.multiplier,
    stations: net.stations,
    captured,
    regulating: headroom < capture,
    respiration: breathed,
    vented,
    co2KPaPerMinute: (next.co2 - previous.co2) * kPaPerUnit * 60,
    heatKw,
    residentsRecycling,
    residentsCondensing,
    waterSavedPerMinute: (savedRations * 60) / RATION_SECONDS,
  };
  return { next, report, xp };
}
