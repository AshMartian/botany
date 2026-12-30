import alea from 'alea';
import type { Biosphere, Habitat } from './Biosphere';
import type { ProductionSite, ProductionState } from '../machines/Production';
import type { Point2 } from '../machines/Spatial';
import {
  type FlowerGenes,
  type FlowerPlot,
  type PlantKind,
  kindOf,
  validPlot,
  plantKinds,
  flowerBeds,
  wildFlower,
  varyPlant,
  wildPlant,
} from './FlowerGenes';
import { groundIssue, groundPlan, type GroundPlan } from './GroundPlan';
import { crown, growingRoom, groveObstacles, groveCrowns } from './PlantSpace';
import { homePlanters } from './HomePlanters';
import { advanceVitality, habitatFit, indoorClimate, type Climate } from './PlantClimate';

export interface GroundPlant extends FlowerPlot, Point2 {
  id: number;
  source: 'wild' | 'sown' | 'offspring';
  parent?: number;
  age: number;
  offspring: number;
}
export type Planters = Record<string, Record<string, FlowerPlot>>;
export const floorLimit = 24;
export const driftLimit = 18;
export const seedTime = 55;
const maturity: Record<PlantKind, number> = { tree: 135, vine: 76, mushroom: 48, flower: 75 };
// Snap the final fractional tick so a fully grown plant is always harvestable.
export function growPlant(plot: FlowerPlot, rate = 1) {
  const next = plot.growth + rate / maturity[kindOf(plot.genes)];
  plot.growth = next >= 1 - 1e-10 ? 1 : next;
}
const whole = (x: number) => Number.isSafeInteger(x) && x >= 0;
export function validPlants(h: Habitat) {
  const plots = h.plants;
  if (h.plantSerial !== undefined && !whole(h.plantSerial)) return false;
  if (h.pauseSeeding !== undefined && typeof h.pauseSeeding !== 'boolean') return false;
  const lost = h.lostSources;
  if (
    lost !== undefined &&
    (!Array.isArray(lost) ||
      lost.length > plantKinds.length ||
      new Set(lost).size !== lost.length ||
      !Array.from(lost).every((kind) => plantKinds.includes(kind)))
  )
    return false;
  if (plots === undefined) return true;
  if (!Array.isArray(plots) || plots.length > floorLimit) return false;
  const ids = new Set<number>();
  for (const p of plots) {
    if (
      !validPlot(p) ||
      !whole(p.id) ||
      !p.id ||
      p.id > (h.plantSerial ?? 0) ||
      ids.has(p.id) ||
      !Number.isFinite(p.x) ||
      !Number.isFinite(p.z) ||
      Math.hypot(p.x, p.z) > 10 ||
      !['wild', 'sown', 'offspring'].includes(p.source) ||
      (p.source === 'offspring'
        ? !p.parent || !whole(p.parent) || p.parent >= p.id
        : p.parent !== undefined) ||
      !whole(p.offspring) ||
      p.offspring > 2 ||
      !whole(p.age) ||
      p.age > seedTime
    )
      return false;
    ids.add(p.id);
  }
  return true;
}
const map = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);
export function validPlanters(planters: Planters) {
  return (
    map(planters) &&
    Object.values(planters).every((slots) => map(slots) && Object.values(slots).every(validPlot))
  );
}
export function addPlant(
  h: Habitat,
  genes: FlowerGenes,
  point: Point2,
  source: GroundPlant['source'],
  parent?: number
) {
  const list = (h.plants ??= []);
  if (list.length >= floorLimit) throw Error('Thin the grove before planting another seed.');
  h.plantSerial = (h.plantSerial ?? 0) + 1;
  list.push({
    id: h.plantSerial,
    x: point.x,
    z: point.z,
    genes,
    growth: 0,
    age: 0,
    offspring: 0,
    source,
    ...(parent ? { parent } : {}),
  });
}

function establish(site: ProductionSite, h: Habitat, plan: GroundPlan, climate: Climate) {
  // Sources of the first non-floral seeds. The glasshouse also needs
  // a first flower because it has no dedicated flower beds.
  const kinds: PlantKind[] = ['tree', 'vine', 'mushroom'];
  if (plan.glass) kinds.push('flower');
  const lost: PlantKind[] = [];
  kinds.forEach((kind, i) => {
    if (h.lostSources && !h.lostSources.includes(kind)) return;
    if (h.plants?.some((p) => p.source === 'wild' && kindOf(p.genes) === kind)) return;
    const genes = wildPlant(site.id, i, kind);
    if ((h.plants?.length ?? 0) >= floorLimit || habitatFit(genes, climate).length) {
      lost.push(kind);
      return;
    }
    const rand = alea(site.id, 'founder', kind);
    for (let k = 0; k < 96; k++) {
      const angle = rand() * Math.PI * 2,
        d = (0.26 + 0.64 * rand()) * plan.radius;
      const p = { x: Math.sin(angle) * d, z: Math.cos(angle) * d };
      if (groundIssue(plan, p, h, true)) continue;
      addPlant(h, genes, p, 'wild');
      return;
    }
    lost.push(kind);
  });
  if (lost.length) h.lostSources = lost;
  else delete h.lostSources;
}
function scatter(site: ProductionSite, h: Habitat, plan: GroundPlan, parent: GroundPlant) {
  const salt = [site.id, parent.id, parent.offspring, h.plantSerial].join('/');
  const rand = alea('dispersal', salt);
  // Competing seedlings favour the clearest viable patch within reach.
  // Compare mature crowns without loading a scene or changing the parent.
  const genes = varyPlant(parent.genes, salt);
  const neighbours = [...groveCrowns(h).values()];
  const fixed = groveObstacles(plan);
  const paths = [0, ...plan.passages.map((p) => p.angle)];
  let best: Point2 | undefined,
    pressure = Infinity;
  for (let k = 0; k < 32; k++) {
    const a = rand() * Math.PI * 2,
      r = 1.35 + rand() * 2.85;
    const point = { x: parent.x + Math.sin(a) * r, z: parent.z + Math.cos(a) * r };
    if (groundIssue(plan, point, h, true)) continue;
    const room = growingRoom(crown(point, genes), neighbours, fixed, plan.radius, paths);
    if (room.pressure < pressure) {
      best = point;
      pressure = room.pressure;
      if (pressure < 0.001) break;
    }
  }
  if (!best) return;
  addPlant(h, genes, best, 'offspring', parent.id);
  parent.offspring++;
  h.nutrients -= 2;
}
export function advanceGrove(
  site: ProductionSite,
  sites: readonly ProductionSite[],
  h: Habitat,
  glass: boolean,
  gardener: boolean,
  powered = true,
  decay?: (point: Point2, plot: FlowerPlot) => void
) {
  if (h.health === 0) return;
  const climate = indoorClimate(h, glass, powered);
  const fed = powered && h.nutrients > 0;
  const rate = (h.health ?? 1) * (gardener ? 1.25 : 1) * (1 + 0.08 * h.pollinators);
  if (h.flowers)
    for (const [index, plot] of h.flowers.entries()) {
      const status = advanceVitality(plot, climate, fed);
      // A permanent bed holds a native seed after its planted species is
      // lost. This preserves its slot and the old fixed-length save format.
      if (status === 'gone') {
        decay?.(flowerBeds[index], plot);
        h.flowers[index] = { genes: wildFlower(site.id, index), growth: 0 };
      } else if (status === 'healthy' && fed && plot.growth < 1) growPlant(plot, rate);
    }
  // Roll this out to existing saves without respawning cleared plants.
  let plan: GroundPlan | undefined;
  if (
    fed &&
    h.forest >= 0.25 &&
    (h.plants === undefined || (h.lostSources?.length && h.plants.length < floorLimit))
  ) {
    h.plants ??= [];
    plan = groundPlan(site, h, glass, sites);
    establish(site, h, plan, climate);
  }
  const plants = h.plants;
  if (!plants) return;
  // New growth starts next second. Retain six places for player choices.
  let count = plants.length;
  for (let i = 0; i < count; i++) {
    const p = plants[i];
    const status = advanceVitality(p, climate, fed);
    if (status === 'gone') {
      decay?.(p, p);
      if (p.source === 'wild') {
        const lost = (h.lostSources ??= []);
        const kind = kindOf(p.genes);
        if (!lost.includes(kind)) lost.push(kind);
      }
      plants.splice(i--, 1);
      count--;
      continue;
    }
    if (!fed || status !== 'healthy') continue;
    if (p.growth < 1) {
      growPlant(p, rate);
      continue;
    }
    if (
      p.source === 'wild' ||
      h.pauseSeeding ||
      p.offspring >= 2 ||
      plants.length >= driftLimit ||
      h.nutrients < 14 ||
      (h.health ?? 1) < 0.75
    )
      continue;
    if (++p.age < seedTime) continue;
    p.age = 0;
    plan ??= groundPlan(site, h, glass, sites);
    scatter(site, h, plan, p);
  }
}
export function advancePlanters(
  bio: Biosphere,
  sites: readonly ProductionSite[],
  power: (s: ProductionSite) => number,
  state: ProductionState
) {
  const homes = bio.planters;
  if (!homes && !bio.planterProduce) return;
  const live = new Map(sites.map((s) => [s.id, s]));
  if (bio.planterProduce)
    for (const id of Object.keys(bio.planterProduce))
      if (!live.has(id)) delete bio.planterProduce[id];
  if (!homes) return;
  for (const [id, slots] of Object.entries(homes)) {
    const site = live.get(id);
    if (!site) {
      delete homes[id];
      continue;
    }
    const layout = homePlanters(site);
    if (state.recovery?.['building:' + id]?.phase === 'reserved') continue;
    const enabled = power(site) >= 1;
    const climate = indoorClimate(undefined, false, enabled);
    for (const [key, plot] of Object.entries(slots)) {
      if (!layout.some((slot) => slot.id === key)) delete slots[key];
      else {
        const status = advanceVitality(plot, climate, enabled);
        if (status === 'gone') delete slots[key];
        else if (enabled && status === 'healthy' && plot.growth < 1) growPlant(plot);
      }
    }
    if (!Object.keys(slots).length) delete homes[id];
  }
}
