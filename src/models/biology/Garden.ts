import type { Biosphere, Habitat } from './Biosphere';

// Local coordinates, looking into the dome from its +Z door. The plots sit
// outside the swept volume of the airlock and the paths to both side buds.
export const gardenBeds = [
  { label: 'Left', x: 3.1, z: 2.6 },
  { label: 'Far', x: 0, z: -3.7 },
  { label: 'Right', x: -3.1, z: 2.6 },
] as const;
export const crops = {
  cap: { name: 'Honey caps', seconds: 48, food: 1 },
  berry: { name: 'Sunberries', seconds: 105, food: 3 },
  melon: { name: 'Striped melons', seconds: 180, food: 6 },
} as const;
export type Crop = keyof typeof crops;
export const sowCost = 8;
export const tendCost = 4;
export const gardenThreshold = 0.72;

interface Plant {
  crop: Crop;
  growth: number;
  tended?: boolean;
}
export interface Garden {
  plots: (Plant | null)[];
  // Lifetime produce. The colony keeps its own receipt so a full pantry
  // can accept the rest later, including after a reload.
  produce: number;
  manual?: boolean;
}

export type GardenAction =
  | { kind: 'sow'; index: number; crop: Crop }
  | { kind: 'tend' | 'pick'; index: number }
  | { kind: 'crew'; enabled: boolean };

function isCrop(key: Crop) {
  return typeof key === 'string' && Object.prototype.hasOwnProperty.call(crops, key);
}

export function validGarden(g: Garden) {
  return (
    !!g &&
    Number.isSafeInteger(g.produce) &&
    g.produce >= 0 &&
    (g.manual === undefined || typeof g.manual === 'boolean') &&
    Array.isArray(g.plots) &&
    g.plots.length === gardenBeds.length &&
    g.plots.every(
      (p) =>
        p === null ||
        (!!p &&
          isCrop(p.crop) &&
          Number.isFinite(p.growth) &&
          p.growth >= 0 &&
          p.growth <= 1 &&
          (p.tended === undefined || typeof p.tended === 'boolean'))
    )
  );
}

function pick(g: Garden, index: number) {
  const plant = g.plots[index];
  if (!plant || plant.growth < 1) throw Error('Wait for a ripe crop.');
  const food = crops[plant.crop].food;
  g.produce += food;
  g.plots[index] = null;
  return food;
}

export function manageGarden(bio: Biosphere, id: string, action: GardenAction) {
  const h = bio.beds[id];
  if (!h || h.growth < gardenThreshold || bio.research < 70)
    throw Error('Research forest succession and grow the dome to 72% first.');
  if (h.health === 0) throw Error('This dome has died.');
  const g: Garden = (h.garden ??= { plots: gardenBeds.map(() => null), produce: 0 });
  if (action.kind === 'crew') {
    g.manual = !action.enabled;
    return g.manual ? 'Crops reserved for hand picking.' : 'Colonists can harvest and replant.';
  }
  const i = action.index;
  if (!Number.isInteger(i) || !gardenBeds[i]) throw Error('Select a planting bed.');
  const plant = g.plots[i];
  if (action.kind === 'sow') {
    if (plant || !isCrop(action.crop)) throw Error('Choose a crop and an empty bed.');
    if (h.nutrients < sowCost) throw Error('Feed the dome before planting.');
    h.nutrients -= sowCost;
    g.plots[i] = { crop: action.crop, growth: 0 };
    return crops[action.crop].name + ' planted.';
  }
  if (action.kind === 'pick') return 'Picked ' + pick(g, i) + ' food for the colony.';
  if (action.kind !== 'tend' || !plant || plant.tended || plant.growth >= 1)
    throw Error('Choose a growing, untended crop.');
  if (h.nutrients < tendCost) throw Error('Feed the dome before tending.');
  h.nutrients -= tendCost;
  plant.growth = Math.min(1, plant.growth + 0.25);
  plant.tended = true;
  return 'Tended ' + gardenBeds[i].label.toLowerCase() + ' bed.';
}

export function advanceGarden(h: Habitat, gardener: boolean) {
  const g = h.garden;
  if (!g || h.health === 0 || h.growth < gardenThreshold) return 0;
  const work = (gardener ? 1.5 : 1) * (1 + 0.06 * h.pollinators) * (h.health ?? 1);
  let picked = 0;
  for (const [index, plant] of g.plots.entries()) {
    if (!plant) continue;
    if (h.nutrients > 0 && plant.growth < 1) {
      plant.growth += work / crops[plant.crop].seconds;
      if (plant.growth >= 1 - 1e-10) plant.growth = 1;
    }
    // A visiting gardener can pick one bed per tick. Replant the player's
    // cultivar only when there are nutrients left to sustain the dome.
    if (gardener && !g.manual && !picked && plant.growth === 1) {
      picked = pick(g, index);
      if (h.nutrients > sowCost) {
        h.nutrients -= sowCost;
        g.plots[index] = { crop: plant.crop, growth: 0 };
      }
    }
  }
  return picked;
}
