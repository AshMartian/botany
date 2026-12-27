import alea from 'alea';

// A short, portable description of a game asset. Parents are folded into
// a fixed-size drawing seed so a long lineage never grows the save record.
const forms = ['spire', 'vine', 'fan'] as const;
export interface FlowerGenes {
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
}
export type Dials = Partial<Pick<FlowerGenes, 'size' | 'petals' | 'curl'>>;
export interface FlowerPlot {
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
    forms.includes(g.form)
  );
}
export function validPlots(plots: FlowerPlot[]) {
  return (
    Array.isArray(plots) &&
    plots.length === flowerBeds.length &&
    flowerBeds.every((_, i) => validFlower(plots[i]?.genes) && inRange(plots[i].growth, 0, 1))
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
  const stem = { spire: 'spire', vine: 'lace', fan: 'fan' }[traits.form];
  const code = seed.toString(36);
  return {
    ...traits,
    seed,
    key: 'bloom-' + code,
    name: pigment + ' ' + stem + ' · ' + code.slice(-4).toUpperCase(),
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

export function crossFlower(a: FlowerGenes, b: FlowerGenes, dials: Dials = {}): FlowerGenes {
  if (!validFlower(a) || !validFlower(b)) throw Error('Select two viable seeds.');
  if (
    !dials ||
    typeof dials !== 'object' ||
    Array.isArray(dials) ||
    Object.keys(dials).some((k) => !['size', 'petals', 'curl'].includes(k)) ||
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
  const seed = alea(a.key, b.key, size, petals, curl).uint32();
  return describe(seed, {
    generation: 1 + Math.max(a.generation, b.generation),
    // Adjusting the dials must not rotate the whole plant or reroll the stem.
    shapeSeed: rand.uint32(),
    hue: round(hue),
    size,
    petals,
    curl,
    form,
  });
}
