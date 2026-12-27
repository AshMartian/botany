import {
  type AbstractEngine,
  MaterialPluginBase,
  type PBRMaterial,
  RawTexture,
  type RenderTargetWrapper,
  type Scene,
  type SubMesh,
  Texture,
  ThinTexture,
  type UniformBuffer,
  Vector3,
} from '@babylonjs/core';
import type { WebGLRenderTargetWrapper } from '@babylonjs/core/Engines/WebGL/webGLRenderTargetWrapper';
import alea from 'alea';
import { toRaw } from 'vue';
import { periodicNoise } from '../common/PeriodicNoise';
import { getSurfaceQuality } from '../scene/SurfaceMaterials';

// Pack surface slopes, condensation and grain into a single tile. Sample the
// same periodic height field on both sides of each edge when taking slopes.
const side = 256;
const maps = new WeakMap<Scene, RawTexture>();
export function glassRelief() {
  const random = alea('dome/condensation');
  const wave = periodicNoise(random, 5),
    fold = periodicNoise(random, 14),
    mist = periodicNoise(random, 42),
    pores = periodicNoise(random, 95);
  const height = new Float32Array(side * side);
  const tile = new Uint8ClampedArray(side * side * 4);
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const u = x / side,
        v = y / side;
      const a = wave(u, v),
        b = fold(u + a * 0.11, v);
      const c = mist(u + b * 0.028, v + a * 0.064),
        d = pores(u, v);
      const i = y * side + x;
      height[i] = a + 0.42 * b + 0.095 * c + 0.035 * d;
      tile[4 * i + 2] = 128 + 185 * (a + b * 0.56 + c * 0.34);
      tile[4 * i + 3] = 128 + 185 * d + 52 * c;
    }
  for (let y = 0; y < side; y++)
    for (let x = 0; x < side; x++) {
      const i = y * side + x;
      const slopeX =
        height[y * side + ((x + side - 1) % side)] - height[y * side + ((x + 1) % side)];
      const slopeY =
        height[((y + side - 1) % side) * side + x] - height[((y + 1) % side) * side + x];
      tile[i * 4] = 128 + slopeX * 1450;
      tile[i * 4 + 1] = 128 + slopeY * 1450;
    }
  return new Uint8Array(tile.buffer);
}
function relief(scene: Scene) {
  scene = toRaw(scene);
  let tile = maps.get(scene);
  if (!tile) {
    tile = RawTexture.CreateRGBATexture(
      glassRelief(),
      side,
      side,
      scene,
      true,
      false,
      Texture.TRILINEAR_SAMPLINGMODE
    );
    tile.name = 'Dome condensation';
    tile.gammaSpace = false;
    tile.wrapU = tile.wrapV = Texture.WRAP_ADDRESSMODE;
    maps.set(scene, tile);
  }
  return tile;
}

// High's contact pass draws into a multisample renderbuffer. Resolve it when
// the first nearby pane is drawn. The two read-only views borrow the pass's
// single-sample textures, never the attachments currently being drawn into.
// No second camera, scene redraw, per-dome targets or framebuffer state edits.
const views = new WeakMap<
  RenderTargetWrapper,
  { color: ThinTexture; depth: ThinTexture; render: number }
>();
function sceneColor(scene: Scene, engine: AbstractEngine, subMesh: SubMesh) {
  const camera = scene.activeCamera;
  const target = engine._currentRenderTarget as WebGLRenderTargetWrapper | null;
  if (
    !camera ||
    camera.renderPassId !== engine.currentRenderPassId ||
    engine.isWebGPU ||
    engine.useReverseDepthBuffer ||
    !target?._MSAAFramebuffer ||
    target.samples <= 1 ||
    target.isMulti ||
    !target.texture ||
    !target.resolveMSAAColors ||
    !target.resolveMSAADepth ||
    !target.depthStencilTexture ||
    Vector3.DistanceSquared(
      subMesh.getMesh().getBoundingInfo().boundingSphere.centerWorld,
      camera.globalPosition
    ) >
      52 * 52
  )
    return;
  let view = views.get(target);
  if (
    !view ||
    view.color.getInternalTexture() !== target.texture ||
    view.depth.getInternalTexture() !== target.depthStencilTexture
  ) {
    view = {
      color: new ThinTexture(target.texture),
      depth: new ThinTexture(target.depthStencilTexture),
      render: -1,
    };
    views.set(target, view);
  }
  if (view.render !== scene.getRenderId()) {
    target.resolveMSAATextures();
    view.render = scene.getRenderId();
  }
  return view;
}

class GlassOptics extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private living: boolean
  ) {
    super(material, 'GlassOptics', 162, {}, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'GlassOptics';
  }
  getUniforms() {
    return {
      ubo: [{ name: 'domeLens', size: 4, type: 'vec4' }],
      fragment: 'uniform vec4 domeLens;',
    };
  }
  getSamplers(samplers: string[]) {
    samplers.push('domeRelief', 'domeImage', 'domeDepth');
  }
  bindForSubMesh(buffer: UniformBuffer, scene: Scene, engine: AbstractEngine, subMesh: SubMesh) {
    const quality = getSurfaceQuality(scene);
    const view = quality === 'high' ? sceneColor(scene, engine, subMesh) : undefined;
    const texture = quality === 'low' ? null : relief(scene);
    buffer.updateFloat4(
      'domeLens',
      view ? 1 / engine.getRenderWidth() : 0,
      view ? 1 / engine.getRenderHeight() : 0,
      texture ? 1 : 0,
      this.living ? 1 : 0
    );
    buffer.setTexture('domeRelief', texture);
    buffer.setTexture('domeImage', view?.color ?? null);
    buffer.setTexture('domeDepth', view?.depth ?? null);
  }
  getCustomCode(stage: string): Record<string, string> {
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'varying vec2 domeSheet;',
        CUSTOM_VERTEX_MAIN_END: `
        #ifdef UV1
          domeSheet = uvUpdated;
        #else
          domeSheet = vec2(0.);
        #endif
      `,
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: `
        varying vec2 domeSheet;
        uniform sampler2D domeRelief;
        uniform sampler2D domeImage;
        uniform highp sampler2D domeDepth;
      `,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        float lensDistance = length(vPositionW-vEyePosition.xyz);
        float lensNear = 1. - smoothstep(16.,41.,lensDistance);
        float lensWater = 0.;
        float lensLife = domeLens.w;
        vec2 lensRipple = vec2(0.);
        if (domeLens.z > .5) {
          vec2 tile = domeSheet * vec2(mix(13.,4.,lensLife),2.75);
          vec4 wave = texture2D(domeRelief,tile);
          vec4 film = texture2D(domeRelief,tile*vec2(4.,2.8)+wave.rg*.031);
          float condense = smoothstep(.28,.97, .68*wave.b+.32*film.b);
          lensWater = condense*(.54+.57*film.a);
          lensRipple = (wave.rg-.5) + (film.rg-.5)*.39;
          lensRipple *= lensNear*(1.-smoothstep(.93,1.,domeSheet.y));
          vec3 across = normalize(vec3(normalW.z,0.0001,-normalW.x));
          vec3 slope = across*lensRipple.x + cross(across,normalW)*lensRipple.y;
          normalW = normalize(normalW + slope * mix(.095,.158,lensLife));
          alpha = min(1.,alpha+(lensWater*.071+(film.a-.5)*.026)*lensNear*(1.-alpha));
        }
        float lensAngle = 1.-clamp(abs(dot(viewDirectionW,normalW)),0.,1.);
        float lensFresnel = lensAngle*lensAngle;
        lensFresnel *= lensFresnel*lensAngle;
        alpha += (1.-alpha) * lensFresnel * mix(.68,.31,lensLife);
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        float lensWet = mix(1.,1.-smoothstep(.54,1.,alpha),lensLife);
        finalEmissive += (vec3(.38,.53,.56)*lensFresnel +
          vec3(.085,.097,.08)*lensWater*(.4+lensAngle)) * lensWet;
      `,
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
        #if defined(WEBGL2) && !defined(PREMULTIPLYALPHA)
          if (domeLens.x > 0. && lensNear > 0. && finalColor.a < .95) {
            vec2 uv = gl_FragCoord.xy*domeLens.xy;
            vec3 incident = -viewDirectionW;
            vec3 bend = refract(incident,normalW,mix(.68,.738,lensLife))-incident;
            vec2 shift = (mat3(view)*bend).xy + lensRipple*mix(.18,.34,lensLife);
            shift *= (domeLens.xy/domeLens.y) * (.012+.005*lensWater) * lensNear;
            vec2 bounds = min(uv,1.-uv);
            vec2 through = uv+shift*smoothstep(.0,.025,min(bounds.x,bounds.y));
            float opaque = texture2D(domeDepth,through).r;
            // Reject foreground silhouettes and the edges of the viewport.
            if (opaque >= gl_FragCoord.z) {
              vec3 transmitted = texture2D(domeImage,through).rgb;
              // Preserve intervening transparent surfaces where the two rays
              // see the same colour (such as another dome against the sky).
              vec3 delta = transmitted - texture2D(domeImage,uv).rgb;
              float cover = (1.-finalColor.a) * lensNear*.84*smoothstep(.0,.004,dot(delta,delta));
              finalColor.rgb = mix(finalColor.rgb,transmitted,cover/max(.0001,finalColor.a+cover));
              finalColor.a += cover;
            }
          }
        #endif
      `,
    };
  }
}
export function applyGlassOptics(material: PBRMaterial, living = false) {
  if (material.getScene().getEngine().isWebGPU || material.pluginManager?.getPlugin('GlassOptics'))
    return;
  if (!living) {
    material.backFaceCulling = false;
    material.twoSidedLighting = true;
    material.separateCullingPass = true;
    material.useAlphaFresnel = false;
    material.useSpecularOverAlpha = false;
    material.alpha = 0.14;
    material.roughness = 0.23;
    material.specularIntensity = 0.52;
  }
  new GlassOptics(material, living);
}
