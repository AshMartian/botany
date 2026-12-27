import { BuildRegistry } from '../building/BuildRegistry';
import { MATURE_LITRES, SEEDER } from '../machines/Irrigation';
import type { ProductionSite } from '../machines/Production';
import { worldPosition, type Point2 } from '../machines/Spatial';
import { advanceWild, decompose, clearOfWild, type Irrigator, type SeedFlight } from './Wilderness';
import type { Atmosphere } from '../scene/AirSample';
import { soilAt, type Biosphere } from './Biosphere';
import { discover, progress } from './Botany';
import { validPlot, varyPlant, type FlowerGenes, type FlowerPlot } from './FlowerGenes';
import { growPlant } from './GrovePlants';
import {
  surfaceClimate,
  retention,
  advanceVitality,
  habitatFit,
  outdoorLevel,
  type WaterTable,
  type Climate,
} from './PlantClimate';
import { crown } from './PlantSpace';

export interface OutdoorPlant extends FlowerPlot, Point2 {
  id: number;
  age: number;
}
export interface OutdoorStand {
  plants: OutdoorPlant[];
  serial: number;
  water: number;
  elapsed?: number;
  // Remaining surface wetness after the pump stops, independent of tank stock.
  dampness?: number;
  status: string;
  spray: number;
}
export const standLimit = 12;
export const tankLimit = 12;
export const waterSeconds = 90;
export const fieldSoilCap = 0.68;
export function fieldCover(stand?: OutdoorStand) {
  if (!stand) return 0;
  // Underground pioneers condition soil. Only the next stage greens it.
  return (
    stand.plants.reduce(
      (sum, p) => (p.genes.pioneer === 'mycelium' ? sum : sum + p.growth * (p.health ?? 1)),
      0
    ) / standLimit
  );
}
const spreadSeconds = 45;
const count = (n: number, limit = Number.MAX_SAFE_INTEGER) =>
  Number.isSafeInteger(n) && n >= 0 && n <= limit;

export function validStands(stands: Record<string, OutdoorStand>) {
  if (!stands || typeof stands !== 'object' || Array.isArray(stands)) return false;
  return Object.values(stands).every((s) => {
    if (
      !s ||
      !count(s.serial) ||
      !count(s.water, tankLimit) ||
      !count(s.spray, 4) ||
      (s.dampness !== undefined &&
        !(Number.isFinite(s.dampness) && s.dampness >= 0 && s.dampness <= 1)) ||
      (s.elapsed !== undefined && !count(s.elapsed, waterSeconds - 1)) ||
      typeof s.status !== 'string' ||
      s.status.length > 120 ||
      !Array.isArray(s.plants) ||
      s.plants.length > standLimit
    )
      return false;
    const ids = new Set<number>();
    for (const p of s.plants) {
      if (
        !validPlot(p) ||
        !count(p.id, s.serial) ||
        p.id === 0 ||
        ids.has(p.id) ||
        !count(p.age, spreadSeconds) ||
        !Number.isFinite(p.x) ||
        !Number.isFinite(p.z) ||
        Math.hypot(p.x, p.z) > 6.5
      )
        return false;
      ids.add(p.id);
    }
    return true;
  });
}

// One irrigated field shares its soil sensor at the machine's fixed world position.
// The daily low at the surface is seven degrees below the local air reading.
export function fieldClimate(
  b: Biosphere,
  site: ProductionSite,
  origin: Point2,
  air?: Atmosphere,
  table?: WaterTable
) {
  const center = worldPosition(site, origin);
  const { quality, rooted } = soilAt(b, center);
  const spray = b.stands?.[site.id]?.dampness ?? 0;
  return surfaceClimate(center, quality, air, table, spray, rooted);
}

export function fieldIssue(b: Biosphere, genes: FlowerGenes, climate: Climate) {
  if (b.research < 18) return 'Complete Surface mycelium first.';
  const level = outdoorLevel(genes);
  if (progress(b).level < level) return 'Reach Bio level ' + level + ' for this growth habit.';
  // Sowing includes a paid spray. Inspect the resulting moisture, even
  // for the first packet on dry ground. Subsequent growth uses the live reading.
  return habitatFit(genes, {
    ...climate,
    rooted: !!climate.rooted,
    moisture: Math.max(climate.moisture ?? 0, retention(climate.soil)),
  }).join(' · ');
}

export function newStand(): OutdoorStand {
  return { plants: [], serial: 0, water: 0, status: 'Ready to sow', spray: 0 };
}

// Choose a deterministic free position for the adult crown. Reuse offsets
// across origin shifts and avoid crowds even when two sprayers overlap.
export function sowOutside(
  b: Biosphere,
  site: ProductionSite,
  sites: readonly ProductionSite[],
  origin: Point2,
  stand: OutdoorStand,
  genes: FlowerGenes
) {
  if (stand.plants.length >= standLimit) return false;
  const at = worldPosition(site, origin);
  const clearance = crown(at, genes).radius;
  const occupied = stand.plants.map((p) => crown(p, p.genes));
  for (const other of sites) {
    if (other.id === site.id) continue;
    const loc = worldPosition(other, origin);
    const x = loc.x - at.x,
      z = loc.z - at.z;
    if (['terrain_pad_01', 'mycelium_bed_01', 'hauler_01'].includes(other.blueprintId)) continue;
    const radius = BuildRegistry.getById(other.blueprintId)?.footprintRadius ?? 2;
    if (Math.hypot(x, z) > Math.max(16, 8 + radius)) continue;
    occupied.push({ ...crown({ x, z }, genes), radius });
    for (const p of b.stands?.[other.id]?.plants ?? [])
      occupied.push(crown({ x: x + p.x, z: z + p.z }, p.genes));
  }
  for (let i = 0; i < 60; i++) {
    const index = stand.serial + i,
      angle = index * 2.39996323;
    const r = 2.6 + 0.86 * (index % 5);
    const x = r * Math.cos(angle),
      z = r * Math.sin(angle);
    if (occupied.some((p) => Math.hypot(x - p.x, z - p.z) < clearance + p.radius)) continue;
    if (!clearOfWild(b.wild, { x: at.x + x, z: at.z + z }, clearance)) continue;
    stand.plants.push({ id: ++stand.serial, genes, x, z, growth: 0, age: 0 });
    stand.spray = 4;
    stand.status = genes.pioneer === 'mycelium' ? 'Spraying spores' : 'Spraying seeds';
    return true;
  }
  return false;
}

export function advanceStands(
  b: Biosphere,
  sites: readonly ProductionSite[],
  powered: (s: ProductionSite) => number,
  origin: Point2,
  air?: Atmosphere,
  table?: WaterTable
) {
  const stands = b.stands;
  const flights: SeedFlight[] = [];
  const irrigators: Irrigator[] = [];
  if (!stands) return advanceWild(b, sites, origin, air, flights, table);
  for (const [id, s] of Object.entries(stands)) {
    const site = sites.find((t) => t.id === id && t.blueprintId === SEEDER);
    if (!site) {
      delete stands[id];
      continue;
    }
    const active = powered(site) >= 1,
      wet = active && s.water > 0;
    s.spray = wet && s.plants.length ? Math.max(0, s.spray - 1) : 0;
    const center = worldPosition(site, origin);
    const primed = Math.min(1, (site.irrigatedLitres ?? 0) / MATURE_LITRES);
    // A two-litre bed extends the reach and slows drying. Historical litres
    // cannot run the sprinkler once the current water reserve is spent.
    s.dampness = wet ? 1 : Math.max(0, (s.dampness ?? 0) - 1 / (45 + 30 * primed));
    const climate = fieldClimate(b, site, origin, air, table);
    if (s.dampness) irrigators.push({ ...center, strength: s.dampness, radius: 24 + 8 * primed });
    const roomForFungi =
      s.plants.filter((q) => q.genes.pioneer === 'mycelium').length < standLimit / 2;
    let fungi = 0,
      stressed = 0;
    let parent: OutdoorPlant | undefined;
    s.plants = s.plants.filter((p) => {
      const status = advanceVitality(p, climate, climate.moisture > 0);
      if (status === 'gone') {
        decompose(b, { x: center.x + p.x, z: center.z + p.z }, p);
        return false;
      }
      if (status !== 'healthy') {
        stressed++;
        return true;
      }
      if (p.growth < 1) growPlant(p, p.genes.pioneer ? 1.5 : 1);
      else {
        if (p.genes.pioneer === 'mycelium') fungi++;
        p.age = Math.min(spreadSeconds, p.age + 1);
        if (p.age === 24 && (p.health ?? 1) > 0.8)
          flights.push({ x: center.x + p.x, z: center.z + p.z, genes: p.genes });
        // Leave room for moss and player-selected crops in the managed bed.
        if (
          p.age === spreadSeconds &&
          !parent &&
          (p.health ?? 1) > 0.8 &&
          (p.genes.pioneer !== 'mycelium' || roomForFungi)
        )
          parent = p;
        if (p.age === spreadSeconds) p.age = 0;
      }
      return true;
    });
    if (fungi) {
      const { x, z } = center;
      const patch = (b.patches['field:' + id] ??= { x, z, radius: 8, quality: 0, carry: 0 });
      const gain = (0.0008 + 0.0002 * Math.min(3, fungi)) * (0.5 + 0.5 * climate.moisture);
      patch.quality = Math.min(fieldSoilCap, patch.quality + gain);
    }
    if (parent && s.plants.length < standLimit) {
      const child = varyPlant(parent.genes, id + ':' + (s.serial + 1));
      if (!habitatFit(child, climate).length && sowOutside(b, site, sites, origin, s, child)) {
        discover(b, parent.genes);
        discover(b, child, 'offspring', [parent.genes.key]);
      }
    }
    if (wet) {
      s.elapsed = ((s.elapsed ?? 0) + 1) % waterSeconds;
      if (s.elapsed === 0) {
        s.water--;
        if (s.water) s.spray = 4;
      }
    }
    s.status = !s.plants.length
      ? 'Ready to sow'
      : !active
        ? 'Needs power'
        : !s.water && stressed
          ? 'Dry · add water'
          : stressed
            ? stressed + ' under stress'
            : s.spray
              ? 'Spraying'
              : s.plants.length === standLimit
                ? 'Field full'
                : 'Growing';
  }
  advanceWild(b, sites, origin, air, flights, table, irrigators);
}
