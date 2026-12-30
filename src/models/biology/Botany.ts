import { validFlower, type FlowerGenes, type Dials } from './FlowerGenes';
import type { Biosphere, Habitat } from './Biosphere';
import { parts, validArt } from './PlantArt';

export const stages = [
  { xp: 0, label: 'Seed splicing' },
  { xp: 25, label: 'Size' },
  { xp: 55, label: 'Foliage & petals' },
  { xp: 90, label: 'Curl' },
  { xp: 140, label: 'Flower & cap gradients' },
  { xp: 200, label: 'Leaf gradients' },
  { xp: 275, label: 'Stem & root gradients' },
  { xp: 365, label: 'Bioluminescence' },
  { xp: 480, label: 'Glow colour' },
] as const;
export const discoveryXP = 25;
export const labSeconds = 30;
export interface Species {
  genes: FlowerGenes;
  source: 'lab' | 'wild' | 'offspring' | 'saved';
  parents: string[];
  original: string;
}
export interface Botany {
  xp: number;
  seconds: number;
  species: Record<string, Species>;
}
export const progress = (b?: Biosphere) => {
  // Credit earlier soil studies so an old save never has to earn its controls twice.
  const xp = Math.max(b?.botany?.xp ?? 0, stages[b?.flowerStudy ?? 0].xp);
  const level = stages.filter((s) => xp >= s.xp).length;
  const stage = stages[level - 1],
    next = stages[level];
  return {
    xp,
    level,
    next,
    stage,
    controls: Math.max(b?.flowerStudy ?? 0, Math.min(level - 1, 3)),
    fraction: next ? (xp - stage.xp) / (next.xp - stage.xp) : 1,
  };
};
export function book(b: Biosphere) {
  const current = (b.botany ??= { xp: 0, seconds: 0, species: {} });
  current.xp = Math.max(current.xp, stages[b.flowerStudy ?? 0].xp);
  return current;
}
export function labTick(b: Biosphere) {
  const ledger = book(b);
  if (++ledger.seconds >= labSeconds) {
    ledger.seconds = 0;
    ledger.xp++;
  }
}
export function validBook(ledger: Botany) {
  if (
    !ledger ||
    !Number.isSafeInteger(ledger.xp) ||
    ledger.xp < 0 ||
    !Number.isInteger(ledger.seconds) ||
    ledger.seconds < 0 ||
    ledger.seconds >= labSeconds ||
    !ledger.species ||
    typeof ledger.species !== 'object' ||
    Array.isArray(ledger.species)
  )
    return false;
  return Object.entries(ledger.species).every(
    ([key, e]) =>
      e &&
      validFlower(e.genes) &&
      key === e.genes.key &&
      typeof e.original === 'string' &&
      e.original.length > 0 &&
      e.original.length <= 48 &&
      ['wild', 'offspring', 'lab', 'saved'].includes(e.source) &&
      Array.isArray(e.parents) &&
      e.parents.length === (e.source === 'lab' ? 2 : e.source === 'offspring' ? 1 : 0) &&
      e.parents.every(
        (p) =>
          typeof p === 'string' &&
          Object.hasOwn(ledger.species, p) &&
          ledger.species[p]?.genes?.generation < e.genes.generation
      )
  );
}
export function discover(
  b: Biosphere,
  g: FlowerGenes,
  source: Species['source'] = 'saved',
  parents: string[] = []
) {
  const species = book(b).species;
  return (species[g.key] ??= { genes: { ...g }, source, parents, original: g.name });
}
export function discoverGrove(b: Biosphere, h: Habitat) {
  for (const p of h.flowers ?? [])
    discover(b, p.genes, p.genes.generation === 1 ? 'wild' : 'saved');
  for (const p of h.plants ?? []) {
    if (b.botany?.species[p.genes.key]) continue;
    const parent = p.parent && h.plants?.find((q) => q.id === p.parent);
    if (parent && parent.genes.generation < p.genes.generation) {
      discover(b, parent.genes);
      discover(b, p.genes, 'offspring', [parent.genes.key]);
    } else discover(b, p.genes, p.source === 'wild' ? 'wild' : 'saved');
  }
}
export function indexPlants(b: Biosphere, items: readonly { flower?: FlowerGenes }[]) {
  for (const h of Object.values(b.beds)) discoverGrove(b, h);
  for (const c of Object.values(b.wild ?? {})) {
    if (c.mat) discover(b, c.mat.genes);
    if (c.plant) discover(b, c.plant.genes);
  }
  for (const stand of Object.values(b.stands ?? {}))
    for (const plot of stand.plants) discover(b, plot.genes);
  for (const pots of Object.values(b.planters ?? {}))
    for (const plot of Object.values(pots)) discover(b, plot.genes);
  for (const item of items) if (validFlower(item.flower)) discover(b, item.flower);
}
export function requireControls(b: Biosphere, dials: Dials) {
  const { level, controls } = progress(b);
  if (!dials || !validArt(dials.art)) throw Error('Choose valid plant traits.');
  const art = dials.art;
  if (
    (['size', 'petals', 'curl'] as const).slice(controls).some((k) => dials[k] !== undefined) ||
    parts.some((p, i) => art?.[p] !== undefined && level < 5 + i) ||
    (art?.glow !== undefined && level < 8) ||
    (art?.glow?.color !== undefined && level < 9)
  )
    throw Error('Raise your Bio level to unlock that control.');
}
export function named(raw: string, fallback: string) {
  if (typeof raw !== 'string' || raw.length > 48 || /[\p{Cc}\p{Cf}]/u.test(raw))
    throw Error('Use a name of up to 48 visible characters.');
  return raw.trim().replace(/\s+/g, ' ') || fallback;
}
