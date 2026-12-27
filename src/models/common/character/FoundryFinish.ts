import { Color3, MaterialPluginBase, PBRMaterial, Texture, UniformBuffer } from '@babylonjs/core';
import tile from '@/assets/terr-a/BrushedClay.png?url';
import { partColor, partKeys, tintKey } from './BodyParts';
import type { Surface, Coating } from './ShellKit';
import type { Frame } from './Workshop';

// Vertex alpha carries a geometric edge mask. Keep the mesh opaque and
// let the PBR plugin consume the mask before Babylon drops vertex alpha.
export function pigment(batch: Surface, channel: Coating, d: Frame) {
  const local = new Map(
    partKeys.map((p) => {
      const override = channel === 'paint' ? d[partColor(p)] : d[tintKey(p, channel)];
      // Older favorites painted both panels with one swatch.
      const hex = override || (channel === 'trim' && d[partColor(p)]) || d[channel];
      const base = Color3.FromHexString(hex).toLinearSpace();
      const accessory = d[tintKey(p, 'fitting')];
      const fitted =
        accessory && channel !== 'glass' && channel !== 'light'
          ? Color3.FromHexString(accessory).toLinearSpace()
          : base;
      return [p, { base, fitted }] as const;
    })
  );
  const buffer = new Float32Array(batch.parts.length * 4);
  const start = batch.fittingStart ?? batch.parts.length;
  for (let i = 0; i < batch.parts.length; i++) {
    const pair = local.get(batch.parts[i]);
    if (!pair) throw Error('Missing part pigment');
    (i >= start ? pair.fitted : pair.base).toArray(buffer, i * 4);
    buffer[i * 4 + 3] = batch.rim?.[i] ?? 0;
  }
  return buffer;
}

// Babylon applies vertex color to albedo only. Tint emission too, keeping
// all differently colored lenses and lights in the same two draw calls.
export class LensTint extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, 'LensTint', 158, {}, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'LensTint';
  }
  getCustomCode(stage: string) {
    return stage === 'fragment'
      ? {
          CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
      #ifdef VERTEXCOLOR
        finalEmissive *= vColor.rgb;
      #endif
    `,
        }
      : null;
  }
}

// MapSynth clay mask (R), steel roughness (B) and tangent normal (A,G).
// One mip chain is shared by the four opaque finishes. No world projection
// or time dependence, so scuffs stay registered to the animated plates.
export class FoundryFinish extends MaterialPluginBase {
  dust = 0;
  wear = 0;
  constructor(material: PBRMaterial) {
    super(material, 'FoundryFinish', 157, {}, true, true);
    this.doNotSerialize = true;
    const detail = material.detailMap;
    const texture = new Texture(tile, material.getScene(), false, false);
    texture.gammaSpace = false;
    texture.name = 'Terr-A brushed steel and clay';
    detail.texture = texture;
    texture.anisotropicFilteringLevel = 4;
    detail.roughnessBlendLevel = 0.66;
    detail.isEnabled = true;
  }
  getClassName() {
    return 'FoundryFinish';
  }
  getUniforms() {
    return {
      ubo: [{ name: 'ttPatina', size: 2, type: 'vec2' }],
      fragment: 'uniform vec2 ttPatina;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat2('ttPatina', this.dust, this.wear);
  }
  getCustomCode(stage: string): Record<string, string> {
    const defs = 'varying vec2 ttEdgeHeight;';
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: defs,
        CUSTOM_VERTEX_MAIN_BEGIN: `
       ttEdgeHeight=vec2(0.0,position.y);
       #ifdef VERTEXCOLOR
         ttEdgeHeight.x=color.a;
       #endif
     `,
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: defs + '\n vec2 ttOxide;',
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        finalEmissive += 0.043*surfaceAlbedo;
      `,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
       vec2 grain=vec2(0.5);
       #ifdef DETAIL
         grain=detailColor.rb;
       #endif
       float low=1.0-smoothstep(0.03,1.15,ttEdgeHeight.y);
       // Protect the metal beneath the dust. Exposed corners chip first,
       // while the recessed primer line remains visible at lower mip levels.
       float edge=smoothstep(0.60,0.99,ttEdgeHeight.x);
       float abrasion=0.46-grain.y;
       float pits=smoothstep(0.12,0.29,abrasion+0.18*(grain.x-0.5));
       float scrape=clamp(edge+3.6*abrasion+0.55*(grain.x-0.5),0.,1.);
       float chip=ttPatina.y*max(pits,smoothstep(0.61,0.98,scrape));
       float powder=smoothstep(0.34,0.78,grain.x+0.15*low);
       float soil=ttPatina.x*(0.32+0.65*low)*powder*(1.0-0.84*chip);
       ttOxide=vec2(soil,chip);
       surfaceAlbedo*=1.-ttPatina.y*(0.46*scrape+0.32*pits);
       surfaceAlbedo=mix(surfaceAlbedo,vec3(0.53,0.51,0.46)*(0.54+grain.y),chip);
       surfaceAlbedo=mix(surfaceAlbedo,vec3(0.32,0.137,0.065)*(0.39+grain.y),soil);
     `,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
       metallicRoughness=mix(metallicRoughness,vec2(0.78,0.33),ttOxide.y);
       metallicRoughness=mix(metallicRoughness,vec2(0.02,0.92),ttOxide.x);
     `,
    };
  }
}
