import alea from 'alea';
import { BuildRegistry } from '../building/BuildRegistry';
import type { ProductionSite } from '../machines/Production';
import { worldPosition, type Point2 } from '../machines/Spatial';
import type { Atmosphere } from '../scene/AirSample';
import { soilAt, type Biosphere, type SoilPatch } from './Biosphere';
import { discover, progress } from './Botany';
import {
  kindOf,
  validPlot,
  varyPlant,
  wildPlant,
  type FlowerGenes,
  type FlowerPlot,
} from './FlowerGenes';
import { growPlant } from './GrovePlants';
import { advanceVitality, habitatFit, outdoorLevel, surfaceClimate } from './PlantClimate';
import { crown } from './PlantSpace';

// World-space cells survive origin changes and the loss of the original
// sprayer. One pioneer mat and one taller plant can share a soil sample.
export const cellSize = 4;
export const wildLimit = 384;
export const matSoilCap = 0.74;
const driftLimit = 6;
export interface WildPlant extends FlowerPlot, Point2 {
  age: number;
  drift: number;
}
export interface WildPatch extends SoilPatch {
  mat?: WildPlant;
  plant?: WildPlant;
}
export type Wilderness = Record<string, WildPatch>;
export interface SeedFlight extends Point2 {
  genes: FlowerGenes;
  drift: number;
  age?: number;
}
const cell = (n: number) => Math.round(n / cellSize);
export const patchKey = (p: Point2) => cell(p.x) + ',' + cell(p.z);
const keyAt = (p: Point2) => ({ x: cell(p.x) * cellSize, z: cell(p.z) * cellSize });
const layers = ['plant', 'mat'] as const;
const range = (n: number, hi: number) => Number.isFinite(n) && n >= 0 && n <= hi;

export function validWild(w: Wilderness) {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return false;
  if (Object.values(w).filter((c) => c?.mat || c?.plant).length > wildLimit) return false;
  return Object.entries(w).every(([k, c]) => {
    if (
      !c ||
      !Number.isFinite(c.x) ||
      !Number.isFinite(c.z) ||
      k !== patchKey(c) ||
      c.x % cellSize !== 0 ||
      c.z % cellSize !== 0 ||
      !range(c.quality, 1) ||
      !range(c.carry, 1) ||
      c.carry === 1 ||
      c.radius !== cellSize
    )
      return false;
    return layers.every((layer) => {
      const p = c[layer];
      return (
        p === undefined ||
        (validPlot(p) &&
          Number.isFinite(p.x) &&
          Number.isFinite(p.z) &&
          patchKey(p) === k &&
          !!p.genes.pioneer === (layer === 'mat') &&
          Number.isInteger(p.age) &&
          range(p.age, 1800) &&
          Number.isInteger(p.drift) &&
          range(p.drift, driftLimit))
      );
    });
  });
}
function ground(b: Biosphere, point: Point2) {
  const fields = (b.wild ??= {});
  return (fields[patchKey(point)] ??= { ...keyAt(point), quality: 0, carry: 0, radius: cellSize });
}

// Only the final decomposition tick adds humus. Leave the excavation
// remainder intact and build on the richest pre-existing source of soil.
export function decompose(b: Biosphere, point: Point2, plot: FlowerPlot) {
  if (plot.growth <= 0) return;
  const before = soilAt(b, point).quality;
  const c = ground(b, point);
  const mass = kindOf(plot.genes) === 'tree' ? 0.24 : plot.genes.pioneer ? 0.09 : 0.14;
  c.quality = Math.min(1, before + mass * plot.growth);
}

export function wildStats(w?: Wilderness) {
  let count = 0,
    trees = 0,
    generation = 0,
    cover = 0;
  for (const c of Object.values(w ?? {}))
    for (const layer of layers) {
      const p = c[layer];
      if (!p || p.health === 0) continue;
      count++;
      const tree = kindOf(p.genes) === 'tree';
      if (tree) trees++;
      generation = Math.max(generation, p.genes.generation);
      cover += p.growth * (p.health ?? 1) * (tree ? 2 : 1);
    }
  return { count, trees, generation, cover };
}

export function clearOfWild(w: Wilderness | undefined, point: Point2, radius: number) {
  if (!w) return true;
  const x = cell(point.x),
    z = cell(point.z);
  for (let i = x - 1; i <= x + 1; i++)
    for (let j = z - 1; j <= z + 1; j++) {
      const c = w[i + ',' + j];
      if (!c) continue;
      for (const layer of layers) {
        const p = c[layer];
        if (p && Math.hypot(point.x - p.x, point.z - p.z) < radius + crown(p, p.genes).radius)
          return false;
      }
    }
  return true;
}

function obstacles(b: Biosphere, sites: readonly ProductionSite[], origin: Point2) {
  const solid: (Point2 & { radius: number })[] = [];
  for (const site of sites) {
    if (['terrain_pad_01', 'mycelium_bed_01', 'hauler_01'].includes(site.blueprintId)) continue;
    const at = worldPosition(site, origin);
    const radius = BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2;
    solid.push({ ...at, radius: radius + 0.5 });
    for (const p of b.stands?.[site.id]?.plants ?? [])
      solid.push(crown({ x: at.x + p.x, z: at.z + p.z }, p.genes));
  }
  return solid;
}

export function advanceWild(
  b: Biosphere,
  sites: readonly ProductionSite[],
  origin: Point2,
  air: Atmosphere | undefined,
  flights: SeedFlight[]
) {
  if (!b.wild && !flights.length) return;
  const cells = Object.values(b.wild ?? {});
  const level = progress(b).level;
  let total = cells.filter((c) => c.mat || c.plant).length;
  let mats = cells.filter((c) => c.mat).length;
  let plants = cells.filter((c) => c.plant).length;
  const fixed = obstacles(b, sites, origin);
  const blocked = (p: Point2, r: number) =>
    fixed.some(
      (f) => Math.abs(f.x - p.x) < f.radius + r && Math.hypot(f.x - p.x, f.z - p.z) < f.radius + r
    );
  function establish(at: Point2, g: FlowerGenes, source?: SeedFlight) {
    const layer = g.pioneer ? 'mat' : 'plant';
    const c = b.wild?.[patchKey(at)];
    const occupied = c?.mat || c?.plant;
    if (c?.[layer] || (!occupied && total >= wildLimit) || level < outdoorLevel(g)) return false;
    const r = crown(at, g).radius;
    if (blocked(at, r) || !clearOfWild(b.wild, at, r)) return false;
    if (habitatFit(g, surfaceClimate(at, soilAt(b, at).quality, air)).length) return false;
    if (!occupied) total++;
    if (g.pioneer) mats++;
    else plants++;
    if (source && source.genes.key !== g.key) {
      discover(b, source.genes);
      discover(b, g, 'offspring', [source.genes.key]);
    } else discover(b, g, source ? 'saved' : 'wild');
    ground(b, at)[layer] = {
      x: at.x,
      z: at.z,
      genes: g,
      growth: 0,
      age: 0,
      drift: source ? Math.min(driftLimit, source.drift + 1) : 0,
    };
    return true;
  }
  for (const c of cells) {
    for (const layer of layers) {
      const p = c[layer];
      if (!p) continue;
      // New construction displaces vegetation. Removing a machine never
      // uproots free-living descendants elsewhere.
      if (blocked(p, crown(p, p.genes).radius)) {
        delete c[layer];
        continue;
      }
      const environment = surfaceClimate(p, soilAt(b, p).quality, air);
      // Pioneers retain frost. Larger plants require fertile soil as well
      // as a suitable local atmosphere. Senescent plants stop taking water.
      // Vary lifespan by root location, without saving a random clock.
      // Siblings that sprouted together leave gaps at different times.
      const offset = Math.abs(Math.floor(p.x * 31 + p.z * 67)) % 360;
      const lifetime = (kindOf(p.genes) === 'tree' ? 1440 : 720) + offset;
      const status = advanceVitality(p, environment, p.age < lifetime);
      if (status === 'gone') {
        decompose(b, p, p);
        delete c[layer];
        continue;
      }
      if (status !== 'healthy') continue;
      if (p.growth < 1) {
        growPlant(p, p.genes.pioneer ? 1.5 : 1);
        continue;
      }
      p.age++;
      if (layer === 'mat' && c.quality < matSoilCap)
        c.quality = Math.min(matSoilCap, c.quality + 0.004);
      if (p.age % 48 === 1) flights.push(p);
      if (layer !== 'mat' || c.plant || p.age % 32 !== 0 || b.research < 70 || c.quality < 0.35)
        continue;
      // Windborne wild founders use the same deterministic seed pool as
      // protected groves. A fertile mat nurses them without changing species.
      const rand = alea('succession', c.x, c.z);
      const k = Math.floor(rand() * 12);
      const kind = k < 7 ? 'tree' : k < 9 ? 'vine' : k === 9 ? 'mushroom' : 'flower';
      const genes = wildPlant('surface', k, kind);
      if (level < outdoorLevel(genes)) continue;
      for (let i = 0; i < 8; i++) {
        const a = rand() * Math.PI * 2;
        const at = { x: c.x + 1.45 * Math.cos(a), z: c.z + 1.45 * Math.sin(a) };
        if (establish(at, genes)) break;
      }
    }
  }
  // Newborns never receive the tick that created them. A finite number
  // of local variants per lineage keeps the encyclopedia and saves bounded.
  for (const p of flights) {
    if ((p.genes.pioneer ? mats : plants) >= wildLimit) continue;
    const rand = alea('wind', p.x, p.z, p.genes.key, total, p.age ?? 0);
    const child = p.drift < driftLimit ? varyPlant(p.genes, 'wind') : p.genes;
    const start = rand() * Math.PI * 2;
    for (let i = 0; i < 14; i++) {
      const theta = start + 2.39996323 * i;
      const distance = 3 + rand() * (p.drift === 0 ? 6 : 3.5);
      const target = { x: p.x + Math.cos(theta) * distance, z: p.z + Math.sin(theta) * distance };
      const center = keyAt(target);
      const at = { x: center.x + 2.7 * (rand() - 0.5), z: center.z + 2.7 * (rand() - 0.5) };
      if (establish(at, child, p)) break;
    }
  }
}
