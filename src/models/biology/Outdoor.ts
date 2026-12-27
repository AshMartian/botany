import { BuildRegistry } from '../building/BuildRegistry';
import { SEEDER } from '../machines/Irrigation';
import type { ProductionSite } from '../machines/Production';
import { worldPosition, type Point2 } from '../machines/Spatial';
import { advanceWild, decompose, clearOfWild, type SeedFlight } from './Wilderness';
import type { Atmosphere } from '../scene/AirSample';
import { soilAt, type Biosphere } from './Biosphere';
import { discover, progress } from './Botany';
import { validPlot, varyPlant, type FlowerGenes, type FlowerPlot } from './FlowerGenes';
import { growPlant } from './GrovePlants';
import {
  surfaceClimate,
  advanceVitality,
  habitatFit,
  outdoorLevel,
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
  status: string;
  spray: number;
}
export const standLimit = 12;
export const tankLimit = 12;
export const waterSeconds = 90;
export const fieldSoilCap = 0.68;
export function fieldCover(stand?: OutdoorStand) {
  if (!stand?.water) return 0;
  return stand.plants.reduce((sum, p) => sum + p.growth * (p.health ?? 1), 0) / standLimit;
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
  air?: Atmosphere
): Climate {
  const center = worldPosition(site, origin);
  return surfaceClimate(center, soilAt(b, center).quality, air);
}

export function fieldIssue(b: Biosphere, genes: FlowerGenes, climate: Climate) {
  if (b.research < 18) return 'Complete Surface mycelium first.';
  const level = outdoorLevel(genes);
  if (progress(b).level < level) return 'Reach Bio level ' + level + ' for this growth habit.';
  return habitatFit(genes, climate).join(' · ');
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
    stand.status = 'Spraying seeds';
    return true;
  }
  return false;
}

export function advanceStands(
  b: Biosphere,
  sites: readonly ProductionSite[],
  powered: (s: ProductionSite) => number,
  origin: Point2,
  air?: Atmosphere
) {
  const stands = b.stands;
  const flights: SeedFlight[] = [];
  if (!stands) return advanceWild(b, sites, origin, air, flights);
  for (const [id, s] of Object.entries(stands)) {
    const site = sites.find((t) => t.id === id && t.blueprintId === SEEDER);
    if (!site) {
      delete stands[id];
      continue;
    }
    const active = powered(site) >= 1,
      wet = active && s.water > 0;
    s.spray = wet && s.plants.length ? Math.max(0, s.spray - 1) : 0;
    const climate = fieldClimate(b, site, origin, air);
    const center = worldPosition(site, origin);
    let pioneers = 0,
      stressed = 0;
    let parent: OutdoorPlant | undefined;
    s.plants = s.plants.filter((p) => {
      const status = advanceVitality(p, climate, wet);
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
        if (p.genes.pioneer) pioneers++;
        p.age = Math.min(spreadSeconds, p.age + 1);
        if (p.age === 24)
          flights.push({ x: center.x + p.x, z: center.z + p.z, genes: p.genes, drift: 0 });
        if (p.age === spreadSeconds && !parent) parent = p;
      }
      return true;
    });
    if (pioneers) {
      const { x, z } = worldPosition(site, origin);
      const patch = (b.patches['field:' + id] ??= { x, z, radius: 8, quality: 0, carry: 0 });
      patch.quality = Math.min(fieldSoilCap, patch.quality + 0.003 * Math.min(3, pioneers));
    }
    if (parent) parent.age = 0;
    if (parent && s.plants.length < standLimit) {
      const child = varyPlant(parent.genes, id + ':' + (s.serial + 1));
      if (sowOutside(b, site, sites, origin, s, child)) {
        discover(b, parent.genes);
        discover(b, child, 'offspring', [parent.genes.key]);
      }
    }
    if (wet && s.plants.length) {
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
        : !s.water
          ? 'Out of water'
          : stressed
            ? stressed + ' under stress'
            : s.spray
              ? 'Spraying'
              : s.plants.length === standLimit
                ? 'Field full'
                : 'Growing';
  }
  advanceWild(b, sites, origin, air, flights);
}
