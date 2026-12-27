import { RawTexture, Scene, Texture } from '@babylonjs/core';
import alea from 'alea';
import { toRaw } from 'vue';

// Left three quarters are one compound spray. The remaining strip is opaque
// pigment for folded understory leaves and the moss floor in the same batch.
const size = 512;
export function canopyPixels() {
  const random = alea('canopy/silver-leaf');
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const i = 4 * (x + size * y);
      const tone = 0.56 + 0.25 * random() + 0.12 * Math.sin(x * 0.21 + Math.sin(y * 0.14));
      data[i] = 205 * tone;
      data[i + 1] = 230 * tone;
      data[i + 2] = 171 * tone;
      data[i + 3] = x < size * 0.76 ? 0 : 255;
    }

  function stroke(x: number, y: number, dx: number, dy: number, width: number, stem = false) {
    const length = Math.hypot(dx, dy);
    const left = Math.max(0, Math.floor(Math.min(x, x + dx) - width));
    const right = Math.min(382, Math.ceil(Math.max(x, x + dx) + width));
    const top = Math.min(510, Math.ceil(Math.max(y, y + dy) + width));
    const shade = 0.6 + random() * 0.33;
    for (let j = Math.max(0, Math.floor(Math.min(y, y + dy) - width)); j <= top; j++)
      for (let k = left; k <= right; k++) {
        const t = ((k - x) * dx + (j - y) * dy) / (length * length);
        if (t < 0 || t > 1) continue;
        const u = ((k - x) * dy - (j - y) * dx) / (length * width);
        const spread = stem ? 1 - 0.7 * t : Math.pow(4 * t * (1 - t), 0.75);
        if (Math.abs(u) > spread) continue;
        const i = 4 * (j * size + k);
        const vein = Math.abs(u) < 0.055 ? 0.13 : 0;
        const l = stem ? 0.22 : shade * (0.61 + t * 0.39 + 0.16 * u + vein);
        data[i] = Math.min(255, 222 * l);
        data[i + 1] = Math.min(255, 249 * l);
        data[i + 2] = Math.min(255, 170 * l);
        data[i + 3] = 255;
      }
  }

  function twig(x: number, y: number, angle: number, length: number, level: number) {
    const dx = Math.sin(angle) * length,
      dy = Math.cos(angle) * length;
    stroke(x, y, dx, dy, 1.6 + level * 1.2, true);
    const count = level === 2 ? 10 : level === 1 ? 5 : 7;
    for (let j = 0; j < count; j++) {
      const t = 0.13 + (0.86 * (j + random() * 0.45)) / count;
      const a = angle + (j % 2 ? -1 : 1) * (0.55 + 0.66 * random()) * (1.1 - t * 0.4);
      const px = x + t * dx,
        py = y + t * dy;
      if (level) {
        const scale = (level === 2 ? 0.35 : 0.55) * (1.3 - t * 0.68);
        twig(px, py, a, length * scale * (0.78 + random() * 0.34), level - 1);
      } else {
        const leaf = 17 + random() * 22;
        stroke(px, py, Math.sin(a) * leaf, Math.cos(a) * leaf, leaf * (0.19 + random() * 0.14));
      }
    }
  }
  twig(192, 0, 0, 369, 2);
  return data;
}

const atlases = new WeakMap<Scene, RawTexture>();
export function canopyTexture(scene: Scene) {
  scene = toRaw(scene);
  let atlas = atlases.get(scene);
  if (!atlas) {
    atlas = RawTexture.CreateRGBATexture(
      canopyPixels(),
      size,
      size,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    atlas.name = 'Compound leaf and moss';
    atlas.gammaSpace = false;
    atlas.hasAlpha = true;
    atlas.wrapU = atlas.wrapV = Texture.CLAMP_ADDRESSMODE;
    atlases.set(scene, atlas);
  }
  return atlas.clone();
}
