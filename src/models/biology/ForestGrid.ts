import type { Point2 } from '../machines/Spatial';
import WorldManager from '../terrain/WorldManager';
import type { Biosphere } from './Biosphere';
import type { Botany } from './Botany';
import { kindOf, type FlowerGenes } from './FlowerGenes';

// A surface layer over the same 128 m addressing as terrain. Each occupied
// chunk contains at most 8x8 stands, each with sixteen possible root sites.
export const chunkSize = WorldManager.chunkSize;
export const standSize = 16;
export const stride = chunkSize / standSize;
export const period = 16;
export const layers = ['mat', 'plant'] as const;
export type Layer = (typeof layers)[number];
export interface Forest {
  version: 1;
  time: number;
  chunks: Record<string, string>;
}
export interface Cohort {
  key: string;
  age: number;
  // 19..118 is living health, 18..1 is the final withering countdown.
  life: number;
}
export interface Stand {
  index: number;
  soil: number;
  blocked: number;
  // A fungal network can persist under a successor or dormant ground.
  rooted?: boolean;
  mat?: Cohort;
  plant?: Cohort;
}
export const newForest = (): Forest => ({ version: 1, time: 0, chunks: {} });
export const chunkKey = (x: number, z: number) => x + '_' + z;
export const chunkAt = (p: Point2) =>
  chunkKey(Math.floor(p.x / chunkSize), Math.floor(p.z / chunkSize));
export function chunkOrigin(key: string) {
  const [x, z] = key.split('_').map(Number);
  return { x: x * chunkSize, z: z * chunkSize };
}
export function standIndex(p: Point2) {
  return (Math.floor(p.x / standSize) & 7) + stride * (Math.floor(p.z / standSize) & 7);
}
export function standCenter(base: Point2, index: number) {
  return {
    x: base.x + ((index % stride) + 0.5) * standSize,
    z: base.z + (Math.floor(index / stride) + 0.5) * standSize,
  };
}
export function onMap(p: Point2) {
  return p.x >= 0 && p.x < WorldManager.WORLD_WIDTH && p.z >= 0 && p.z < WorldManager.WORLD_HEIGHT;
}
export function standAt(forest: Forest | undefined, p: Point2) {
  const data = forest?.chunks[chunkAt(p)];
  if (!data) return;
  const index = standIndex(p);
  return readChunk(data).find((s) => s.index === index);
}

// Sparse, sorted records. An 18-byte record fits exactly 24 base64 characters
// in the JSON inventory transaction. The seed is the encyclopedia primary key.
// Zero age means that layer is absent. No layouts, gene copies or mesh data.
const bytes = 18;
export function packChunk(rows: readonly Stand[]) {
  const raw = new Uint8Array(rows.length * bytes);
  const data = new DataView(raw.buffer);
  rows.forEach((s, i) => {
    let offset = i * bytes;
    // Six bits address the stand. Old saves leave the root bit clear.
    data.setUint8(offset, s.index | (s.rooted ? 0x40 : 0));
    data.setUint8(offset + 1, Math.round(s.soil * 250));
    data.setUint16(offset + 2, s.blocked);
    offset += 4;
    for (const layer of layers) {
      const group = s[layer];
      if (group) {
        data.setUint32(offset, parseInt(group.key.slice(6), 36));
        data.setUint16(offset + 4, group.age);
        data.setUint8(offset + 6, group.life);
      }
      offset += 7;
    }
  });
  return btoa(String.fromCharCode(...raw));
}

// Key by immutable content. IndexedDB creates new JS objects on every
// production commit. Never let a mutable draft escape into these caches.
const decoded = new Map<string, readonly Readonly<Stand>[]>();
function remember<T>(cache: Map<string, T>, key: string, entry: T, limit: number) {
  if (cache.size >= limit) cache.delete(cache.keys().next().value as string);
  cache.set(key, entry);
  return entry;
}
export function readChunk(encoded: string): readonly Readonly<Stand>[] {
  const hit = decoded.get(encoded);
  if (hit) return hit;
  if (!encoded.length || encoded.length % 24 || encoded.length > 64 * 24)
    throw Error('Invalid forest size');
  const raw = Uint8Array.from(atob(encoded), (c) => c.charCodeAt(0));
  if (raw.length !== (encoded.length * 3) / 4) throw Error('Invalid forest encoding');
  const view = new DataView(raw.buffer);
  const rows: Stand[] = [];
  let last = -1;
  for (let offset = 0; offset < raw.length; offset += bytes) {
    const index = raw[offset] & ~0x40,
      soil = raw[offset + 1] / 250;
    if (index <= last || index >= 64 || soil > 1) throw Error('Invalid forest stand');
    last = index;
    const s: Stand = { index, soil, blocked: view.getUint16(offset + 2) };
    if (raw[offset] & 0x40) s.rooted = true;
    let i = offset + 4;
    for (const layer of layers) {
      const seed = view.getUint32(i),
        age = view.getUint16(i + 4),
        life = raw[i + 6];
      if (age) {
        if (!life || life > 118) throw Error('Invalid cohort');
        s[layer] = Object.freeze({ key: 'bloom-' + seed.toString(36), age, life });
      } else if (seed || life) throw Error('Invalid empty cohort');
      i += 7;
    }
    rows.push(Object.freeze(s));
  }
  return remember(decoded, encoded, Object.freeze(rows), 192);
}
export function capacity(mask: number) {
  let available = 16;
  while (mask) {
    mask &= mask - 1;
    available--;
  }
  return available;
}
export const health = (c: Cohort) => Math.max(0, c.life - 18) / 100;
export const maturity = (g: FlowerGenes) =>
  g.pioneer ? 50 : { tree: 135, vine: 76, flower: 75, mushroom: 48 }[kindOf(g)];
export const spacing = (g: FlowerGenes) => (g.pioneer ? 10 : 18);
export function population(s: Stand, c: Cohort, g: FlowerGenes) {
  return Math.min(
    capacity(s.blocked),
    1 + Math.floor(Math.max(0, c.age - maturity(g)) / spacing(g))
  );
}
export const lifespan = (g: FlowerGenes) => (kindOf(g) === 'tree' ? 1680 : 900);
export function cover(s: Stand, c: Cohort, g: FlowerGenes) {
  return health(c) * Math.min(1, c.age / maturity(g)) * population(s, c, g);
}
export function localCover(b: Biosphere | undefined, p: Point2) {
  const s = standAt(b?.forest, p);
  if (!s || !b?.botany) return 0;
  let n = 0;
  for (const layer of layers) {
    const c = s[layer];
    if (!c) continue;
    const genes = b.botany.species[c.key].genes;
    if (genes.pioneer !== 'mycelium') n += cover(s, c, genes);
  }
  return n / 32;
}
function zero() {
  return { count: 0, trees: 0, generation: 0, cover: 0, stands: 0 };
}
type Summary = ReturnType<typeof zero>;
interface Metadata {
  totals: Summary;
  refs: Map<string, string>;
}
const summaries = new Map<string, Metadata>();
// A validated summary is reusable even if a plant is renamed. Check the
// referenced traits as well as the payload so different saves stay isolated.
function summary(encoded: string, book: Botany) {
  const cached = summaries.get(encoded);
  if (cached) {
    let valid = true;
    for (const [key, tag] of cached.refs) {
      const g = book.species[key]?.genes;
      if (!g || tag !== traitKey(g)) {
        valid = false;
        break;
      }
    }
    if (valid) return cached.totals;
  }
  const totals = zero(),
    refs = new Map<string, string>();
  for (const s of readChunk(encoded)) {
    if (s.mat || s.plant) totals.stands++;
    for (const layer of layers) {
      const c = s[layer];
      if (!c) continue;
      const g = book.species[c.key]?.genes;
      if (!g || !!g.pioneer !== (layer === 'mat')) throw Error('Invalid forest lineage');
      refs.set(g.key, traitKey(g));
      if (!health(c)) continue;
      const tree = kindOf(g) === 'tree';
      const n = population(s, c, g);
      totals.count += n;
      if (tree) totals.trees += n;
      totals.generation = Math.max(totals.generation, g.generation);
      if (g.pioneer !== 'mycelium') totals.cover += cover(s, c, g) * (tree ? 2 : 1);
    }
  }
  return remember(summaries, encoded, { totals, refs }, 2048).totals;
}
const traitKey = (g: FlowerGenes) => (g.pioneer ?? kindOf(g)) + g.generation;
export function validForest(f: Forest, botany?: Botany) {
  if (
    !f ||
    f.version !== 1 ||
    !Number.isSafeInteger(f.time) ||
    f.time < 0 ||
    !botany ||
    !f.chunks ||
    typeof f.chunks !== 'object' ||
    Array.isArray(f.chunks)
  )
    return false;
  try {
    for (const [key, data] of Object.entries(f.chunks)) {
      const p = chunkOrigin(key);
      if (!onMap(p) || chunkAt(p) !== key || typeof data !== 'string') return false;
      summary(data, botany);
    }
    return true;
  } catch {
    return false;
  }
}
export function forestStats(b?: Biosphere) {
  const total = zero();
  if (b?.forest && b.botany)
    for (const payload of Object.values(b.forest.chunks)) {
      const t = summary(payload, b.botany);
      total.count += t.count;
      total.trees += t.trees;
      total.cover += t.cover;
      total.stands += t.stands;
      total.generation = Math.max(total.generation, t.generation);
    }
  return total;
}

// Integer hashing avoids a per-tree random generator and includes both
// world axes, so the same local stand never repeats across a chunk seam.
export function standSeed(p: Point2) {
  let h = Math.imul(p.x, 0x9e3779b1) ^ Math.imul(p.z, 0x85ebca77);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}
