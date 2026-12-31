import { finishTerrainLightDefines, terrainLightDefaults } from '../terrain/TerrainLightDefines';
import {
  AbstractMesh,
  Color3,
  MaterialDefines,
  MaterialPluginBase,
  Mesh,
  PBRMaterial,
  RawTexture,
  Scene,
  Texture,
  VertexBuffer,
  UniformBuffer,
} from '@babylonjs/core';
import { sunDirection } from './SunShadows';
import { Cladding, type CoatingFinish } from './Cladding';
import { toRaw } from 'vue';
import type { QualityLevel } from '@/models/performance/QualityProfiles';

type Grain = 'alloy' | 'cloth' | 'stone' | 'bark' | 'foliage';
type Finish = Grain | CoatingFinish | 'skin' | 'leaf' | 'ice' | 'glass';
// Match the micro-normal to the substrate. Clear films use only the
// weather layer, keeping sightlines through the district unobstructed.
const coatings: Record<CoatingFinish, Grain | 'glass'> = {
  cladding: 'alloy',
  casting: 'alloy',
  rover: 'alloy',
  route: 'alloy',
  utility: 'alloy',
  fitting: 'alloy',
  glazing: 'glass',
  fixedGlass: 'glass',
  paving: 'stone',
  biomass: 'cloth',
};
function exposed(finish: Finish): finish is CoatingFinish {
  return Object.hasOwn(coatings, finish);
}
const SIZE = 128;

// Periodic value noise. The coarse layer shapes pits, the fine one breaks up highlights.
// Bake once per finish rather than re-evaluating noise for every fragment and frame.
export function surfaceTile(grain: Grain) {
  const mask = SIZE - 1;
  const height = new Float32Array(SIZE * SIZE);
  const packed = new Uint8Array(height.length * 4);
  const relief = new Float32Array(height.length);
  let seed = 0x47fce52;
  for (const step of [16, 4, 1]) {
    const side = SIZE / step;
    const lattice = new Float32Array(side * side);
    for (let i = 0; i < lattice.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      lattice[i] = seed / 4294967296 - 0.5;
    }
    const gain = step === 16 ? 0.65 : step === 4 ? 0.4 : 0.2;
    for (let y = 0; y < SIZE; y++) {
      const row = Math.floor(y / step) * side;
      const next = (row + side) % lattice.length;
      const ty = (y % step) / step;
      for (let x = 0; x < SIZE; x++) {
        const a = Math.floor(x / step);
        const b = (a + 1) % side;
        const tx = (x % step) / step;
        const above = lattice[row + a] * (1 - tx) + lattice[row + b] * tx;
        const below = lattice[next + a] * (1 - tx) + lattice[next + b] * tx;
        const i = y * SIZE + x;
        height[i] += gain * (above * (1 - ty) + below * ty);
        if (step !== 1) continue;
        if (grain === 'cloth') {
          // Alternating warp and weft ridges.
          height[i] += ((x >> 2) ^ (y >> 2)) & 1 ? (x & 2) * 0.1 : (y & 2) * 0.1;
        } else if (grain === 'alloy') {
          // Directional brushing and intermittent tool marks.
          const brush = lattice[row];
          const scratch = brush > 0.38 ? Math.max(0, 0.22 + height[i]) : 0;
          height[i] = height[i] * 0.67 + brush * 0.15 - scratch * 0.47;
          relief[i] = 0.19 * height[i] - 0.23 * scratch;
        } else if (grain === 'bark') {
          // Warp periodic longitudinal furrows around each branch.
          const u = (x * 2 * Math.PI) / SIZE,
            v = (y * 2 * Math.PI) / SIZE;
          const ridge = Math.cos(
            17 * u + 1.45 * Math.sin(3 * u + v) + 0.65 * Math.sin(7 * u - 2 * v) + height[i] * 0.85
          );
          height[i] =
            height[i] * 0.83 + 0.11 * Math.sin(7 * u + v) - 0.7 * Math.max(0, ridge - 0.32);
          relief[i] = height[i] * 0.47;
        } else if (grain === 'foliage') {
          const distance = Math.abs(x / SIZE - 0.5);
          const stem = Math.max(0, 1 - 60 * distance);
          const branch = Math.pow(
            Math.max(0, Math.cos(2 * Math.PI * ((y / SIZE) * 9 - distance * 5 + height[i] * 0.13))),
            6
          );
          const veins = stem + 0.52 * branch * (1 - 2 * distance);
          height[i] = height[i] * 0.75 + 0.32 * veins;
          relief[i] = height[i] * 0.45 + 0.15 * veins - 0.09 * distance;
        } else {
          height[i] -= 0.7 * Math.max(0, -height[i]);
        }
      }
    }
  }

  // Babylon detail-map packing: AG tangent-space normal XY, B roughness (0.5 neutral).
  // R carries cavity visibility at half scale, allowing very subtle diffuse modulation
  // and a stronger indirect-light occlusion term from the same texture read.
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const left = height[y * SIZE + ((x - 1) & mask)];
      const right = height[y * SIZE + ((x + 1) & mask)];
      const up = height[((y - 1) & mask) * SIZE + x];
      const down = height[((y + 1) & mask) * SIZE + x];
      const pit = Math.max(0, (left + right + up + down) * 0.25 - height[i]);
      const nx = left - right;
      const ny = up - down;
      const scale = 127.5 / Math.sqrt(1 + nx * nx + ny * ny);
      const value = 1 + relief[i] - Math.min(0.45, pit * 1.2);
      packed[i * 4] = Math.round(127.5 * Math.max(0.22, Math.min(1.65, value)));
      packed[i * 4 + 1] = Math.round(127.5 + ny * scale);
      packed[i * 4 + 2] = Math.max(0, Math.min(255, Math.round(127.5 - 82 * height[i])));
      packed[i * 4 + 3] = Math.round(127.5 + nx * scale);
    }
  }
  return packed;
}

class SurfaceLighting extends MaterialPluginBase {
  rim = false;

  constructor(
    material: PBRMaterial,
    private readonly reflector: boolean
  ) {
    super(
      material,
      'SurfaceLighting',
      160,
      {
        TT_SURFACE_RIM: false,
        TT_SOLAR_MIRROR: false,
        ...terrainLightDefaults(material.maxSimultaneousLights),
      },
      true,
      true
    );
    this.doNotSerialize = true;
  }

  getClassName() {
    return 'SurfaceLighting';
  }

  prepareDefines(defines: MaterialDefines & { TT_SURFACE_RIM: boolean; TT_SOLAR_MIRROR: boolean }) {
    defines.TT_SURFACE_RIM = this.rim;
    defines.TT_SOLAR_MIRROR = this.reflector;
    finishTerrainLightDefines(defines);
  }

  getUniforms() {
    if (!this.reflector) return {};
    return {
      ubo: [{ name: 'mirrorSun', size: 4, type: 'vec4' }],
      fragment: 'uniform vec4 mirrorSun;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    if (!this.reflector) return;
    const sun = scene.metadata?.toSun;
    buffer.updateFloat4(
      'mirrorSun',
      sun?.x ?? -sunDirection.x,
      sun?.y ?? -sunDirection.y,
      sun?.z ?? -sunDirection.z,
      scene.metadata?.climate?.dust ?? 0
    );
  }

  getCustomCode(stage: string) {
    if (stage !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #if defined(DETAIL) && !defined(UNLIT)
          float ttVisibility = min(1.0, 2.0 * detailColor.r);
          finalAmbient *= ttVisibility;
          #ifdef REFLECTION
            finalIrradiance *= ttVisibility;
            finalRadianceScaled *= mix(1.0, ttVisibility, roughness);
          #endif
        #endif
        #ifdef TT_SOLAR_MIRROR
          // A polished reflector samples the sky above the horizon and the
          // darker ground below it. No screen-space feedback or animated UVs.
          vec3 reflectedRay = reflect(-viewDirectionW, normalize(normalW));
          float skyLight = smoothstep(-0.06, 0.22, reflectedRay.y);
          float glow = max(0.0, dot(reflectedRay, mirrorSun.xyz));
          float haze = exp(-max(0.0, reflectedRay.y) * 3.4);
          float brightness = smoothstep(0.,.2,mirrorSun.y) * (1. - .72 * mirrorSun.w);
          finalEmissive += brightness * (vec3(0.67,0.46,0.2) * skyLight * (0.1 + haze * 0.55)
                       + vec3(1.0,0.85,0.56) * (0.38 * pow(glow, 9.) + 2.6 * pow(glow, 190.)));
        #endif
        #ifdef TT_SURFACE_RIM
          float ttGrazing = 1.0 - clamp(abs(dot(normalW, viewDirectionW)), 0.0, 1.0);
          float ttSquare = ttGrazing * ttGrazing;
          finalEmissive += vec3(0.036, 0.064, 0.085) * ttSquare * ttSquare * ttGrazing;
        #endif
      `,
    };
  }
}

// Local waves move only the canopy. Roots, bark and the envelope stay fixed.
class CanopyWind extends MaterialPluginBase {
  constructor(material: PBRMaterial) {
    super(material, 'CanopyWind', 165, {}, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'CanopyWind';
  }
  getUniforms() {
    return {
      ubo: [{ name: 'canopyPhase', size: 1, type: 'float' }],
      vertex: 'uniform float canopyPhase;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat('canopyPhase', (performance.now() * 0.001) % (Math.PI * 200));
  }
  getCustomCode(stage: string) {
    if (stage !== 'vertex') return null;
    return {
      CUSTOM_VERTEX_UPDATE_POSITION: `
    #ifdef DETAIL
      float lift = smoothstep(0.25, 6., positionUpdated.y);
      float gust = sin(1.23*canopyPhase+dot(positionUpdated.xz,vec2(.68,.37)));
      float flicker = sin(2.87*canopyPhase+positionUpdated.y*3.+positionUpdated.z*1.6);
      positionUpdated.xz += lift*vec2(.046*gust+.009*flicker,.018*flicker);
      #ifdef NORMAL
        normalUpdated.xz += lift*vec2(.048*flicker, .027*gust);
        normalUpdated = normalize(normalUpdated);
      #endif
    #endif
    `,
    };
  }
}

interface Library {
  quality: QualityLevel;
  tiles: Map<string, RawTexture>;
  materials: Map<PBRMaterial, (quality: QualityLevel) => void>;
}
const libraries = new WeakMap<Scene, Library>();
function library(scene: Scene) {
  const raw = toRaw(scene);
  let entry = libraries.get(raw);
  if (!entry) {
    entry = { quality: 'low', tiles: new Map(), materials: new Map() };
    libraries.set(raw, entry);
    raw.onDisposeObservable.addOnce(() => libraries.delete(raw));
  }
  return entry;
}

export function getSurfaceQuality(scene: Scene): QualityLevel {
  return library(scene).quality;
}

export function setSurfaceQuality(scene: Scene, quality: QualityLevel) {
  const entry = library(scene);
  if (entry.quality === quality) return;
  entry.quality = quality;
  for (const apply of entry.materials.values()) apply(quality);
}

// Mottled pigment complements the micro-normal. Bark follows the longitudinal
// cuts in the packed map, while the crown carries a second scale of leaf clusters.
export function plantPigment(grain: 'bark' | 'foliage') {
  const data = surfaceTile(grain);
  const tau = Math.PI * 2;
  for (let y = 0; y < SIZE; y++)
    for (let x = 0; x < SIZE; x++) {
      const i = (y * SIZE + x) * 4;
      const u = (x * tau) / SIZE,
        v = (y * tau) / SIZE;
      const h = (127.5 - data[i + 2]) / 82;
      if (grain === 'bark') {
        const knot = Math.sin(u * 9 + Math.sin(v * 2 + u * 4) + 0.6 * Math.sin(v + 3 * u));
        const cut = Math.max(0.18, Math.min(1, 0.78 + 0.72 * h + 0.13 * knot));
        data.set([244 * cut, 225 * cut, 197 * cut, 255], i);
      } else {
        const a = u * 7 + Math.sin(v * 5);
        const b = v * 11 + Math.sin(u * 8);
        const clump = Math.sin(a) * Math.sin(b) + 0.45 * Math.sin(2 * a + b);
        const leaf = Math.min(1, Math.max(0.28, 0.75 + 0.24 * clump + 0.46 * h));
        data.set([233 * leaf, 255 * leaf, 196 * leaf, 255], i);
      }
    }
  return data;
}

function pigment(scene: Scene, grain: 'bark' | 'foliage') {
  const tiles = library(scene).tiles;
  const key = 'Pigment / ' + grain;
  let base = tiles.get(key);
  if (!base) {
    base = RawTexture.CreateRGBATexture(
      plantPigment(grain),
      SIZE,
      SIZE,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    base.name = key;
    base.gammaSpace = false;
    base.wrapU = base.wrapV = Texture.WRAP_ADDRESSMODE;
    tiles.set(key, base);
  }
  return base.clone();
}
function tile(scene: Scene, grain: Grain) {
  const { tiles } = library(scene);
  let base = tiles.get(grain);
  if (!base) {
    base = RawTexture.CreateRGBATexture(
      surfaceTile(grain),
      SIZE,
      SIZE,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    base.name = 'Surface detail / ' + grain;
    base.gammaSpace = false;
    base.wrapU = base.wrapV = Texture.WRAP_ADDRESSMODE;
    base.uScale = base.vScale =
      grain === 'stone' ? 2 : grain === 'bark' || grain === 'foliage' ? 1 : 3;
    tiles.set(grain, base);
  }
  // RawTexture clones share the same GPU storage. Each material can safely be
  // disposed with forceDisposeTextures, even during streaming and preview changes.
  return base.clone();
}

export function detailSurface(
  source: PBRMaterial,
  surface: Finish | 'reflector',
  tissue?: (scene: Scene) => Texture
) {
  const finish = surface === 'reflector' ? 'glazing' : surface;
  const material = toRaw(source);
  const scene = toRaw(material.getScene());
  const entry = library(scene);
  if (entry.materials.has(material) || material.unlit || material.detailMap.texture) return;
  const lighting = scene.getEngine().isWebGPU
    ? null
    : new SurfaceLighting(material, surface === 'reflector');
  const coating = exposed(finish);
  const plates = coating && lighting ? new Cladding(material, finish) : null;
  const detail = material.detailMap;
  const canopy = finish === 'foliage';
  if (canopy && lighting) new CanopyWind(material);
  const organic = finish === 'biomass' || finish === 'skin' || finish === 'leaf' || canopy;
  const scatter =
    organic &&
    !material.subSurface.isTranslucencyEnabled &&
    !material.subSurface.isRefractionEnabled;
  const grain = coating
    ? coatings[finish]
    : finish === 'leaf' || finish === 'skin'
      ? 'cloth'
      : finish;
  let texture: Texture | undefined;
  let color: Texture | undefined;

  function apply(quality: QualityLevel) {
    const high = quality === 'high';
    plates?.setActive(scene, quality !== 'low');
    const rim = high && finish !== 'stone' && finish !== 'bark' && !organic;
    if (lighting && lighting.rim !== rim) {
      lighting.rim = rim;
      lighting.markAllDefinesAsDirty();
    }
    if (
      (grain === 'bark' || grain === 'foliage') &&
      (!material.albedoTexture || material.albedoTexture === color)
    ) {
      if (quality !== 'low') color ??= pigment(scene, grain);
      material.albedoTexture = quality === 'low' ? null : (color ?? null);
    }
    if (grain !== 'glass' && grain !== 'ice') {
      if (!texture && quality !== 'low') {
        texture = tissue ? tissue(scene) : tile(scene, grain);
        detail.texture = texture;
        detail.diffuseBlendLevel = canopy
          ? 0.52
          : grain === 'bark'
            ? 0.67
            : organic
              ? 0.035
              : grain === 'alloy'
                ? 0.24
                : 0.12;
        detail.roughnessBlendLevel = material.metallicTexture ? 0.1 : organic ? 0.16 : 0.48;
        detail.bumpLevel = canopy
          ? 0.62
          : grain === 'bark'
            ? 0.94
            : organic
              ? 0.16
              : material.bumpTexture
                ? 0.24
                : grain === 'stone'
                  ? 0.95
                  : 0.48;
        if (tissue) {
          detail.diffuseBlendLevel = 0.68;
          detail.bumpLevel = 0.72;
          detail.roughnessBlendLevel = 0.54;
        }
      }
      detail.isEnabled = quality !== 'low';
    }
    if (scatter) {
      // Burley diffuse transmission on thin surfaces. No screen-space scattering prepass.
      const sub = material.subSurface;
      if (high) {
        sub.translucencyIntensity = finish === 'skin' || finish === 'biomass' ? 0.1 : 0.26;
        sub.minimumThickness = 0.32;
        sub.diffusionDistance =
          finish === 'skin' || finish === 'biomass'
            ? new Color3(1, 0.45, 0.24)
            : new Color3(0.42, 1, 0.28);
        sub.useAlbedoToTintTranslucency = true;
      }
      sub.isTranslucencyEnabled = high;
    }
  }

  entry.materials.set(material, apply);
  apply(entry.quality);
  material.onDisposeObservable.addOnce(() => {
    entry.materials.delete(material);
    if (texture?.getInternalTexture()) texture.dispose();
    if (color?.getInternalTexture()) color.dispose();
  });
}

// Oblique projection in bind space for UV-less Ares/Haven suit primitives.
// Shared geometry keeps a single buffer and the detail follows the animated skin.
export function projectDetailUVs(positions: ArrayLike<number>) {
  const uvs = new Float32Array((positions.length / 3) * 2);
  for (let i = 0, j = 0; i < positions.length; i += 3) {
    uvs[j++] = (positions[i] + positions[i + 2] * 0.58) * 2;
    uvs[j++] = (positions[i + 1] - positions[i + 2] * 0.41) * 2;
  }
  return uvs;
}

export function detailModel(mesh: AbstractMesh, building = false) {
  const material = mesh.material;
  if (!(material instanceof PBRMaterial) || !mesh.getTotalVertices()) return;
  if (material.alpha < 1 || /visor|glass|solar filter/i.test(material.name)) {
    detailSurface(material, building ? 'glazing' : 'glass');
    return;
  }
  if (/^signal$|status lights/i.test(material.name)) return;
  if (!mesh.isVerticesDataPresent(VertexBuffer.UVKind)) {
    if (!(mesh instanceof Mesh)) return;
    const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!positions) return;
    mesh.setVerticesData(VertexBuffer.UVKind, projectDetailUVs(positions));
  }
  const skin = /^(skin|face)$/i.test(material.name);
  const fabric = /cloth|satin|weave|pressure layer|quilt/i.test(material.name);
  detailSurface(material, skin ? 'skin' : fabric ? 'cloth' : building ? 'casting' : 'alloy');
}

export function coatedMetal(
  scene: Scene,
  name: string,
  hex: string,
  finish: 'utility' | 'alloy' = 'alloy'
) {
  const material = new PBRMaterial(name, scene);
  material.albedoColor = Color3.FromHexString(hex).toLinearSpace();
  material.roughness = 0.54;
  material.metallic = 0.26;
  detailSurface(material, finish);
  return material;
}
