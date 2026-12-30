export { witherSeconds } from './FlowerGenes';
import {
  kindOf,
  resistance,
  witherSeconds,
  type FlowerGenes,
  type FlowerPlot,
} from './FlowerGenes';
import { survey, type Quantities } from '../machines/Irrigation';
import type { ResourceFrame, Point2 } from '../machines/Spatial';
import { AIR, airAt, type Atmosphere } from '../scene/AirSample';
import type { Habitat } from './Biosphere';

// Game balance values, shared by the lab, planting checks and simulation.
export interface WaterTable {
  waterFrame?: ResourceFrame | null;
  waterFrameBroken?: boolean;
  spent?: Quantities;
}
export interface Climate {
  // Enclosed beds have their own watering and nutrient cycle.
  moisture?: number;
  rooted?: boolean;
  soil: number;
  temperature: number;
  pressure: number;
}
export const surfaceLowOffset = 7;
export const startingLow = AIR.temperature - surfaceLowOffset;
export const startingPressure = AIR.initialPressure;
export const retention = (soil: number) => 0.72 + 0.48 * soil;

// Read the same lens as a nearby extractor in the saved resource frame.
// Its remaining ice influences local dampness as the air warms and thickens.
// This is a habitat modifier, never a second withdrawal from the water grid.
export function surfaceClimate(
  at: Point2,
  soil: number,
  air?: Atmosphere,
  table?: WaterTable,
  spray = 0,
  rooted = false
) {
  const reading = air && airAt(air, at);
  const temperature = (reading?.temperature ?? AIR.temperature) - surfaceLowOffset;
  const pressure = reading?.pressure ?? AIR.initialPressure;
  const origin = table?.waterFrame?.origin;
  const thaw = clamp((temperature + 45) / 43) * clamp(pressure / 40);
  const available =
    thaw && !table?.waterFrameBroken
      ? survey(origin ? { x: at.x - origin.x, z: at.z - origin.z } : at, table?.spent).left
      : 0;
  const moisture = clamp((spray + (thaw * available) / 48) * retention(soil));
  return { soil, temperature, pressure, moisture, rooted };
}
const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const canFruit = (g: FlowerGenes) => kindOf(g) === 'tree' || kindOf(g) === 'vine';
export const outdoorLevel = (g: FlowerGenes) =>
  g.pioneer ? 1 : kindOf(g) === 'tree' ? 7 : kindOf(g) === 'vine' ? 5 : 3;
export function limits(g: FlowerGenes) {
  const h = resistance(g);
  const demand = { tree: 0.55, vine: 0.43, flower: 0.34, mushroom: 0.26 }[kindOf(g)];
  const cold = { tree: 8, vine: 6, flower: 4, mushroom: 0 }[kindOf(g)];
  const size = 0.1 * (g.size - 1);
  const round = (n: number) => Math.round(100 * n) / 100;
  const soil =
    g.pioneer === 'mycelium'
      ? 0
      : g.pioneer === 'moss'
        ? Math.max(0.12, round(0.4 + size - 0.23 * h))
        : Math.max(0.01, round(demand + size - 0.23 * h));
  const thirst = g.pioneer === 'mycelium' ? 0.08 : g.pioneer === 'moss' ? 0.23 : demand * 0.66;
  const moisture = round(Math.max(0.05, thirst + size + 0.18 * (1 - h)));
  // Pressure spans two orders of magnitude between an indoor cultivar and
  // the surface. Use a power curve to keep early crosses meaningful.
  return {
    soil,
    moisture,
    minC: Math.round(cold - 91 * h + 3 * (g.size - 1)),
    maxC: Math.round(34 + g.curl * 7 + 4 * h),
    minKPa: Math.round(100 * (0.21 + (38 + 10 * demand) * Math.pow(1 - h, 2.5))) / 100,
    maxKPa: 110 + g.petals,
  };
}
function missingRoots(g: FlowerGenes, climate: Climate) {
  return g.pioneer === 'moss' && climate.rooted === false;
}
export function habitatFit(g: FlowerGenes, climate: Climate) {
  const t = limits(g),
    issues: string[] = [];
  if (missingRoots(g, climate)) issues.push('Spray mycelium spores here first');
  if ((climate.moisture ?? 1) < t.moisture) issues.push('Too dry');
  if (climate.soil < t.soil) issues.push('Poor soil');
  if (climate.temperature < t.minC) issues.push('Too cold');
  if (climate.temperature > t.maxC) issues.push('Too hot');
  if (climate.pressure < t.minKPa) issues.push('Low pressure');
  if (climate.pressure > t.maxKPa) issues.push('High pressure');
  return issues;
}
export function indoorClimate(bed: Habitat | undefined, glass: boolean, powered = true): Climate {
  const integrity = powered ? (glass ? 1 : (bed?.health ?? 1)) : 0;
  const soil = bed
    ? Math.min(
        1,
        0.07 +
          0.54 * Math.min(1, bed.nutrients) +
          0.27 * bed.forest +
          0.12 * Math.min(1, bed.nutrients / 20)
      )
    : 0.89;
  return {
    soil,
    temperature: Math.round(startingLow + (21 - startingLow) * integrity),
    pressure: startingPressure + (85 - startingPressure) * integrity,
  };
}

export function advanceVitality(p: FlowerPlot, climate: Climate, watered = true) {
  const h = p.health ?? 1;
  if (h <= 0) {
    p.wither = Math.min(witherSeconds, (p.wither ?? 0) + 1);
    return p.wither === witherSeconds ? 'gone' : 'dead';
  }
  const l = limits(p.genes);
  const gap = Math.max(
    watered ? 0 : 0.7,
    missingRoots(p.genes, climate) ? 0.5 : 0,
    l.moisture - (climate.moisture ?? 1),
    l.soil - climate.soil,
    (l.minC - climate.temperature) / 60,
    (climate.temperature - l.maxC) / 30,
    (l.minKPa - climate.pressure) / 45,
    (climate.pressure - l.maxKPa) / 45
  );
  if (gap > 0) {
    p.health = clamp(h - (0.004 + 0.01 * Math.min(1, gap)) * (1 - 0.36 * resistance(p.genes)));
    if (p.health === 0) {
      p.fruit = 0;
      p.wither = 0;
      return 'dead';
    }
    return 'stressed';
  }
  if (h < 1) p.health = clamp(h + 0.016);
  if (canFruit(p.genes) && p.growth >= 1 && h > 0.55) {
    const next = (p.fruit ?? 0) + 1 / (kindOf(p.genes) === 'tree' ? 60 : 45);
    p.fruit = next >= 1 - 1e-9 ? 1 : next;
  }
  return 'healthy';
}
