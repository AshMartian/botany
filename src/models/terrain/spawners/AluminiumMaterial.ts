import { PBRMaterial, Scene } from '@babylonjs/core';
import alea from 'alea';
import { createNoise3D } from 'simplex-noise';
import {
  buildNormalMapFromHeightfield,
  createTiledRawTexture,
  type ProceduralTextureBuffers,
} from './ProceduralRockBuilder';

/** Pale, layered mineral rock with blue-grey flecks and a pitted oxide crust. */
export function aluminiumTextureBuffers(
  size = 256,
  seed = 'surface-aluminium-v1'
): ProceduralTextureBuffers {
  const noise = createNoise3D(alea(seed));
  const albedo = new Uint8Array(size * size * 4);
  const metallicRoughness = new Uint8Array(size * size * 4);
  const heights = new Float32Array(size * size);
  const tau = 2 * Math.PI;
  for (let y = 0; y < size; y++) {
    const v = y / size,
      cv = Math.cos(v * tau),
      sv = Math.sin(v * tau);
    for (let x = 0; x < size; x++) {
      const u = x / size,
        cu = Math.cos(u * tau),
        su = Math.sin(u * tau);
      const broad = noise(cu * 2 + cv, su * 2, sv * 2) * 0.5 + 0.5;
      const grit = noise(cu * 19, su * 19 + cv * 5, sv * 17) * 0.5 + 0.5;
      const strata = Math.sin(v * tau * 7 + broad * 2) * 0.5 + 0.5;
      const fleck = Math.max(0, (grit - 0.62) / 0.38);
      const pore = Math.max(0, (0.34 - grit) / 0.34);
      const shade = 0.67 + broad * 0.2 + strata * 0.08 - pore * 0.3;
      const index = (y * size + x) * 4;
      const matrix = [218, 211, 188],
        mineral = [136, 174, 190];
      for (let c = 0; c < 3; c++)
        albedo[index + c] = Math.round((matrix[c] * (1 - fleck) + mineral[c] * fleck) * shade);
      albedo[index + 3] = 255;
      metallicRoughness[index] = Math.round(255 * (1 - pore * 0.3));
      metallicRoughness[index + 1] = Math.round(255 * (0.9 - fleck * 0.38));
      metallicRoughness[index + 2] = Math.round(255 * (0.08 + fleck * 0.48));
      metallicRoughness[index + 3] = 255;
      heights[y * size + x] = strata * 0.055 + broad * 0.14 + grit * 0.1 - pore * 0.2;
    }
  }
  return {
    size,
    albedo,
    metallicRoughness,
    normal: buildNormalMapFromHeightfield(heights, size, 3.5),
  };
}

export function aluminiumMaterial(scene: Scene): PBRMaterial {
  const material = new PBRMaterial('aluminium_layered_mineral', scene);
  const buffers = aluminiumTextureBuffers();
  material.albedoTexture = createTiledRawTexture(
    buffers.albedo,
    buffers.size,
    scene,
    'aluminium_albedo',
    1.8
  );
  material.metallicTexture = createTiledRawTexture(
    buffers.metallicRoughness,
    buffers.size,
    scene,
    'aluminium_orm',
    1.8
  );
  material.bumpTexture = createTiledRawTexture(
    buffers.normal,
    buffers.size,
    scene,
    'aluminium_normal',
    1.8
  );
  material.bumpTexture.level = 0.8;
  material.useRoughnessFromMetallicTextureAlpha = false;
  material.useRoughnessFromMetallicTextureGreen = true;
  material.useMetallnessFromMetallicTextureBlue = true;
  material.useAmbientOcclusionFromMetallicTextureRed = true;
  material.metallic = 1;
  material.roughness = 1;
  material.environmentIntensity = 0.8;
  return material;
}
