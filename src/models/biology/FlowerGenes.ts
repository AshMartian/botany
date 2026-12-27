import alea from 'alea';
import { inheritArt, validArt, type PlantArt } from './PlantArt';

// A short, portable description of a game asset. Parents are folded into
// a fixed-size drawing seed so a long lineage never grows the save record.
const forms = ['spire', 'vine', 'fan'] as const;
export const plantKinds = ['flower', 'tree', 'vine', 'mushroom'] as const;
export type PlantKind = (typeof plantKinds)[number];
export type Pioneer = 'moss' | 'mycelium';
export interface FlowerGenes {
  // Surface founder morphology and inherited resistance are independent.
  // A tree with a pioneer donor keeps its trunk.
  pioneer?: Pioneer;
  hardiness?: number;
  key: string;
  name: string;
  generation: number;
  hue: number;
  size: number;
  petals: number;
  curl: number;
  form: (typeof forms)[number];
  seed: number;
  shapeSeed: number;
  // The first entry supplies the growth habit. Older seeds are pure
  // flowers, including flowers with the original curling 'vine' form.
  kinds?: PlantKind[];
  art?: PlantArt;
}
export const kindOf = (g: FlowerGenes): PlantKind => g.kinds?.[0] ?? 'flower';
// Wild and legacy plants express modest natural variation without needing
// a migration. Their first cross freezes the inherited value in the seed.
export const resistance = (g: FlowerGenes) => g.hardiness ?? (4 + (g.shapeSeed % 13)) / 100;
export const originKinds = (g: FlowerGenes): PlantKind[] => g.kinds?.slice() ?? ['flower'];
function validKinds(kinds: unknown) {
  if (kinds === undefined) return true;
  if (!Array.isArray(kinds) || !kinds.length || kinds.length > plantKinds.length) return false;
  for (const kind of kinds) if (!plantKinds.includes(kind)) return false;
  return new Set(kinds).size === kinds.length;
}
export type Dials = Partial<Pick<FlowerGenes, 'size' | 'petals' | 'curl'>> & { art?: PlantArt };
export interface FlowerPlot {
  health?: number;
  fruit?: number;
  wither?: number;
  genes: FlowerGenes;
  growth: number;
}
export const flowerBeds = [
  { x: 3.26, z: 0.38, label: 'Left' },
  { x: 0, z: -5.64, label: 'Far' },
  { x: -3.26, z: 0.38, label: 'Right' },
];
const inRange = (x: number, min: number, max: number) => Number.isFinite(x) && x >= min && x <= max;
export function validFlower(value: unknown): value is FlowerGenes {
  if (!value || typeof value !== 'object') return false;
  const g = value as FlowerGenes;
  return (
    Number.isSafeInteger(g.shapeSeed) &&
    inRange(g.shapeSeed, 0, 0xffffffff) &&
    Number.isSafeInteger(g.seed) &&
    inRange(g.seed, 0, 0xffffffff) &&
    g.key === 'bloom-' + g.seed.toString(36) &&
    typeof g.name === 'string' &&
    g.name.length > 0 &&
    g.name.length <= 48 &&
    Number.isSafeInteger(g.generation) &&
    g.generation >= 1 &&
    g.generation < Number.MAX_SAFE_INTEGER &&
    inRange(g.hue, 0, 360) &&
    inRange(g.size, 0.65, 1.45) &&
    Number.isInteger(g.petals) &&
    inRange(g.petals, 4, 14) &&
    inRange(g.curl, 0, 1) &&
    forms.includes(g.form) &&
    (g.hardiness === undefined || inRange(g.hardiness, 0, 1)) &&
    (g.pioneer === undefined ||
      (g.hardiness !== undefined &&
        ((g.pioneer === 'moss' && kindOf(g) === 'flower') ||
          (g.pioneer === 'mycelium' && kindOf(g) === 'mushroom')))) &&
    validArt(g.art) &&
    validKinds(g.kinds)
  );
}
export const witherSeconds = 18;
export function validPlot(p: FlowerPlot) {
  return (
    !!p &&
    validFlower(p.genes) &&
    inRange(p.growth, 0, 1) &&
    (p.health === undefined || inRange(p.health, 0, 1)) &&
    (p.fruit === undefined || inRange(p.fruit, 0, 1)) &&
    (p.wither === undefined || (Number.isInteger(p.wither) && inRange(p.wither, 0, witherSeconds)))
  );
}
export function validPlots(plots: FlowerPlot[]) {
  return (
    Array.isArray(plots) &&
    plots.length === flowerBeds.length &&
    flowerBeds.every((_, i) => validPlot(plots[i]))
  );
}
const round = (x: number) => Math.round(x * 100) / 100;
function describe(seed: number, traits: Omit<FlowerGenes, 'seed' | 'name' | 'key'>): FlowerGenes {
  const pigment = [
    'Ember',
    'Amber',
    'Citrine',
    'Moss',
    'Jade',
    'Glacier',
    'Azure',
    'Iris',
    'Mauve',
    'Coral',
  ][Math.floor((traits.hue + 18) / 36) % 10];
  const stem =
    traits.pioneer ??
    (traits.kinds
      ? traits.kinds
          .slice(0, 2)
          .map((kind) => ({ tree: 'crown', mushroom: 'cap', flower: 'bloom', vine: 'coil' })[kind])
          .join(' ')
      : { spire: 'spire', vine: 'lace', fan: 'fan' }[traits.form]);
  // Keep the short seed suffix for siblings with the same visible traits.
  const trait =
    traits.size <= 0.83
      ? 'Dwarf'
      : traits.size >= 1.24
        ? 'Giant'
        : traits.curl >= 0.74
          ? 'Spiral'
          : traits.petals >= 10
            ? 'Plumed'
            : traits.curl < 0.26
              ? 'Lance'
              : '';
  const code = seed.toString(36);
  return {
    ...traits,
    seed,
    key: 'bloom-' + code,
    name: [trait, pigment, stem].filter(Boolean).join(' ') + ' · ' + code.slice(-4).toUpperCase(),
  };
}
export function wildFlower(domeId: string, index: number): FlowerGenes {
  if (!Number.isInteger(index) || !flowerBeds[index]) throw Error('Choose a flower plot.');
  const rand = alea('wild/' + domeId + '/' + index);
  const seed = rand.uint32();
  return describe(seed, {
    generation: 1,
    shapeSeed: seed,
    hue: Math.floor((alea(domeId)() * 360 + index * 123 + rand() * 29) % 360),
    size: round(0.76 + rand() * 0.52),
    petals: 5 + Math.floor(rand() * 8),
    curl: round(0.1 + 0.8 * rand()),
    form: forms[index],
  });
}

export function wildPlant(siteId: string, index: number, kind: PlantKind): FlowerGenes {
  if (!Number.isSafeInteger(index) || index < 0 || !plantKinds.includes(kind))
    throw Error('Choose a plant group and a valid position.');
  if (kind === 'flower' && flowerBeds[index]) return wildFlower(siteId, index);
  const rand = alea('wild-plant', siteId, index, kind);
  const seed = rand.uint32();
  return describe(seed, {
    generation: 1,
    shapeSeed: seed,
    hue: Math.floor(rand() * 360),
    size: round(0.77 + 0.5 * rand()),
    petals: 5 + Math.floor(rand() * 8),
    curl: round(0.1 + 0.8 * rand()),
    form: forms[Math.floor(rand() * forms.length)],
    ...(kind === 'flower' ? {} : { kinds: [kind] }),
  });
}

export const plantLabel = (g: FlowerGenes) => g.pioneer ?? kindOf(g);

export function pioneerSeed(kind: Pioneer): FlowerGenes {
  const moss = kind === 'moss';
  const seed = alea('surface-founder-v2', kind).uint32();
  const genes = describe(seed, {
    generation: 1,
    shapeSeed: seed,
    hue: moss ? 94 : 34,
    size: moss ? 0.91 : 0.78,
    petals: moss ? 11 : 7,
    curl: moss ? 0.19 : 0.58,
    form: 'fan',
    pioneer: kind,
    hardiness: moss ? 0.91 : 0.99,
    ...(moss ? {} : { kinds: ['mushroom'] }),
  });
  genes.name = moss ? 'Frostveil moss' : 'Dawnthread mycelium';
  return genes;
}

export function varyPlant(parent: FlowerGenes, salt: string): FlowerGenes {
  if (!validFlower(parent)) throw Error('Select a viable seed.');
  const rand = alea('offspring', parent.key, salt);
  const seed = rand.uint32();
  return describe(seed, {
    generation: Math.min(parent.generation + 1, Number.MAX_SAFE_INTEGER - 1),
    shapeSeed: seed,
    form: parent.form,
    hue: round((parent.hue + 24 * rand() - 12 + 360) % 360),
    size: round(Math.max(0.65, Math.min(1.45, parent.size + 0.1 * rand() - 0.05))),
    petals: Math.max(4, Math.min(14, parent.petals + Math.floor(3 * rand()) - 1)),
    curl: round(Math.max(0, Math.min(1, parent.curl + 0.16 * rand() - 0.08))),
    ...(parent.pioneer ? { pioneer: parent.pioneer } : {}),
    hardiness: round(Math.min(1, Math.max(0, resistance(parent) + 0.04 * rand() - 0.016))),
    ...(parent.art ? { art: parent.art } : {}),
    ...(parent.kinds ? { kinds: originKinds(parent) } : {}),
  });
}

export function crossFlower(a: FlowerGenes, b: FlowerGenes, dials: Dials = {}): FlowerGenes {
  if (!validFlower(a) || !validFlower(b)) throw Error('Select two viable seeds.');
  if (
    !dials ||
    typeof dials !== 'object' ||
    Array.isArray(dials) ||
    Object.keys(dials).some((k) => !['size', 'petals', 'curl', 'art'].includes(k)) ||
    !validArt(dials.art) ||
    (dials.size !== undefined && !inRange(dials.size, 0.65, 1.45)) ||
    (dials.petals !== undefined &&
      (!Number.isInteger(dials.petals) || !inRange(dials.petals, 4, 14))) ||
    (dials.curl !== undefined && !inRange(dials.curl, 0, 1))
  )
    throw Error('Select values within the dial limits.');
  // Keep the inherited form stable while the player adjusts other traits.
  const rand = alea(a.key + '/' + b.key);
  const hueDelta = ((b.hue - a.hue + 540) % 360) - 180;
  const hue = (a.hue + hueDelta * (0.32 + 0.36 * rand()) + 18 * rand() - 9 + 360) % 360;
  const size = dials.size ?? round(a.size * 0.6 + b.size * 0.4);
  const petals = dials.petals ?? Math.round((a.petals + b.petals) / 2);
  const curl = dials.curl ?? round(a.curl * 0.4 + b.curl * 0.6);
  const form = rand() < 0.55 ? a.form : b.form;
  const base = alea(a.key, b.key, size, petals, curl).uint32();
  const art = inheritArt(a.art, b.art, dials.art, base);
  const seed = art ? alea(base, JSON.stringify(art)).uint32() : base;
  // Keep the first parent's silhouette and graft each inherited structure
  // onto it once. Repeated crosses never grow an unbounded family tree.
  const kinds = [...new Set([...originKinds(a), ...originKinds(b)])];
  return describe(seed, {
    generation: Math.min(1 + Math.max(a.generation, b.generation), Number.MAX_SAFE_INTEGER - 1),
    ...(kinds.length === 1 && kinds[0] === 'flower' ? {} : { kinds }),
    // Adjusting the dials must not rotate the whole plant or reroll the stem.
    shapeSeed: rand.uint32(),
    ...(a.pioneer ? { pioneer: a.pioneer } : {}),
    hardiness: inheritedResistance(a, b),
    ...(art ? { art } : {}),
    hue: round(hue),
    size,
    petals,
    curl,
    form,
  });
}

// Backcrossing with a hardy donor brings a larger plant progressively
// closer to the donor. Two distinct pioneer habits complement one another.
function inheritedResistance(a: FlowerGenes, b: FlowerGenes) {
  const x = resistance(a),
    y = resistance(b);
  const boost = a.pioneer && b.pioneer && a.pioneer !== b.pioneer ? 0.05 : 0;
  return round(Math.min(1, 0.7 * Math.max(x, y) + 0.3 * Math.min(x, y) + boost));
}
