import type { Biosphere } from '../biology/Biosphere';
import { chunkOrigin, cover, readChunk, standSize, stride } from '../biology/ForestGrid';
import { kindOf } from '../biology/FlowerGenes';
import WorldManager from '../terrain/WorldManager';

export const atlasWidth = WorldManager.WORLD_WIDTH / standSize;
export const atlasHeight = WorldManager.WORLD_HEIGHT / standSize;

// A pixel represents a whole stand. The survey tiles and the globe use
// the same north-to-south field. No contact with the scene's draw cache.
export function paintForestTile(
  b: Biosphere,
  data: string,
  pixels: Uint8Array | Uint8ClampedArray,
  offset = 0,
  width = stride
) {
  const catalog = b.botany?.species;
  if (!catalog) return;
  for (const s of readChunk(data)) {
    const mat = s.mat ? cover(s, s.mat, catalog[s.mat.key].genes) / 16 : 0;
    const plants = s.plant ? cover(s, s.plant, catalog[s.plant.key].genes) / 16 : 0;
    const canopy = s.plant && kindOf(catalog[s.plant.key].genes) === 'tree' ? plants : 0;
    const i = 4 * (offset + (s.index % stride) + Math.floor(s.index / stride) * width);
    if (s.mat && catalog[s.mat.key].genes.pioneer === 'mycelium' && !plants) {
      // Trace the fungal front in pale ochre before moss arrives.
      pixels[i] = 218;
      pixels[i + 1] = 177;
      pixels[i + 2] = 128;
      pixels[i + 3] = Math.round(mat * 100);
      continue;
    }
    pixels[i] = Math.round(148 - 56 * plants - 37 * canopy);
    pixels[i + 1] = Math.round(177 - 23 * plants - 28 * canopy);
    pixels[i + 2] = Math.round(58 + 9 * plants + 12 * canopy);
    pixels[i + 3] = Math.round(Math.min(0.76, mat * 0.5 + plants * 0.42) * 255);
  }
}

export function forestAtlas(b: Biosphere) {
  const pixels = new Uint8Array(atlasWidth * atlasHeight * 4);
  for (const [key, data] of Object.entries(b.forest?.chunks ?? {})) {
    const p = chunkOrigin(key);
    paintForestTile(b, data, pixels, (p.x + p.z * atlasWidth) / standSize, atlasWidth);
  }
  return pixels;
}
