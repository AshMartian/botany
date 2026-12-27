import {
  Color3,
  PBRMaterial,
  RawTexture,
  type Scene,
  Texture,
  type TransformNode,
} from '@babylonjs/core';
import alea from 'alea';

const tiles = new WeakMap<Scene, RawTexture>();
const soils = new WeakMap<Scene, PBRMaterial>();
// A single repeating loam tile with moss patches and mineral grains. Shared
// texture storage keeps additional indoor pots within the same material batch.
export function planterSoil(root: TransformNode) {
  const scene = root.getScene();
  const existing = soils.get(scene);
  if (existing) return existing;
  let tile = tiles.get(scene);
  if (!tile) {
    const size = 128,
      pixels = new Uint8Array(size * size * 4),
      random = alea('planter-loam');
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const a = (2 * Math.PI * x) / size,
          b = (2 * Math.PI * y) / size;
        const moss = Math.max(
          0,
          Math.sin(a + 0.6 * Math.cos(b)) * Math.sin(2 * b + Math.sin(a)) - 0.08
        );
        const fleck = random(),
          grit = random();
        const base = 0.67 + fleck * 0.52;
        const i = 4 * (x + size * y);
        pixels[i] = 62 * base + moss * 9 + (grit > 0.97 ? 27 : 0);
        pixels[i + 1] = 43 * base + moss * 37 + (grit > 0.97 ? 17 : 0);
        pixels[i + 2] = 25 * base + moss * 7 + (grit > 0.97 ? 9 : 0);
        pixels[i + 3] = 255;
      }
    tile = RawTexture.CreateRGBATexture(
      pixels,
      size,
      size,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    tile.name = 'Planter loam and moss';
    tiles.set(scene, tile);
  }
  const material = new PBRMaterial('indoor_planter_soil', scene);
  material.albedoColor = Color3.White();
  material.albedoTexture = tile.clone();
  material.roughness = 0.98;
  material.metallic = 0;
  soils.set(scene, material);
  return material;
}
