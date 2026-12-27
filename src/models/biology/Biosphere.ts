import alea from 'alea';
import { schedule, type Population } from '@/services/Residents';
import type { ProductionSite, ProductionState, ProductionUnit } from '../machines/Production';
import { worldPosition, type Point2 } from '../machines/Spatial';

export const LAB = 'biology_lab_01';
export const COMPOSTER = 'soil_reclaimer_01';
export const MAT = 'mycelium_bed_01';
export const DOME = 'living_dome_01';
// Saved district stations keep their original identifier.
export const GLASSHOUSE = 'mycelium_dome_01';
export const bioStations = [LAB, COMPOSTER, MAT, DOME, GLASSHOUSE];
export const studies = [
  { name: 'Surface mycelium', work: 18, unlock: 'Grow a network from a Mycelium Culture.' },
  { name: 'Vault spores', work: 42, unlock: 'Plant a Dome Spore to grow a living shelter.' },
  { name: 'Forest succession', work: 70, unlock: 'Soil sustains vines, flowers and canopy trees.' },
  { name: 'Lantern moths', work: 96, unlock: 'Pollinators accelerate fruiting in mature forests.' },
] as const;

export interface Lineage {
  generation: number;
  hue: number;
  lobes: number;
  vigor: number;
}
export interface Habitat {
  genes: Lineage;
  nutrients: number;
  growth: number;
  forest: number;
  pods: number;
  fruit: number;
  harvested: number;
  cycles: number;
  pollinators: number;
  pollinatorHue: number;
  bloomHue: number;
  petals: number;
}
export interface SoilPatch extends Point2 {
  radius: number;
  quality: number;
  carry: number;
}
export interface Biosphere {
  research: number;
  waste: number;
  beds: Record<string, Habitat>;
  patches: Record<string, SoilPatch>;
}
export function newBiosphere(): Biosphere {
  return { research: 0, waste: 0, beds: {}, patches: {} };
}
const clamp = (n: number) => Math.min(1, Math.max(0, n));
const hue = (n: number) => (n + 360) % 360;
export function lineage(seed: string, parent?: Lineage): Lineage {
  const rand = alea(seed);
  return parent
    ? {
        generation: parent.generation + 1,
        hue: hue(parent.hue + (rand() - 0.5) * 38),
        lobes: Math.max(6, Math.min(13, parent.lobes + Math.floor(rand() * 3) - 1)),
        vigor: clamp(parent.vigor + (rand() - 0.5) * 0.28),
      }
    : { generation: 1, hue: 145 + rand() * 180, lobes: 7 + Math.floor(rand() * 5), vigor: rand() };
}
export function newHabitat(seed: string, genes = lineage(seed)): Habitat {
  return {
    genes: { ...genes },
    growth: 0,
    forest: 0,
    nutrients: 0,
    pods: 0,
    fruit: 0,
    harvested: 0,
    cycles: 0,
    pollinators: 0,
    pollinatorHue: hue(genes.hue + 150),
    bloomHue: hue(genes.hue + 115),
    petals: 7,
  };
}
export function pickSpore(bio: Biosphere, id: string) {
  const bed = bio.beds[id];
  if (!bed || !bed.pods) throw Error('Wait for a ripe spore pod.');
  bed.pods--;
  return lineage(id + ':' + ++bed.harvested, bed.genes);
}
function range(x: number, max = 1) {
  return Number.isFinite(x) && x >= 0 && x <= max;
}
function whole(x: number, max = Number.MAX_SAFE_INTEGER) {
  return Number.isInteger(x) && range(x, max);
}
export function validLineage(g: Lineage) {
  return (
    !!g &&
    whole(g.generation) &&
    g.generation > 0 &&
    whole(g.lobes, 13) &&
    g.lobes >= 6 &&
    range(g.hue, 360) &&
    range(g.vigor)
  );
}
export function validBiosphere(b: Biosphere) {
  const record = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
  return (
    record(b) &&
    whole(b.research, 96) &&
    range(b.waste, 24) &&
    record(b.beds) &&
    record(b.patches) &&
    Object.values(b.beds).every(
      (h) =>
        h &&
        validLineage(h.genes) &&
        range(h.nutrients, 120) &&
        range(h.growth) &&
        range(h.forest) &&
        whole(h.pods, 3) &&
        range(h.fruit, 60) &&
        whole(h.harvested) &&
        whole(h.cycles) &&
        whole(h.pollinators, 6) &&
        range(h.pollinatorHue, 360) &&
        range(h.bloomHue, 360) &&
        whole(h.petals, 12) &&
        h.petals >= 4
    ) &&
    Object.values(b.patches).every(
      (p) =>
        p &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.z) &&
        range(p.quality) &&
        range(p.radius, 36) &&
        range(p.carry) &&
        p.carry < 1
    )
  );
}

// The field lives in the same fixed Mars coordinates as the saved buildings.
// Overlaps use the richer soil, never two payouts for one scoop.
export function soilAt(bio: Biosphere | undefined, point: Point2) {
  let quality = 0;
  let patch: SoilPatch | undefined;
  if (bio)
    for (const p of Object.values(bio.patches)) {
      const d = Math.hypot(point.x - p.x, point.z - p.z);
      if (d >= p.radius) continue;
      const local = p.quality * Math.min(1, (1 - d / p.radius) * 1.6);
      if (local > quality) {
        quality = local;
        patch = p;
      }
    }
  return { quality, fraction: quality * 0.75, patch };
}
export function splitGround(bio: Biosphere | undefined, point: Point2, count: number) {
  const { fraction, patch } = soilAt(bio, point);
  if (!patch || !count) return { regolith: count, soil: 0 };
  const mix = count * fraction + patch.carry;
  const soil = Math.floor(mix);
  patch.carry = mix - soil;
  return { regolith: count - soil, soil };
}
export function studyBlock(b: Biosphere) {
  if (b.research >= 96) return 'Research complete';
  if (b.research === 70 && !Object.values(b.beds).some((h) => h.forest >= 0.5))
    return 'Grow a forest to 50% for pollinator research.';
  if (b.research === 42 && !Object.values(b.beds).some((h) => h.growth >= 0.5))
    return 'Raise a living dome to 50% to study forests.';
  if (b.research === 18 && !Object.values(b.patches).some((p) => p.quality >= 0.35))
    return 'Raise a surface bed to 35% quality to study spores.';
  return '';
}
export function researchers(population: Population) {
  return population.residents.filter(
    (r) =>
      r.home &&
      r.bed >= 0 &&
      Math.min(r.nutrition, r.hydration, r.energy) >= 10 &&
      schedule(r, population.clock).task !== 'rest'
  );
}
export function gardenFood(h?: Habitat) {
  return h ? (h.forest * (1 + h.pollinators * 0.08)) / 40 : 0;
}
function enrich(h: Habitat, stock: ProductionUnit['stock'], water = false) {
  if (h.nutrients > 30) return;
  if (stock.soil) {
    stock.soil--;
    h.nutrients += 90;
  } else if (water && stock.water) {
    stock.water--;
    h.nutrients += 36;
  }
}
function succession(id: string, h: Habitat, bio: Biosphere, glass: boolean, quality: number) {
  const step = 0.8 + 0.4 * h.genes.vigor + 0.45 * quality;
  if (!glass) h.growth = clamp(h.growth + step / 85);
  if ((glass || (h.growth >= 0.72 && bio.research >= 70)) && h.nutrients > 0) {
    h.forest = clamp(h.forest + step / 75);
    h.nutrients = Math.max(0, h.nutrients - (h.forest < 1 ? 1 : 0.15));
  }
  if (h.forest >= 0.65 && bio.research >= 96 && h.nutrients > 0) {
    h.fruit += 1 + h.pollinators * 0.12;
    if (h.fruit >= 45) {
      h.fruit -= 45;
      // Favor moths that contrast with the flowers. Their offspring vary in
      // color and abundance with the food available in this particular grove.
      const rand = alea(id + '/season/' + ++h.cycles);
      const target = hue(h.bloomHue + 155);
      const drift = ((target - h.pollinatorHue + 540) % 360) - 180;
      h.pollinatorHue = hue(h.pollinatorHue + drift * 0.24 + (rand() - 0.5) * 44);
      // Compare parent and variant under local fertility and pollinator color.
      const fitness = (color: number, petals: number) =>
        -Math.cos(((color - h.pollinatorHue) * Math.PI) / 180) -
        Math.abs(petals - 5 - quality * 6) * 0.085;
      const variant = hue(h.bloomHue + (rand() - 0.5) * 70);
      const petals = Math.min(12, Math.max(4, h.petals + Math.floor(rand() * 5) - 2));
      if (fitness(variant, petals) > fitness(h.bloomHue, h.petals) || rand() < 0.14) {
        h.bloomHue = variant;
        h.petals = petals;
      }
      h.pollinators = Math.min(6, h.pollinators + 1);
      h.genes.vigor = clamp(h.genes.vigor + (quality - 0.35) * 0.06 + (rand() - 0.5) * 0.09);
      if (!glass && h.growth === 1) h.pods = Math.min(3, h.pods + 1);
    }
  } else if (!glass && h.growth === 1 && h.pods < 3) {
    // A mature fungus still fruits without a forest or a surviving lab.
    if (++h.fruit >= 60) {
      h.fruit = 0;
      h.pods++;
    }
  }
}
export function advanceBiology(
  state: ProductionState,
  sites: readonly ProductionSite[],
  powered: (site: ProductionSite) => number,
  origin: Point2,
  population?: Population
) {
  const stations = sites.filter((s) => bioStations.includes(s.blueprintId));
  if (!stations.length && !state.biology) return;
  const b = (state.biology ??= newBiosphere());
  const living = new Set(stations.map((s) => s.id));
  for (const id of Object.keys(b.beds)) if (!living.has(id)) delete b.beds[id];
  // Patches outlast the equipment that conditioned the ground.
  const crew = population ? researchers(population) : [];
  const residents =
    population?.residents.filter((r) => r.home && r.nutrition > 0 && r.hydration > 0).length ?? 0;
  b.waste = Math.min(24, (Math.round(b.waste * 24) + residents) / 24);
  let assigned = 0;
  for (const s of stations.sort((a, b) => a.id.localeCompare(b.id))) {
    const { id, blueprintId: type } = s;
    if (state.recovery?.['building:' + id]?.phase === 'reserved') continue;
    const unit: ProductionUnit = (state.units[id] ??= { stock: {}, batches: 0, progress: 0 });
    const stock = unit.stock;
    if (powered(s) < 1) {
      unit.status = 'Paused · enable and restore power';
      continue;
    }
    if (type === LAB) {
      const researcher = crew[assigned++];
      const block = studyBlock(b);
      if (block || !researcher) {
        unit.status = block || 'Waiting for a rested, housed colonist';
        continue;
      }
      unit.status = researcher.name + ' · ' + studies.find((t) => t.work > b.research)?.name;
      b.research++;
      if (b.research === 18 || b.research === 42) {
        const item = b.research === 18 ? 'mycelium_culture' : 'dome_spore';
        if (Object.values(stock).reduce((n, v) => n + v, 0) < 32)
          stock[item] = (stock[item] ?? 0) + 1;
        else {
          b.research--;
          unit.status = 'Free one slot for the research sample';
        }
      }
      continue;
    }
    if (type === COMPOSTER) {
      if (!stock.regolith) unit.status = 'Load regolith';
      else if (b.waste < 1) unit.status = 'Waiting for habitat waste';
      else {
        unit.status = 'Reclaiming soil';
        if (++unit.progress >= 8) {
          b.waste--;
          stock.regolith--;
          stock.soil = (stock.soil ?? 0) + 1;
          unit.progress = 0;
        }
      }
      continue;
    }
    const h = (b.beds[id] ??= newHabitat(
      id,
      s.lineage && validLineage(s.lineage) ? s.lineage : undefined
    ));
    const point = worldPosition(s, origin);
    if (type === MAT) {
      const p = (b.patches[id] ??= { x: point.x, z: point.z, quality: 0.04, radius: 2, carry: 0 });
      if (p.quality < 1 || p.radius < 36) {
        enrich(h, stock, true);
        if (h.nutrients > 0) {
          h.nutrients--;
          p.radius = Math.min(36, p.radius + 0.24);
          p.quality = clamp(p.quality + 0.009);
        }
      }
      unit.status =
        p.radius >= 36 ? 'Network mature' : h.nutrients ? 'Extending hyphae' : 'Feed soil or water';
      continue;
    }
    const glass = type === GLASSHOUSE;
    if (glass || b.research >= 70) enrich(h, stock);
    const quality = soilAt(b, point).quality;
    const mature = h.growth === 1;
    succession(id, h, b, glass, quality);
    if (!glass) {
      if (!mature && h.growth === 1) h.pods = Math.min(3, h.pods + 1);
      const p = (b.patches[id] ??= { x: point.x, z: point.z, quality: 0, radius: 0, carry: 0 });
      p.radius = h.growth * 18;
      p.quality = h.growth * 0.32 + h.forest * 0.38;
    }
    unit.status =
      !glass && !mature
        ? 'Inflating membrane'
        : !glass && b.research < 70
          ? 'Waiting for forest research'
          : !h.nutrients
            ? 'Add soil for plant growth'
            : h.forest < 1
              ? 'Forest growing'
              : 'Forest flourishing';
  }
}
