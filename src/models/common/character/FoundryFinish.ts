import {
  Color3,
  MaterialPluginBase,
  type MaterialDefines,
  PBRMaterial,
  Texture,
  UniformBuffer,
  type Scene,
} from '@babylonjs/core';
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

// Opaque backed visor. Bend the view ray through acrylic (IOR 1.49)
// into a shallow tinted lining. Its illuminated edge moves relative to
// the outer Fresnel reflection without sampling the framebuffer or exposing
// the interior of the helmet. The PBR surface still reflects local lights.
const visorOptics = `
  vec3 ttVisorRay = refract(-viewDirectionW, normalW, 1.0 / 1.49);
  float ttVisorBend = 1.0 - clamp(dot(ttVisorRay, -viewDirectionW), 0.0, 1.0);
  float ttVisorLip = smoothstep(0.045, 0.14, ttVisorBend);
  float ttVisorFresnel = pow(1.0 - clamp(dot(normalW, viewDirectionW), 0.0, 1.0), 5.0);
  vec3 ttVisorLining = mix(sqrt(max(vColor.rgb, vec3(0.0))), vec3(0.21, 0.66, 0.84), 0.19);
  finalEmissive += ttVisorLining * (0.32 * ttVisorLip + 0.62 * ttVisorFresnel);
`;

// Babylon applies vertex color to albedo only. Tint emission too, keeping
// all differently colored lenses and lights in the same two draw calls.
export class LensTint extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private readonly glass: boolean
  ) {
    super(material, 'LensTint', 158, { TT_VISOR: false }, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'LensTint';
  }
  prepareDefines(defines: MaterialDefines & { TT_VISOR: boolean }) {
    defines.TT_VISOR = this.glass;
  }
  getCustomCode(stage: string) {
    return stage === 'fragment'
      ? {
          CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
      #ifdef VERTEXCOLOR
        finalEmissive *= vColor.rgb;
        #ifdef TT_VISOR
          ${visorOptics}
        #endif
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
  signal = 0;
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
      ubo: [{ name: 'ttPatina', size: 4, type: 'vec4' }],
      fragment: 'uniform vec4 ttPatina;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    const sun = scene.metadata?.toSun?.y ?? 1;
    const dust = scene.metadata?.climate?.dust ?? 0;
    buffer.updateFloat4('ttPatina', this.dust, this.wear, this.signal, sun * (1 - 0.9 * dust));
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
        #ifdef VERTEXCOLOR
          // Light the enamel from within. Use the local plate pigment and
          // preserve edge chips and settled dust over the luminous layer.
          float ttNight = 1.0 - smoothstep(-0.08,0.32,ttPatina.w);
          float ttRim = 1.0 - clamp(abs(dot(normalW, viewDirectionW)), 0.0, 1.0);
          float ttEdge = max(ttRim*ttRim*ttRim, 0.46*ttEdgeHeight.x);
          float ttGlow = mix(0.025,0.18,ttNight) + mix(0.17,0.58,ttNight)*ttEdge;
          finalEmissive += vColor.rgb * (ttGlow * ttPatina.z * (1.0-ttOxide.y) * (1.0-ttOxide.x));
        #endif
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
