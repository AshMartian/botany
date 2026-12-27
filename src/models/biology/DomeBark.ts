import { type PBRMaterial, RawTexture, type Scene, Texture } from '@babylonjs/core';
import alea from 'alea';
import { toRaw } from 'vue';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { periodicNoise } from '../common/PeriodicNoise';

const size = 256;
const mask = size - 1;
const clamp = (n: number) => Math.max(0, Math.min(1, n));

// Fold a warped noise field into broken furrows. Integer repeats in both
// directions keep the slopes continuous across the seam of each limb.
export function barkPixels() {
  const rng = alea('cork / silver lichen');
  const warp = periodicNoise(rng, 5),
    knot = periodicNoise(rng, 12),
    grain = periodicNoise(rng, 29),
    fleck = periodicNoise(rng, 83);
  const height = new Float32Array(size * size);
  const color = new Uint8ClampedArray(4 * height.length);
  const detail = new Uint8ClampedArray(color.length);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const u = x / size,
        v = y / size;
      const i = y * size + x;
      const patch = warp(u, v);
      const spot = knot(u, v);
      const fiber = u + 0.076 * patch + 0.019 * spot;
      const ridge = warp(fiber * 3, v);
      const chip = grain(fiber, v);
      const grit = fleck(u, v);
      const line = knot(fiber * 2, v) + 0.26 * chip + 0.1 * grit;
      const fissure = clamp(1 - 13 * Math.abs(line)) ** 2;
      const lichen = clamp(4.5 * (spot + 0.42 * chip + 0.55 * grit - 0.42));
      const speck = rng() - 0.5;
      height[i] = 0.54 * ridge + 0.26 * chip + 0.19 * grit + 0.12 * speck - 0.46 * fissure;
      const tone = 163 + 66 * patch + 69 * height[i] - 32 * fissure + 17 * grit;
      color[i * 4] = tone + 6 + 15 * lichen;
      color[i * 4 + 1] = tone - 4 + 54 * lichen;
      color[i * 4 + 2] = tone - 12 + 45 * lichen;
      // Cut boards run along V. Store the saw grain in the otherwise unused alpha.
      const cut = u + patch * 0.032 + spot * 0.007;
      color[i * 4 + 3] =
        142 +
        47 * grain(cut * 3, v) +
        42 * fleck(cut, v) +
        18 * Math.sin(cut * 84 * Math.PI) +
        27 * speck;
      detail[i * 4] = 128 - 47 * fissure + 12 * chip;
      detail[i * 4 + 2] = 127 + 39 * fissure - 26 * lichen - 35 * spot;
    }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = y * size + x;
      const dx = height[y * size + ((x - 1) & mask)] - height[y * size + ((x + 1) & mask)];
      const dy = height[((y - 1) & mask) * size + x] - height[((y + 1) & mask) * size + x];
      const slope = 127 / Math.hypot(dx, dy, 0.46);
      detail[i * 4 + 3] = 128 + dx * slope;
      detail[i * 4 + 1] = 128 + dy * slope;
    }
  return { color: new Uint8Array(color.buffer), detail: new Uint8Array(detail.buffer) };
}

type BarkMaps = ReturnType<typeof barkPixels>;
let pixels: BarkMaps | undefined;
const cache = new WeakMap<Scene, Partial<Record<keyof BarkMaps, RawTexture>>>();
function bark(scene: Scene, field: keyof BarkMaps) {
  const raw = toRaw(scene);
  let maps = cache.get(raw);
  if (!maps) cache.set(raw, (maps = {}));
  let map = maps[field];
  if (!map) {
    map = RawTexture.CreateRGBATexture(
      (pixels ??= barkPixels())[field],
      size,
      size,
      raw,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    map.name = 'Cork ' + field;
    map.gammaSpace = false;
    map.wrapU = map.wrapV = Texture.WRAP_ADDRESSMODE;
    maps[field] = map;
  }
  return map.clone();
}

export function domeBark(material: PBRMaterial) {
  const tint = bark(material.getScene(), 'color');
  material.albedoTexture = tint;
  material.onDisposeObservable.addOnce(() => tint.dispose());
  detailSurface(material, 'bark', (scene) => bark(scene, 'detail'));
}
