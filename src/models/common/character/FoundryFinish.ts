import { Color3, MaterialPluginBase, PBRMaterial, Texture, UniformBuffer } from '@babylonjs/core';
import tile from '@/assets/terr-a/BrushedClay.png?url';
import { partColor, partKeys } from './BodyParts';
import type { Surface } from './ShellKit';
import type { Frame } from './Workshop';

// Vertex alpha carries a geometric edge mask. Keep the mesh opaque and
// let the PBR plugin consume the mask before Babylon drops vertex alpha.
export function pigment(batch: Surface, base: Color3, d: Frame) {
  const local = new Map(
    partKeys.map((p) => [
      p,
      batch.rim && d[partColor(p)] ? Color3.FromHexString(d[partColor(p)]).toLinearSpace() : base,
    ])
  );
  const buffer = new Float32Array(batch.parts.length * 4);
  for (let i = 0; i < batch.parts.length; i++) {
    const rgb = local.get(batch.parts[i]) ?? base;
    rgb.toArray(buffer, i * 4);
    buffer[i * 4 + 3] = batch.rim?.[i] ?? 0;
  }
  return buffer;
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
    detail.bumpLevel = 0.32;
    detail.diffuseBlendLevel = 0.105;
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
        finalEmissive += 0.12*surfaceAlbedo;
      `,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
       vec2 grain=vec2(0.5);
       #ifdef DETAIL
         grain=detailColor.rb;
       #endif
       float low=1.0-smoothstep(0.03,1.15,ttEdgeHeight.y);
       float soil=ttPatina.x*(0.39+0.65*low)*smoothstep(0.17,0.72,grain.x+0.08*low);
       float chip=ttPatina.y*smoothstep(0.65,1.02,ttEdgeHeight.x+1.56*(0.48-grain.y));
       ttOxide=vec2(soil,chip);
       surfaceAlbedo=mix(surfaceAlbedo,vec3(0.42,0.47,0.51)*(0.48+grain.y),chip);
       surfaceAlbedo=mix(surfaceAlbedo,vec3(0.46,0.191,0.083)*(0.56+grain.y),soil);
     `,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
       metallicRoughness=mix(metallicRoughness,vec2(0.78,0.33),ttOxide.y);
       metallicRoughness=mix(metallicRoughness,vec2(0.02,0.92),ttOxide.x);
     `,
    };
  }
}
