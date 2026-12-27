import { createNoise2D } from 'simplex-noise';
import alea from 'alea';
import { BuildRegistry } from '../building/BuildRegistry';
import type { ProductionSite } from '../machines/Production';
import { worldPosition, type Point2 } from '../machines/Spatial';
import type { Atmosphere } from '../scene/AirSample';
import { soilAt, type Biosphere, type SoilPatch } from './Biosphere';
import { book, discover, progress } from './Botany';
import {
  kindOf,
  validPlot,
  varyPlant,
  resistance,
  wildPlant,
  type FlowerGenes,
  type FlowerPlot,
} from './FlowerGenes';
import {
  chunkAt,
  chunkOrigin,
  standCenter,
  standAt,
  standIndex,
  onMap,
  standSize,
  layers,
  period,
  capacity,
  maturity,
  lifespan,
  population,
  standSeed,
  newForest,
  packChunk,
  readChunk,
  type Stand,
  type Layer,
  type Cohort,
} from './ForestGrid';
import { habitatFit, limits, outdoorLevel, surfaceClimate, type WaterTable } from './PlantClimate';
import { crown } from './PlantSpace';

// Sparse four-metre exceptions keep precise excavation remainders and
// managed compost. Previous saves can also contain individual wild plants.
export const cellSize = 4;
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
export interface Irrigator extends Point2 {
  strength: number;
  radius: number;
}
// Project only the handful of stand centres reached by active sprinklers.
// Overlap keeps the wetter reading. No per-plant water records are needed.
function irrigation(sources: readonly Irrigator[]) {
  const map = new Map<string, number>();
  for (const source of sources) {
    const { x, z, radius, strength } = source;
    const start = (a: number) => (Math.floor((a - radius) / standSize) + 0.5) * standSize;
    for (let i = start(x); i < x + radius; i += standSize)
      for (let j = start(z); j < z + radius; j += standSize) {
        const amount = strength * (1 - Math.hypot(i - x, j - z) / radius);
        const key = i + ',' + j;
        if (amount > (map.get(key) ?? 0)) map.set(key, amount);
      }
  }
  return (p: Point2) => map.get(p.x + ',' + p.z) ?? 0;
}
export interface SeedFlight extends Point2 {
  genes: FlowerGenes;
  age?: number;
}
const cell = (n: number) => Math.round(n / cellSize);
export const patchKey = (p: Point2) => cell(p.x) + ',' + cell(p.z);
const keyAt = (p: Point2) => ({ x: cell(p.x) * cellSize, z: cell(p.z) * cellSize });
const range = (n: number, hi: number) => Number.isFinite(n) && n >= 0 && n <= hi;

export function validWild(w: Wilderness) {
  if (!w || typeof w !== 'object' || Array.isArray(w)) return false;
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
export function ground(b: Biosphere, point: Point2) {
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

// A fixed shelter field gives broad exposed ridges and smaller pockets of
// favourable ground. It works on unloaded terrain and needs no noise map in
// the save. Even an exposed site has a chance to host a hardy pioneer.
const wind = createNoise2D(alea('martian-shelter'));
function exposed(p: Point2) {
  const shelter =
    0.76 +
    0.65 * wind(p.x / 319, p.z / 319) +
    0.4 * wind(p.x / 106, p.z / 106) +
    0.19 * wind(p.x / 41, p.z / 41);
  const gaps = Math.min(15, 16 - Math.round(16 * shelter));
  if (gaps <= 0) return 0;
  let mask = 0;
  const phase = standSeed(p) >>> 16;
  for (let k = 0; k < gaps; k++) mask |= 1 << ((phase + k * 7) & 15);
  return mask;
}

// Only test a 4 m footprint mask where a structure or managed plot actually
// overlaps a stand. The same mask is respected at every level of detail.
function clearances(b: Biosphere, sites: readonly ProductionSite[], origin: Point2) {
  const masks = new Map<string, number>();
  function reserve(at: Point2, r: number) {
    const x0 = Math.floor((at.x - r) / 4),
      z0 = Math.floor((at.z - r) / 4);
    for (let x = x0; x * 4 <= at.x + r; x++)
      for (let z = z0; z * 4 <= at.z + r; z++) {
        if ((x * 4 + 2 - at.x) ** 2 + (z * 4 + 2 - at.z) ** 2 > r * r) continue;
        const key = Math.floor(x / 4) + ',' + Math.floor(z / 4);
        masks.set(key, (masks.get(key) ?? 0) | (1 << ((x & 3) + 4 * (z & 3))));
      }
  }
  for (const site of sites) {
    if (['terrain_pad_01', 'mycelium_bed_01', 'hauler_01'].includes(site.blueprintId)) continue;
    const center = worldPosition(site, origin);
    reserve(center, (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2) + 2.3);
    for (const p of b.stands?.[site.id]?.plants ?? [])
      reserve({ x: center.x + p.x, z: center.z + p.z }, crown(p, p.genes).radius + 2);
  }
  return (p: Point2) =>
    exposed(p) | (masks.get(Math.floor(p.x / standSize) + ',' + Math.floor(p.z / standSize)) ?? 0);
}

const directions = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1],
];
function native(seed: number) {
  const i = seed % 12;
  return wildPlant('surface', i, i < 7 ? 'tree' : i < 9 ? 'vine' : i === 9 ? 'mushroom' : 'flower');
}

// The camera never participates. A different stripe of terrain gets its
// accumulated 16 seconds on each production tick, including unloaded chunks.
export function advanceWild(
  b: Biosphere,
  sites: readonly ProductionSite[],
  origin: Point2,
  air: Atmosphere | undefined,
  flights: SeedFlight[],
  table?: WaterTable,
  irrigators: readonly Irrigator[] = []
) {
  const legacy = Object.values(b.wild ?? {}).filter((s) => s.mat || s.plant);
  if (!b.forest && !flights.length && !legacy.length) return;
  const forest = (b.forest ??= newForest());
  const now = ++forest.time;
  const due = Object.keys(forest.chunks)
    .filter((key) => {
      const [x, z] = key.split('_').map(Number);
      return (x * 5 + z * 3 + now) % period === 0;
    })
    .sort();
  if (!due.length && !flights.length && !legacy.length) return;
  const level = progress(b).level;
  const catalog = book(b).species;
  const mask = clearances(b, sites, origin);
  const spray = irrigation(irrigators);
  function conditions(s: Stand, point: Point2) {
    const local = soilAt(b, point);
    return surfaceClimate(
      point,
      Math.max(s.soil, local.quality),
      air,
      table,
      spray(point),
      s.rooted || local.rooted
    );
  }
  const pending = new Map<string, Map<number, Stand>>();
  function edit(key: string) {
    let tile = pending.get(key);
    if (!tile) {
      tile = new Map();
      const data = forest.chunks[key];
      if (data) for (const s of readChunk(data)) tile.set(s.index, { ...s });
      pending.set(key, tile);
    }
    return tile;
  }
  function target(point: Point2) {
    const tile = edit(chunkAt(point)),
      index = standIndex(point);
    const s = tile.get(index) ?? { index, soil: 0, blocked: mask(point) };
    return { tile, s };
  }
  // Compact old individual saves once. Preserve every discovered lineage
  // and the exact soil beneath it. Oldest living cohort leads each layer.
  for (const cell of legacy)
    for (const layer of layers) {
      const p = cell[layer];
      if (!p) continue;
      discover(b, p.genes);
      if (onMap(p)) {
        const { tile, s } = target(standCenter(chunkOrigin(chunkAt(p)), standIndex(p)));
        const age = Math.max(1, Math.round(p.growth * maturity(p.genes)) + p.age);
        const life = Math.max(1, 18 + Math.round((p.health ?? 1) * 100) - (p.wither ?? 0));
        const prior = s[layer];
        if (
          !prior ||
          (prior.life <= 18 && life > 18) ||
          (prior.life > 18 === life > 18 && prior.age < age)
        )
          s[layer] = { key: p.genes.key, age, life };
        s.soil = Math.max(s.soil, cell.quality);
        tile.set(s.index, s);
      }
      delete cell[layer];
    }
  // Moss replaces the visible fruiting layer only after the underground
  // network is established. It cannot displace another moss lineage.
  function occupied(s: Readonly<Stand>, g: FlowerGenes) {
    if (!g.pioneer) return !!s.plant;
    if (!s.mat) return false;
    return g.pioneer !== 'moss' || !s.rooted || catalog[s.mat.key].genes.pioneer !== 'mycelium';
  }
  function settle(point: Point2, g: FlowerGenes, parent?: FlowerGenes) {
    if (!onMap(point) || level < outdoorLevel(g)) return false;
    const { tile, s } = target(point);
    const layer = g.pioneer ? 'mat' : 'plant';
    if (occupied(s, g) || s.blocked === 65535) return false;
    const climate = conditions(s, point);
    // A marginal stand can survive, but germination needs a moisture margin.
    if (habitatFit(g, climate).length || climate.moisture < limits(g).moisture + 0.035)
      return false;
    if (parent && parent.key !== g.key) {
      discover(b, parent);
      discover(b, g, 'offspring', [parent.key]);
    } else discover(b, g, parent ? 'saved' : 'wild');
    // When moss takes the surface, the mature fruiting bodies get one
    // last chance to extend the same fungal lineage onto neighbouring soil.
    if (g.pioneer === 'moss') {
      s.rooted = true;
      if (s.mat && s.mat.life >= 98)
        flights.push({ ...point, genes: catalog[s.mat.key].genes, age: s.mat.age });
    }
    s[layer] = { key: g.key, age: 1, life: 118 };
    tile.set(s.index, s);
    return true;
  }
  const variants = new Map<string, FlowerGenes>();
  function offspring(g: FlowerGenes) {
    let child = variants.get(g.key);
    if (child) return child;
    let node = catalog[g.key],
      depth = 0;
    while (node?.source === 'offspring' && depth < driftLimit) {
      node = catalog[node.parents[0]];
      depth++;
    }
    child = depth < driftLimit ? varyPlant(g, 'wind') : g;
    variants.set(g.key, child);
    return child;
  }
  function grow(s: Stand, layer: Layer, c: Cohort, center: Point2) {
    const g = catalog[c.key].genes;
    if (c.life <= 18) {
      if (c.life > period) s[layer] = { ...c, life: c.life - period };
      else {
        const mass = g.pioneer ? 0.09 : kindOf(g) === 'tree' ? 0.24 : 0.14;
        s.soil = Math.min(
          1,
          s.soil + ((mass * population(s, c, g)) / 16) * Math.min(1, c.age / maturity(g))
        );
        delete s[layer];
      }
      return;
    }
    // Older saves have unmarked pioneer mats. Retain their established
    // substrate while applying today's water and tolerance checks.
    if (g.pioneer === 'moss' && !s.rooted && s.soil > 0) s.rooted = true;
    const climate = conditions(s, center);
    if (habitatFit(g, climate).length) {
      const loss = Math.round(period * 1.1 * (1 - 0.36 * resistance(g)));
      s[layer] = { ...c, life: Math.max(18, c.life - loss) };
      return;
    }
    const age = c.age + period;
    const lifetime = lifespan(g);
    s[layer] = {
      ...c,
      life: Math.min(118, c.life + 24),
      age: age >= 2 * lifetime ? age - lifetime : age,
    };
    if (age < maturity(g)) return;
    if (g.pioneer === 'mycelium') s.rooted = true;
    // Hyphae keep working under a moss mat. Round only when the whole
    // chunk is packed, with at least one soil quantum per healthy period.
    if (g.pioneer && s.rooted && s.soil < matSoilCap)
      s.soil = Math.min(matSoilCap, s.soil + period * (0.0003 + 0.0006 * climate.moisture));
    // Account for litter from aging stands without scheduling birthdays.
    if (age >= lifetime && s.soil < 1) s.soil = Math.min(1, s.soil + 0.004);
    if (age % 64 >= period || c.life < 98) return;
    const needs = limits(g);
    const surplus = climate.moisture - needs.moisture;
    if (surplus < 0.035) return;
    const seed = standSeed(center);
    // Only an established moss ecosystem can recruit a native canopy.
    if (g.pioneer === 'moss' && !s.plant && s.soil >= 0.45 && b.research >= 70)
      settle(center, native(seed));
    const poor = climate.soil - needs.soil < 0.12;
    const interval = (surplus < 0.16 || poor ? 11 : 7) * (capacity(s.blocked) < 5 ? 2 : 1);
    const season = Math.floor(age / 64);
    if ((season + seed) % interval === 0) flights.push({ ...center, genes: g, age });
  }
  for (const key of due) {
    const base = chunkOrigin(key);
    const tile = edit(key);
    for (const s of tile.values()) {
      if (!s.mat && !s.plant) continue;
      const center = standCenter(base, s.index);
      s.blocked = mask(center);
      if (!capacity(s.blocked)) {
        delete s.plant;
        delete s.mat;
      } else {
        if (s.plant) grow(s, 'plant', s.plant, center);
        if (s.mat) grow(s, 'mat', s.mat, center);
      }
      if (!s.plant && !s.mat && !s.soil) tile.delete(s.index);
    }
  }
  // Apply dispersal after all source updates. Tile order and travel cannot
  // give newborns extra turns. Only the frontier needs to try a new strain.
  for (const f of flights) {
    const start = standSeed(f) + Math.floor((f.age ?? now) / 64) * 3;
    for (let i = 0; i < (f.age ? 2 : 8); i++) {
      const [x, z] = directions[(start + i * 3) % 8];
      const length = f.age ? standSize : 7;
      const p = { x: f.x + length * x, z: f.z + length * z };
      if (!onMap(p)) continue;
      const point = f.age ? p : standCenter(chunkOrigin(chunkAt(p)), standIndex(p));
      const tile = pending.get(chunkAt(point));
      const existing = tile ? tile.get(standIndex(point)) : standAt(forest, point);
      if (existing && occupied(existing, f.genes)) continue;
      if (settle(point, offspring(f.genes), f.genes)) break;
    }
  }
  for (const [key, tile] of pending) {
    if (tile.size)
      forest.chunks[key] = packChunk([...tile.values()].sort((a, b) => a.index - b.index));
    else delete forest.chunks[key];
  }
}
