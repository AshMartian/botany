import { type PBRMaterial, RawTexture, type Scene, Texture } from '@babylonjs/core';
import alea from 'alea';
import { toRaw } from 'vue';
import { frondPixels, leafOptics } from '../biology/DomeFoliage';

const size = 512;

// Four cutouts share one draw with the grass and broad leaves. The right
// quarter stays opaque even at the narrow base of a blade of grass.
export function canopyMaps() {
  const source = frondPixels();
  const color = new Uint8ClampedArray(source.color.length);
  const relief = new Uint8ClampedArray(source.relief.length);
  const rng = alea('silver leaf / lance');
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = 4 * (x + size * y);
      if (x < 384) {
        const from = 4 * (Math.floor((x + 0.5) / 0.75) + size * y);
        for (let c = 0; c < 4; c++) {
          color[i + c] = source.color[from + c];
          relief[i + c] = source.relief[from + c];
        }
        continue;
      }
      const t = y / size;
      const u = (x - 450) / 50;
      const grain = rng() - 0.5;
      const rib = Math.max(0, 1 - 13 * Math.abs(u));
      const wave = 2 * Math.PI * (11 * t - 1.33 * Math.abs(u) + 0.29 * Math.sin(7 * t));
      const vein = Math.max(0, Math.cos(wave)) ** 5;
      const tone = 0.61 + 0.31 * t + 0.19 * rib + 0.082 * vein + 0.092 * grain;
      color[i] = 191 * tone;
      color[i + 1] = 236 * tone;
      color[i + 2] = 169 * tone;
      color[i + 3] = 255;
      const dx = Math.sign(u) * (0.24 * rib - 0.12 * vein) + 0.13 * u + 0.047 * grain;
      const dy = 0.16 * Math.sin(wave) * vein + 0.049 * grain;
      relief[i] = 128 + 126 * dx;
      relief[i + 1] = 128 + 126 * dy;
      relief[i + 2] = 128 + 126 * Math.sqrt(1 - dx * dx - dy * dy);
      relief[i + 3] = 82 + 132 * t - 69 * rib - 15 * vein;
    }
  return { color: new Uint8Array(color.buffer), relief: new Uint8Array(relief.buffer) };
}

export function canopyPixels() {
  return canopyMaps().color;
}

const atlases = new WeakMap<Scene, { color: RawTexture; relief: RawTexture }>();
let baked: ReturnType<typeof canopyMaps> | undefined;
export function greenhouseLeaves(material: PBRMaterial) {
  const scene = toRaw(material.getScene());
  let atlas = atlases.get(scene);
  if (!atlas) {
    const pixels = (baked ??= canopyMaps());
    const map = (channel: keyof typeof pixels) => {
      const texture = RawTexture.CreateRGBATexture(
        pixels[channel],
        size,
        size,
        scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE
      );
      texture.name = 'Glasshouse leaf ' + channel;
      texture.gammaSpace = false;
      texture.hasAlpha = channel === 'color';
      texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
      return texture;
    };
    atlas = { color: map('color'), relief: map('relief') };
    atlases.set(scene, atlas);
  }
  // The glasshouse is streamed independently. Each owner releases its
  // texture handles while the scene retains one shared pair of GPU images.
  const pigment = atlas.color.clone();
  const relief = atlas.relief.clone();
  material.albedoTexture = pigment;
  leafOptics(material, relief);
  material.onDisposeObservable.addOnce(() => {
    pigment.dispose();
    relief.dispose();
  });
}
