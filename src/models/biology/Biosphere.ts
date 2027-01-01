import type { WaterTable } from './PlantClimate';
import { advanceStands, validStands, type OutdoorStand } from './Outdoor';
import { rotationYaw } from '../building/FoundationFootprint';
import { type Forest, standAt, validForest } from './ForestGrid';
import { ground, decompose, patchKey, validWild, type Wilderness } from './Wilderness';
import type { Atmosphere } from '../scene/AirSample';
import type { PlantKind } from './FlowerGenes';
import { type Botany, validBook, discoverGrove, labTick } from './Botany';
import { type FlowerPlot, validPlots, wildFlower, flowerBeds } from './FlowerGenes';
import { budStart } from './DomeProfile';
import { rootLinks } from './RootNetwork';
import {
  type GroundPlant,
  type Planters,
  advanceGrove,
  advancePlanters,
  validPlanters,
  validPlants,
} from './GrovePlants';
import { sustainDome } from './DomeHealth';
import { type Garden, validGarden, advanceGarden, gardenStop, type GardenVisit } from './Garden';
import alea from 'alea';
import { schedule, type Population } from '@/services/Residents';
import type { ProductionSite, ProductionState, ProductionUnit } from '../machines/Production';
import { worldPosition, type Point2 } from '../machines/Spatial';

export const LAB = 'biology_lab_01';
export const COMPOSTER = 'soil_reclaimer_01';
export const COMPOST_SECONDS = 8;
export const MAT = 'mycelium_bed_01';
export const DOME = 'living_dome_01';
// Saved district stations keep their original identifier.
export const GLASSHOUSE = 'mycelium_dome_01';
export const bioStations = [LAB, COMPOSTER, MAT, DOME, GLASSHOUSE];
export const studies = [
  {
    name: 'Surface mycelium',
    work: 18,
    unlock: 'Grow mycelium and breed cold-hardy starter seeds.',
  },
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
export const budSeconds = 48;
export const budReserve = 24;
// A lateral daughter has already joined one of its two lobes to its parent.
export const budCapacity = (s?: { parentDomeId?: string }) => (s?.parentDomeId ? 1 : 2);
export interface Habitat {
  lostSources?: PlantKind[];
  budding?: number;
  contained?: boolean;
  garden?: Garden;
  flowers?: FlowerPlot[];
  plants?: GroundPlant[];
  plantSerial?: number;
  pauseSeeding?: boolean;
  rootIntegrity?: number;
  health?: number;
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
  sporeAge?: number;
  radius: number;
  quality: number;
  carry: number;
}
export interface Biosphere {
  research: number;
  spliced?: boolean;
  flowerStudy?: number;
  botany?: Botany;
  planters?: Planters;
  planterProduce?: Record<string, number>;
  stands?: Record<string, OutdoorStand>;
  wild?: Wilderness;
  forest?: Forest;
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
  if (!bed || bed.health === 0 || !bed.pods) throw Error('Wait for a ripe spore pod.');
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
    (b.spliced === undefined || typeof b.spliced === 'boolean') &&
    (b.botany === undefined || validBook(b.botany)) &&
    (b.flowerStudy === undefined || whole(b.flowerStudy, 3)) &&
    (b.stands === undefined || validStands(b.stands)) &&
    (b.forest === undefined || validForest(b.forest, b.botany)) &&
    (b.wild === undefined || validWild(b.wild)) &&
    (b.planterProduce === undefined ||
      (record(b.planterProduce) && Object.values(b.planterProduce).every((n) => whole(n)))) &&
    (b.planters === undefined || validPlanters(b.planters)) &&
    range(b.waste, 24) &&
    record(b.beds) &&
    record(b.patches) &&
    Object.values(b.beds).every(
      (h) =>
        h &&
        validLineage(h.genes) &&
        (h.budding === undefined || whole(h.budding, 2 * budSeconds)) &&
        (h.contained === undefined || typeof h.contained === 'boolean') &&
        (h.garden === undefined || validGarden(h.garden)) &&
        (h.flowers === undefined || validPlots(h.flowers)) &&
        validPlants(h) &&
        (h.rootIntegrity === undefined || range(h.rootIntegrity)) &&
        (h.health === undefined || range(h.health)) &&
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
        (p.sporeAge === undefined || whole(p.sporeAge, sporeMaturity)) &&
        range(p.carry) &&
        p.carry < 1
    )
  );
}

// The field lives in the same fixed Mars coordinates as the saved buildings.
// Overlaps use the richer soil, never two payouts for one scoop.
export function soilAt(bio: Biosphere | undefined, point: Point2) {
  let patch: SoilPatch | undefined = bio?.wild?.[patchKey(point)];
  const stand = standAt(bio?.forest, point);
  let quality = Math.max(patch?.quality ?? 0, stand?.soil ?? 0);
  let rooted = !!stand?.rooted;
  if (bio)
    for (const p of Object.values(bio.patches)) {
      const d = Math.hypot(point.x - p.x, point.z - p.z);
      if (d >= p.radius) continue;
      const local = p.quality * Math.min(1, (1 - d / p.radius) * 1.6);
      // Beds, living domes, fallen spores and inoculated fields build
      // fungal soil. Dig balances and decomposed plants alone do not.
      if (local > 0) rooted = true;
      if (local > quality) {
        quality = local;
        patch = p;
      }
    }
  return { quality, fraction: quality * 0.75, patch, rooted };
}
export function splitGround(bio: Biosphere | undefined, point: Point2, count: number) {
  const sample = soilAt(bio, point);
  const fraction = sample.fraction;
  // Only digging allocates a fine-grained exception. Climate probes and
  // reads of remote terrain must never enlarge a save.
  const patch = sample.patch ?? (fraction && bio && count ? ground(bio, point) : undefined);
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
  if (b.research === 42 && !Object.values(b.beds).some((h) => h.health !== 0 && h.growth >= 0.5))
    return 'Raise a living dome to 50% to study forests.';
  if (b.research === 18 && !Object.values(b.patches).some((p) => p.quality >= 0.35))
    return 'Raise a surface bed to 35% quality to study spores.';
  return '';
}
export function researchers(population: Population) {
  return population.residents.filter(
    (r) =>
      r.home &&
      !r.meal &&
      r.bed >= 0 &&
      Math.min(r.nutrition, r.hydration, r.energy) >= 10 &&
      schedule(r, population.clock).task !== 'rest'
  );
}
export function gardenFood(h?: Habitat) {
  return h && h.health !== 0 ? (h.forest * (1 + h.pollinators * 0.08)) / 40 : 0;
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
// Ripening releases a cloud of loose spores. The intact, harvestable pod
// is still required to plant a building through the usual placement checks.
export const sporeFlight = 7;
export const sporeMaturity = sporeFlight + 30;
export const sporeSites = (id: string) => [0, 1, 2].map((slot) => 'drift:' + id + ':' + slot);

function disperse(
  b: Biosphere,
  id: string,
  point: Point2,
  sites: readonly ProductionSite[],
  origin: Point2
) {
  const keys = sporeSites(id);
  const key = keys.find((k) => !b.patches[k]);
  if (!key) return;
  const random = alea(key);
  const wind = random() * 2 * Math.PI;
  const occupied = sites.map((site) => worldPosition(site, origin));
  // Look for an open patch beyond the parent's foundation. Never stamp
  // terrain or claim a construction site on the player's behalf.
  for (let j = 0; j < 18; j++) {
    const a = wind + j * 2.39996;
    const reach = 28 + random() * 6;
    const x = point.x + Math.sin(a) * reach,
      z = point.z + Math.cos(a) * reach;
    if (occupied.some((p) => Math.hypot(x - p.x, z - p.z) < 26)) continue;
    if (
      Object.values(b.patches).some(
        (p) => p.sporeAge !== undefined && Math.hypot(x - p.x, z - p.z) < 26
      )
    )
      continue;
    b.patches[key] = { x, z, quality: 0, radius: 0, carry: 0, sporeAge: 0 };
    return;
  }
}

function settleSpores(b: Biosphere) {
  for (const patch of Object.values(b.patches)) {
    if (patch.sporeAge === undefined || patch.sporeAge >= sporeMaturity) continue;
    patch.sporeAge++;
    const t = clamp((patch.sporeAge - sporeFlight) / (sporeMaturity - sporeFlight));
    patch.radius = 6 * Math.sqrt(t);
    patch.quality = 0.58 * t;
  }
}

function succession(
  id: string,
  h: Habitat,
  bio: Biosphere,
  glass: boolean,
  quality: number,
  gardener?: GardenVisit
) {
  const step = 0.8 + 0.4 * h.genes.vigor + 0.45 * quality;
  if (!glass) h.growth = clamp(h.growth + step / 85);
  if (!glass) {
    sustainDome(h);
    if (h.health === 0) return;
  }
  const established = h.growth >= 0.72 && bio.research >= 70;
  if (glass ? h.nutrients > 0 : established) {
    // Slow natural succession even without supplies. Feeding and a gardener
    // speed it up, but a failing membrane cannot sustain a dense canopy.
    const seconds = h.nutrients > 0 ? 75 : 900;
    const ceiling = Math.min(1, (h.health ?? 1) * 4);
    h.forest = Math.min(ceiling, h.forest + (step * (gardener ? 1.25 : 1)) / seconds);
    h.nutrients = Math.max(0, h.nutrients - (h.forest < 1 ? 1 : 0.15));
  } else if (!glass && h.growth === 1) {
    h.nutrients = Math.max(0, h.nutrients - 0.15);
  }
  if (!glass && established) {
    advanceGarden(h, !!gardener, gardener);
    // The first understory colonises open beds once. A replacement inherits
    // the same food, care and pollinator bonuses as its wild neighbours.
    if (h.forest >= 0.25 && !h.flowers) {
      h.flowers = flowerBeds.map((_, i) => ({ genes: wildFlower(id, i), growth: 0 }));
    }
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
// Share across living seams, including unrelated domes. Keep each
// transfer local to one edge per tick. Incoming and outgoing limits are
// apportioned before applying deltas so even a cycle cannot duplicate food.
function feedBranches(domes: Map<string, ProductionSite>, beds: Biosphere['beds']) {
  const links = rootLinks([...domes.values()], beds);
  const requests = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const [id, peers] of links) {
    const source = beds[id];
    if (source.growth < 1 || source.nutrients <= 30) continue;
    for (const peer of peers) {
      const target = beds[peer];
      if (target.growth < 0.72 || target.nutrients >= 45) continue;
      // A parent feeds young branches first. Peers and grown children
      // backfill only below the reserve, avoiding a perpetual two-way flow.
      if (
        domes.get(peer)?.parentDomeId !== id &&
        (target.nutrients >= 30 || source.nutrients <= 45)
      )
        continue;
      const list = requests.get(id) ?? [];
      list.push(peer);
      requests.set(id, list);
      incoming.set(peer, (incoming.get(peer) ?? 0) + 1);
    }
  }
  const changes = new Map<Habitat, number>();
  for (const [id, children] of requests) {
    const source = beds[id];
    const share = Math.min(3, (source.nutrients - 30) / children.length);
    for (const peer of children) {
      const child = beds[peer];
      const transfer = Math.min(share, (45 - child.nutrients) / (incoming.get(peer) ?? 1));
      changes.set(source, (changes.get(source) ?? 0) - transfer);
      changes.set(child, (changes.get(child) ?? 0) + transfer);
    }
  }
  for (const [bed, change] of changes) bed.nutrients += change;
}

export const AWAIT_NUTRIENTS = 'Waiting for nutrients';

export function advanceBiology(
  state: ProductionState,
  sites: readonly ProductionSite[],
  powered: (site: ProductionSite) => number,
  origin: Point2,
  population?: Population & WaterTable & { atmosphere?: Atmosphere },
  nutrientInlets?: ReadonlySet<string>
) {
  const stations = sites.filter((s) => bioStations.includes(s.blueprintId));
  if (!stations.length && !state.biology) return;
  const b = (state.biology ??= newBiosphere());
  advanceStands(b, sites, powered, origin, population?.atmosphere, population);
  settleSpores(b);
  advancePlanters(b, sites, powered, state);
  const living = new Set(stations.map((s) => s.id));
  for (const id of Object.keys(b.beds)) if (!living.has(id)) delete b.beds[id];
  // Patches outlast the equipment that conditioned the ground.
  const crew = population ? researchers(population) : [];
  const residents =
    population?.residents.filter((r) => r.home && r.nutrition > 0 && r.hydration > 0).length ?? 0;
  b.waste = Math.min(24, (Math.round(b.waste * 24) + residents) / 24);
  const gardeners = new Map<string, GardenVisit & { name: string }>();
  if (population)
    for (const r of population.residents) {
      if (!r.dome || !r.home || Math.min(r.energy, r.hydration, r.nutrition) < 10) continue;
      const { task, phase } = schedule(r, population.clock);
      if (task === 'tend' && phase >= 18 && phase < 30)
        gardeners.set(r.dome, {
          name: r.name,
          index: gardenStop(phase).index,
          hungry: (population.food ?? Infinity) < population.settlers * 2,
        });
    }
  let assigned = 0;
  const domes = new Map<string, ProductionSite>();
  for (const s of stations.sort((a, b) => a.id.localeCompare(b.id))) {
    const { id, blueprintId: type } = s;
    if (state.recovery?.['building:' + id]?.phase === 'reserved') continue;
    const unit: ProductionUnit = (state.units[id] ??= { stock: {}, batches: 0, progress: 0 });
    const stock = unit.stock;
    const decay = (local: Point2, plot: FlowerPlot) => {
      const base = worldPosition(s, origin),
        yaw = rotationYaw(s.rotation);
      decompose(
        b,
        {
          x: base.x + local.x * Math.cos(yaw) + local.z * Math.sin(yaw),
          z: base.z + local.z * Math.cos(yaw) - local.x * Math.sin(yaw),
        },
        plot
      );
    };
    if (powered(s) < 1) {
      const bed = b.beds[id];
      if (bed && (type === DOME || type === GLASSHOUSE))
        advanceGrove(s, sites, bed, type === GLASSHOUSE, false, false, decay);
      unit.status = 'Paused · enable and restore power';
      continue;
    }
    if (type === LAB) {
      const researcher = crew[assigned++];
      if (researcher) labTick(b);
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
      if (!stock.regolith) unit.status = stock.enriched_soil ? 'Enriched soil ready' : stock.soil ? 'Soil ready' : 'Load regolith';
      else if (!stock.nutrients && !stock.biomass && nutrientInlets?.has(id))
        unit.status = AWAIT_NUTRIENTS;
      else if (!stock.nutrients && !stock.biomass && b.waste < 1)
        unit.status = 'Load nutrients or biomass, or wait for waste';
      else {
        unit.status = 'Reclaiming soil';
        if (++unit.progress >= COMPOST_SECONDS) {
          // Concentrated nutrients double the yield. Use only one source of
          // organic material, leaving the shared habitat reserve for last.
          const enriched = !!stock.nutrients;
          if (enriched) stock.nutrients--;
          else if (stock.biomass) stock.biomass--;
          else b.waste--;
          stock.regolith--;
          const output = enriched ? 'enriched_soil' : 'soil';
          stock[output] = (stock[output] ?? 0) + (enriched ? 2 : 1);
          unit.status = 'Soil ready';
          unit.progress = 0;
        }
      }
      continue;
    }
    if (!b.beds[id]) {
      const seed = newHabitat(id, s.lineage && validLineage(s.lineage) ? s.lineage : undefined);
      if (type === DOME && s.parentDomeId) {
        // The small lateral cap has already formed. Its first nutrients
        // were paid by the parent over the preceding growth period.
        seed.growth = budStart;
        seed.nutrients = budReserve;
      }
      b.beds[id] = seed;
    }
    const h = b.beds[id];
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
    if (glass || (h.health !== 0 && (h.growth === 1 || b.research >= 70))) enrich(h, stock, !glass);
    const quality = soilAt(b, point).quality;
    const mature = h.growth === 1;
    const before = h.pods;
    const gardener = gardeners.get(id);
    succession(id, h, b, glass, quality, gardener);
    if (glass || (h.growth >= 0.72 && b.research >= 70))
      advanceGrove(s, sites, h, glass, !!gardener, true, decay);
    discoverGrove(b, h);
    if (!glass && h.health === 0) {
      unit.status = 'Dome lost · dismantle and replant';
      continue;
    }
    if (!glass) {
      domes.set(id, s);
      // Each bud stores a finite share of the parent's nutrient surplus.
      // Pausing preserves progress. No second payment when terrain loads.
      if (
        mature &&
        !h.contained &&
        (h.health ?? 1) >= 0.75 &&
        h.forest >= 0.5 &&
        h.nutrients >= 12 + budReserve / budSeconds &&
        (h.budding ?? 0) < budCapacity(s) * budSeconds
      ) {
        h.budding = (h.budding ?? 0) + 1;
        h.nutrients -= budReserve / budSeconds;
      }
      if (!mature && h.growth === 1) h.pods = Math.min(3, h.pods + 1);
      if (h.pods > before) disperse(b, id, point, sites, origin);
      const p = (b.patches[id] ??= { x: point.x, z: point.z, quality: 0, radius: 0, carry: 0 });
      p.radius = h.growth * 18;
      p.quality = h.growth * 0.32 + h.forest * 0.38;
    }
    unit.status =
      !glass && !mature
        ? s.parentDomeId && h.growth < 0.53
          ? 'Expanding side bud'
          : h.growth < 0.08
            ? 'Rooting in regolith'
            : h.growth < 0.33
              ? 'Raising mushroom cap'
              : h.growth < 0.53
                ? 'Expanding stem'
                : h.growth < 0.63
                  ? 'Forming airlock'
                  : 'Inflating membrane'
        : !glass && b.research < 70
          ? 'Waiting for forest research'
          : !h.nutrients
            ? 'Add soil for plant growth'
            : h.forest < 1
              ? 'Forest growing'
              : 'Forest flourishing';
    if (!glass && h.growth === 1) {
      if (!h.nutrients) unit.status = 'Feed soil or water · health declining';
      else if (gardener) unit.status = gardener.name + ' · tending the garden';
      else if ((h.health ?? 1) < 1) unit.status = 'Recovering';
    }
  }
  if (domes.size > 1) feedBranches(domes, b.beds);
}
