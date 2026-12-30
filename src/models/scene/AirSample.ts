import { finitePoint, type Point2 } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';

/**
 * Accelerated game economy. The mixed reservoir stores gas amounts per million
 * starting molecules. Converting CO2 binds carbon and releases one O2 molecule.
 * Each native unit carries the same pressure in this simplified game model.
 * Venting adds gas, vaults bind it in rock and imports add well-mixed air.
 * Local anomalies affect safety without contributing to global inventories.
 */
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
export const kPaPerUnit = AIR.initialPressure / (AIR.oxygen + AIR.co2 + AIR.inert);

export interface Gas {
  oxygen: number;
  co2: number;
  heat: number;
}
export interface Station {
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
export const clamp = (value: number, lo = 0, hi = 1) =>
  Number.isFinite(value) ? Math.max(lo, Math.min(hi, value)) : lo;
export const between = (n: unknown, min: number, max: number): n is number =>
  typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
const CELL = 64;
const COLUMNS = WorldManager.WORLD_WIDTH / CELL;
export const greenhouse = (co2: number) => 12 * Math.log(Math.max(0.25, co2 / AIR.co2));
const column = (n: number) => ((n % COLUMNS) + COLUMNS) % COLUMNS;
/** Bilinear splats make a plume cross cell boundaries and the map seam smoothly. */
export function neighbours(p: Point2, visit: (k: string, w: number) => void) {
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
