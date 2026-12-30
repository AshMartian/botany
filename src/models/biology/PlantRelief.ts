import {
  MaterialPluginBase,
  type PBRMaterial,
  type MaterialDefines,
  RawTexture,
  type Scene,
  Texture,
} from '@babylonjs/core';
import alea from 'alea';
import { periodicNoise } from '../common/PeriodicNoise';

// The upper half holds caps and root fibres. Two short strips below
// carry bark and moss. Plain petals and buds use the blank fourth tile.
const side = 512;
const half = side / 2;
export const inset = 12 / side;
export const span = 0.5 - 2 * inset;
const clamp = (v: number) => Math.min(255, Math.max(0, Math.round(v)));

export function plantReliefPixels() {
  const rng = alea('mycelial-tissue-1');
  const bend = periodicNoise(rng, 4),
    fleck = periodicNoise(rng, 13),
    skin = periodicNoise(rng, 37),
    grain = periodicNoise(rng, 91);
  const pixels = new Uint8Array(side * side * 4).fill(128);
  const heights = new Float32Array(side * side);
  for (let y = 0; y < half; y++)
    for (let x = 0; x < side; x++) {
      const root = x >= half;
      const u = ((x % half) + 0.5 - side * inset) / (side * span),
        v = (y + 0.5 - side * inset) / (side * span);
      const wave = bend(u, v),
        warp = u + 0.074 * wave;
      const spot = fleck(warp, v),
        grit = grain(u, v);
      let relief, pigment;
      if (root) {
        // Continuous fibres curve with the root axis across the UV seam.
        const thread = skin(warp, v * 0.15);
        const ridge = Math.cos(2 * Math.PI * (13 * warp + thread * 0.27));
        const groove = Math.max(0, -ridge) ** 4;
        relief = 0.21 * thread + 0.067 * ridge - 0.125 * groove + 0.075 * grit;
        pigment = 19 * wave + 33 * thread - 59 * groove + 13 * ridge + 29 * grit;
      } else {
        const radius = Math.hypot(u - 0.5, v - 0.5);
        const angle = Math.atan2(v - 0.5, u - 0.5);
        const ray = Math.sin(angle * 46 + wave * 8 + spot * 2) * radius;
        const pore = Math.max(0, skin(warp, v) + grit * 0.23 - 0.18) ** 2 * 9;
        relief = 0.11 * spot + 0.09 * ray - 0.26 * pore + 0.09 * grit;
        pigment = 58 * wave + 46 * spot + 31 * ray - 79 * pore + 33 * grit;
      }
      const i = y * side + x;
      heights[i] = relief;
      pixels[i * 4] = clamp(128 + pigment);
      pixels[i * 4 + 2] = clamp(130 + 125 * relief - 24 * spot);
    }
  // Fine, broken fissures on bark. The moss strip shares the coarse
  // noise but uses a dense carpet of brighter, rounded filament tips.
  const flecks = periodicNoise(rng, 194);
  for (let y = half + 2; y < side - 2; y++)
    for (let x = 1; x < half - 1; x++) {
      const moss = y >= half * 1.5;
      const u = (x - side * inset) / (side * span);
      const v = (y - side * (moss ? 0.75 : 0.5) - side * inset) / (half * 0.5 - 2 * side * inset);
      const wave = bend(u, v);
      const warp = u + wave * 0.051;
      const mottling = skin(warp, v);
      const speck = grain(u, v * 0.5),
        fine = flecks(u, v * 0.5);
      const ridge = fleck(warp * 2, v) + mottling * 0.25;
      const crack = Math.max(0, 1 - 12 * Math.abs(ridge)) ** 2;
      const height = moss
        ? 0.19 * speck + 0.33 * fine + 0.12 * mottling
        : 0.18 * ridge + 0.14 * mottling + 0.09 * speck + 0.085 * fine - 0.36 * crack;
      const i = y * side + x;
      heights[i] = height;
      pixels[4 * i] = clamp(128 + 28 * wave + height * (moss ? 241 : 154));
      pixels[4 * i + 2] = clamp((moss ? 158 : 135) - height * 116);
    }
  // Babylon PBR detail layout: half-grey pigment, normal Y,
  // roughness and normal X. Derive both slopes from the same relief.
  for (let y = 1; y < side - 1; y++)
    for (let x = 1; x < (y < half ? side : half) - 1; x++) {
      const i = y * side + x;
      const dx = heights[i - 1] - heights[i + 1],
        dy = heights[i - side] - heights[i + side];
      const scale = 127 / Math.hypot(dx, dy, 0.33);
      pixels[i * 4 + 1] = clamp(128 + dy * scale);
      pixels[i * 4 + 3] = clamp(128 + dx * scale);
    }
  return pixels;
}
let baked: Uint8Array | undefined;
const surfaces = new WeakMap<Scene, RawTexture>();
export function plantRelief(scene: Scene) {
  let base = surfaces.get(scene);
  if (!base) {
    base = RawTexture.CreateRGBATexture(
      (baked ??= plantReliefPixels()),
      side,
      side,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    base.name = 'Cap pores, root fibres, bark and moss';
    base.gammaSpace = false;
    base.wrapU = base.wrapV = Texture.CLAMP_ADDRESSMODE;
    surfaces.set(scene, base);
  }
  return base.clone();
}

// Babylon prepares attributes before the detail plugin asks for UVs.
// With no other textures a tissue shader otherwise samples (0, 0) everywhere.
export class TissueUVs extends MaterialPluginBase {
  constructor(private readonly source: PBRMaterial) {
    super(source, 'TissueUVs', 110, {}, true, true);
    this.doNotSerialize = true;
  }
  isCompatible() {
    return true;
  }
  prepareDefinesBeforeAttributes(defines: MaterialDefines) {
    if (this.source.detailMap.isEnabled && this.source.detailMap.texture) defines._needUVs = true;
  }
}
