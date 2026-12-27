export { witherSeconds } from './FlowerGenes';
import {
  kindOf,
  resistance,
  witherSeconds,
  type FlowerGenes,
  type FlowerPlot,
} from './FlowerGenes';
import type { Point2 } from '../machines/Spatial';
import { AIR, airAt, type Atmosphere } from '../scene/AirSample';
import type { Habitat } from './Biosphere';

// Game balance values, shared by the lab, planting checks and simulation.
export interface Climate {
  soil: number;
  temperature: number;
  pressure: number;
}
export const surfaceLowOffset = 7;
export const startingLow = AIR.temperature - surfaceLowOffset;
export const startingPressure = AIR.initialPressure;
export function surfaceClimate(at: Point2, soil: number, air?: Atmosphere): Climate {
  const reading = air && airAt(air, at);
  return {
    soil,
    temperature: (reading?.temperature ?? AIR.temperature) - surfaceLowOffset,
    pressure: reading?.pressure ?? AIR.initialPressure,
  };
}
const clamp = (x: number) => Math.max(0, Math.min(1, x));
export const canFruit = (g: FlowerGenes) => kindOf(g) === 'tree' || kindOf(g) === 'vine';
export const outdoorLevel = (g: FlowerGenes) =>
  g.pioneer ? 1 : kindOf(g) === 'tree' ? 7 : kindOf(g) === 'vine' ? 5 : 3;
export function limits(g: FlowerGenes) {
  const h = resistance(g);
  const demand = { tree: 0.55, vine: 0.43, flower: 0.34, mushroom: 0.26 }[kindOf(g)];
  const cold = { tree: 8, vine: 6, flower: 4, mushroom: 0 }[kindOf(g)];
  const soil = g.pioneer
    ? 0
    : Math.max(0.01, Math.round(100 * (demand + 0.1 * (g.size - 1) - 0.23 * h)) / 100);
  // Pressure spans two orders of magnitude between an indoor cultivar and
  // the surface. Use a power curve to keep early crosses meaningful.
  return {
    soil,
    minC: Math.round(cold - 91 * h + 3 * (g.size - 1)),
    maxC: Math.round(34 + g.curl * 7 + 4 * h),
    minKPa: Math.round(100 * (0.21 + (38 + 10 * demand) * Math.pow(1 - h, 2.5))) / 100,
    maxKPa: 110 + g.petals,
  };
}
export function habitatFit(g: FlowerGenes, climate: Climate) {
  const t = limits(g),
    issues: string[] = [];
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
