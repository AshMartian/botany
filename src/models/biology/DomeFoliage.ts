import {
  Color3,
  MaterialPluginBase,
  type PBRMaterial,
  RawTexture,
  type Scene,
  Texture,
} from '@babylonjs/core';
import alea from 'alea';
import { toRaw } from 'vue';

const side = 512;
const tile = side / 2;

// Four distinct sprays on one pair of mipmapped textures. Draw every blade
// in its own coordinates, so the fold and side veins follow a curved midrib.
export function frondPixels() {
  const color = new Uint8ClampedArray(side * side * 4);
  const relief = new Uint8ClampedArray(color.length);
  for (let i = 0; i < color.length; i += 4) {
    // A neutral normal and leaf pigment outside the cutout avoid dark rims
    // where the bilinear sampler straddles a leaf edge.
    color[i] = 132;
    color[i + 1] = 160;
    color[i + 2] = 103;
    relief[i] = relief[i + 1] = 128;
    relief[i + 2] = 255;
  }
  const rand = alea('martian fern / 2');
  for (let variant = 0; variant < 4; variant++) {
    const ox = (variant % 2) * tile,
      oy = (variant >> 1) * tile;
    const blade = (x: number, y: number, a: number, len: number, width: number, stem = false) => {
      const dx = Math.sin(a),
        dy = Math.cos(a);
      const curl = stem ? 0 : (rand() - 0.5) * 0.48;
      const tone = 0.75 + 0.32 * rand();
      const lobes = variant === 2 ? 5 : 9;
      const pad = width * 1.35;
      const left = Math.max(3, Math.floor(Math.min(x, x + len * dx) - pad));
      const right = Math.min(tile - 4, Math.ceil(Math.max(x, x + len * dx) + pad));
      const bottom = Math.max(0, Math.floor(Math.min(y, y + len * dy) - pad));
      const top = Math.min(tile - 4, Math.ceil(Math.max(y, y + len * dy) + pad));
      for (let py = bottom; py <= top; py++)
        for (let px = left; px <= right; px++) {
          const t = ((px - x) * dx + (py - y) * dy) / len;
          if (t < 0 || t > 1) continue;
          const u = ((px - x) * dy - (py - y) * dx) / width - curl * Math.sin(t * Math.PI);
          const rib = Math.cos(2 * Math.PI * (t * lobes - 0.42 * Math.abs(u)));
          const profile = stem
            ? 1 - 0.66 * t
            : (4 * t * (1 - t)) ** (variant === 3 ? 0.88 : 0.65) *
              (1 + (variant === 2 ? 0.13 : 0.04) * rib - 0.18 * (t - 0.5));
          if (Math.abs(u) > profile) continue;
          const i = 4 * ((py + oy) * side + px + ox);
          const vein = Math.max(0, 1 - Math.abs(u) * 11);
          const light = stem
            ? 0.42 + 0.17 * t
            : tone * (0.59 + 0.28 * t + 0.09 * u + 0.16 * vein + 0.055 * rib + 0.09 * rand());
          color[i] = (stem ? 189 : variant === 1 ? 180 : 214) * light;
          color[i + 1] = (stem ? 179 : 239) * light;
          color[i + 2] = (stem ? 104 : variant === 1 ? 203 : 157) * light;
          color[i + 3] = 255;
          const across = stem ? u * 0.45 : 0.46 * u + Math.sign(u) * (0.29 * vein + 0.09 * rib);
          const along = stem ? 0 : 0.18 * (t - 0.45) + 0.12 * rib;
          relief[i] = 128 + 126 * (across * dy + along * dx);
          relief[i + 1] = 128 + 126 * (along * dy - across * dx);
          relief[i + 2] = 128 + 126 * Math.sqrt(Math.max(0, 1 - across ** 2 - along ** 2));
          // The thicker rachis and veins transmit less light.
          relief[i + 3] = stem ? 25 : 159 + 75 * t - 74 * vein + 18 * rand();
        }
    };

    const spray = (x: number, y: number, a: number, len: number, main: boolean) => {
      blade(x, y, a, len, main ? 2.7 : 1.46, true);
      const count = main ? [16, 11, 9, 19][variant] : [11, 7, 6, 9][variant];
      for (let j = 0; j < count; j++) {
        const t = 0.075 + (0.89 * (j + rand() * 0.35)) / count;
        const startX = x + len * t * Math.sin(a),
          startY = y + len * t * Math.cos(a);
        const angle = a + (j % 2 ? 1 : -1) * (0.89 + 0.42 * rand() - 0.42 * t);
        const size = (0.81 + 0.38 * rand()) * (1 - 0.66 * t);
        if (main) spray(startX, startY, angle, 105 * size, false);
        else {
          const l = [19, 37, 43, 26][variant] * size + 7;
          blade(startX, startY, angle, l, l * [0.16, 0.245, 0.34, 0.13][variant]);
        }
      }
      blade(
        x + len * 0.92 * Math.sin(a),
        y + len * 0.92 * Math.cos(a),
        a,
        main ? 37 : 23,
        variant === 2 ? 8 : 4
      );
    };
    spray(tile * 0.5, 0, (rand() - 0.5) * 0.23, 200, true);
  }
  return { color: new Uint8Array(color.buffer), relief: new Uint8Array(relief.buffer) };
}

// The direct transmitted term already includes the lights, their shadows
// and the thickness map. Absorb blue in the leaf, then scatter some of
// that light at grazing angles. Nothing glows when the canopy is unlit.
class LeafScatter extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, 'LeafScatter', 167, {}, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'LeafScatter';
  }
  getCustomCode(stage: string) {
    if (stage !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #if defined(SS_TRANSLUCENCY) && !defined(UNLIT)
          float edge = 1.0 - clamp(abs(dot(normalW, viewDirectionW)), 0.0, 1.0);
          float rim = edge * edge * edge * edge;
          vec3 transmitted = diffuseTransmissionBase * vLightingIntensity.x * ambientOcclusionForDirectDiffuse;
          vec3 pigment = sqrt(clamp(surfaceAlbedo, vec3(0.0), vec3(1.0)));
          finalDiffuse += transmitted * (pigment * (1.32 + 1.17 * rim) - vec3(0.84));
          finalDiffuse += rim * finalDiffuse * vec3(0.62, 0.53, 0.31);
        #endif
      `,
    };
  }
}

export function leafOptics(material: PBRMaterial, relief: Texture) {
  material.bumpTexture = relief;
  material.roughness = 0.68;
  material.specularIntensity = 0.42;
  const sub = material.subSurface;
  sub.useGltfStyleTextures = true;
  sub.translucencyIntensityTexture = relief;
  sub.translucencyColor = new Color3(0.69, 0.92, 0.32);
  if (!material.getScene().getEngine().isWebGPU) new LeafScatter(material);
}

const cache = new WeakMap<Scene, { color: RawTexture; relief: RawTexture }>();
export function domeLeaves(material: PBRMaterial) {
  const scene = toRaw(material.getScene());
  let atlas = cache.get(scene);
  if (!atlas) {
    const pixels = frondPixels();
    const texture = (bytes: Uint8Array, name: string) => {
      const map = RawTexture.CreateRGBATexture(
        bytes,
        side,
        side,
        scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE
      );
      map.name = name;
      map.gammaSpace = false;
      map.wrapU = map.wrapV = Texture.CLAMP_ADDRESSMODE;
      return map;
    };
    atlas = {
      color: texture(pixels.color, 'Dome foliage'),
      relief: texture(pixels.relief, 'Leaf folds and transmission'),
    };
    atlas.color.hasAlpha = true;
    cache.set(scene, atlas);
  }
  material.albedoTexture = atlas.color;
  leafOptics(material, atlas.relief);
}
