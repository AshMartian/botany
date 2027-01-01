import { finishTerrainLightDefines, terrainLightDefaults } from './TerrainLightDefines';
import { TERRAIN_BIOME_GLSL } from './TerrainSurfaceStyle';
import { bindSkyRotation, marsSky } from '../scene/MarsSky';
import { sunDirection } from '../scene/SunShadows';
import { engineToOre } from './OreCoordinates';
import {
  Scene,
  Texture,
  RawTexture,
  Color3,
  PBRMaterial,
  MaterialPluginBase,
  MaterialDefines,
  UniformBuffer,
  Engine,
  ShaderLanguage,
  type AbstractMesh,
  type AbstractEngine,
  type SubMesh,
} from '@babylonjs/core';
import { buildPolarMask, POLAR_MASK_SIZE, type PolarPoint } from './PolarBiome';
import { generateRegolith, REGOLITH_SIZE } from './Regolith';
import { weatheredRock, ROCK_SIZE } from './WeatheredRock';
import { generatePolarDetail } from './PolarTextures';

interface TerrainTextureSet {
  mossTex: Texture;
  bumpyTex: Texture;
  flatTex: Texture;
  steepTex: Texture;
  jointMap: Texture;
  rockyTex: Texture;
  snowTex: Texture;
  regolith: Texture;
  waterIceDetail: Texture;
  co2IceDetail: Texture;
}

const sceneTextureCache = new WeakMap<Scene, TerrainTextureSet>();

const BIOME_TEXTURE_PATHS = {
  mossTex: '/resources/graphics/textures/mars/Terrain0.jpg',
  bumpyTex: '/resources/graphics/textures/mars/terrain_red_01.jpg',
  flatTex: '/resources/graphics/textures/mars/dry_ground_rocks.jpg',
  steepTex: '/resources/graphics/textures/mars/Terrain3.jpg',
  rockyTex: '/resources/graphics/textures/mars/Terrain4.jpg',
  snowTex: '/resources/graphics/textures/mars/Terrain5.jpg',
} as const;

// Keep the shader cost bounded in dense cities. Use chunk-local metres for
// subpixel stability when the floating origin changes.
const tracks = Array.from({ length: 6 }, (_, i) => 'tbBay' + i);
class TerrainBiomeDefines extends MaterialDefines {
  constructor(maximum: number) {
    super();
    Object.assign(this, terrainLightDefaults(maximum));
  }
  public TERRAIN_BIOME = true;
  public TERRAIN_VOLUME = false;
}

/**
 * PBR MaterialPlugin that blends 6 Mars biome textures by elevation, slope,
 * and a per-chunk RGBA splat map:
 *   - R channel: Terraformed moss (Terrain0)
 *   - G channel: Dug / exposed rocky regolith (Terrain4, darkened)
 * Computes chunk UVs directly from local mesh position.xz so UVs are always
 * valid and watertight regardless of PBRMaterial UV1 defines.
 */
export class TerrainBiomePlugin extends MaterialPluginBase {
  public heightScale = 512;
  public chunkSize = 128;
  public uvTileScale = 16.0;
  public splatMap: RawTexture;
  public polarMap: RawTexture;
  private textures: TerrainTextureSet;

  private bays: number[][] = [];
  public updateTracks(
    sites: readonly { x: number; z: number; bay?: number }[],
    origin: { x: number; z: number }
  ) {
    const half = this.chunkSize / 2;
    this.bays = [];
    for (const { x, z, bay } of sites) {
      if (bay === undefined) continue;
      const u = x - origin.x,
        v = z - origin.z;
      if (Math.abs(u - half) > half + 24 || Math.abs(v - half) > half + 24) continue;
      this.bays.push([u, v, Math.sin(bay), Math.cos(bay)]);
      if (this.bays.length === tracks.length) break;
    }
  }

  constructor(
    material: PBRMaterial,
    textures: TerrainTextureSet,
    splatMap: RawTexture,
    polarMap: RawTexture
  ) {
    super(
      material,
      'TerrainBiome',
      200,
      new TerrainBiomeDefines(material.maxSimultaneousLights),
      true,
      false
    );
    // Adjacent native/CSG meshes share this material and its cached effect.
    // Register before enabling so Babylon calls the per-draw binding path.
    this.registerForExtraEvents = true;
    this.textures = textures;
    this.splatMap = splatMap;
    this.polarMap = polarMap;
    this._enable(true);
  }

  public getClassName(): string {
    return 'TerrainBiomePlugin';
  }

  public isCompatible(shaderLanguage: ShaderLanguage): boolean {
    return shaderLanguage === ShaderLanguage.GLSL;
  }

  public prepareDefines(defines: TerrainBiomeDefines, _scene: Scene, mesh: AbstractMesh): void {
    defines.TERRAIN_BIOME = true;
    defines.TERRAIN_VOLUME = !!(
      mesh.metadata?.volumetricTerrain || mesh.metadata?.excavationDetail
    );
    finishTerrainLightDefines(defines);
  }

  public getAttributes(attributes: string[], _scene: Scene, mesh: AbstractMesh): void {
    if (mesh.metadata?.volumetricTerrain || mesh.metadata?.excavationDetail)
      attributes.push('tbCutDepth', 'tbOreWeights', 'tbOcclusion', 'tbSurfacePosition');
  }

  public getUniforms() {
    return {
      ubo: [
        { name: 'tbHeightScale', size: 1, type: 'float' },
        { name: 'tbChunkSize', size: 1, type: 'float' },
        { name: 'tbUvTileScale', size: 1, type: 'float' },
        { name: 'tbSplatSize', size: 1, type: 'float' },
        { name: 'tbSectorOffset', size: 3, type: 'vec3' },
        { name: 'tbHorizon', size: 3, type: 'vec3' },
        { name: 'tbSun', size: 3, type: 'vec3' },
        { name: 'tbSkyFrame', size: 4, type: 'vec4' },
        { name: 'tbZenith', size: 4, type: 'vec4' },
        ...tracks.map((name) => ({ name, size: 4, type: 'vec4' })),
        { name: 'tbView', size: 4, type: 'vec4' },
        { name: 'tbNoiseOffset', size: 3, type: 'vec3' },
      ],
      vertex: `
        uniform float tbChunkSize;
        uniform vec3 tbSectorOffset;
        uniform vec3 tbNoiseOffset;
      `,
      fragment: `
        uniform vec3 tbHorizon, tbSun;
        uniform vec4 tbZenith, tbView, tbSkyFrame;
        ${tracks.map((name) => 'uniform vec4 ' + name + ';').join('\n')}
        uniform float tbHeightScale;
        uniform float tbUvTileScale;
        uniform float tbSplatSize;
      `,
    };
  }

  public getSamplers(samplers: string[]): void {
    samplers.push(
      'tbRegolith',
      'tbMossTex',
      'tbBumpyTex',
      'tbFlatTex',
      'tbSteepTex',
      'tbRockyTex',
      'tbSplatMap',
      'tbPolarMap',
      'tbWaterIceDetail',
      'tbCo2IceDetail'
    );
  }

  /** Mesh addresses must update even when PBR reuses a cached material/effect. */
  public hardBindForSubMesh(
    uniformBuffer: UniformBuffer,
    _scene?: Scene,
    _engine?: AbstractEngine,
    subMesh?: SubMesh
  ): void {
    const offset = subMesh?.getMesh().metadata?.nativeTerrainOffset;
    uniformBuffer.updateFloat3('tbSectorOffset', offset?.x ?? 0, offset?.y ?? 0, offset?.z ?? 0);
    const position = subMesh?.getMesh().getAbsolutePosition();
    const global = position ? engineToOre(position) : { x: 0, y: 0, z: 0 };
    uniformBuffer.updateFloat3(
      'tbNoiseOffset',
      global.x - (offset?.x ?? 0),
      global.y - (offset?.y ?? 0),
      global.z - (offset?.z ?? 0)
    );
  }

  public bindForSubMesh(
    uniformBuffer: UniformBuffer,
    _scene?: Scene,
    _engine?: AbstractEngine,
    subMesh?: SubMesh
  ): void {
    if (_scene) {
      const sky = _scene.metadata?.skyProjection;
      const horizon = sky?.horizon ?? _scene.clearColor;
      const zenith = _scene.metadata?.zenith ?? horizon;
      const player =
        globalThis.camera?.meshHead?.getAbsolutePosition() ?? _scene.activeCamera?.globalPosition;
      uniformBuffer.updateFloat3('tbHorizon', horizon.r, horizon.g, horizon.b);
      const sun = sky?.sun ?? _scene.metadata?.toSun;
      bindSkyRotation(uniformBuffer, 'tbSkyFrame', sky?.sceneToSky);
      uniformBuffer.updateFloat3('tbSun', sun?.x ?? -sunDirection.x, sun?.y ?? -sunDirection.y, sun?.z ?? -sunDirection.z);
      uniformBuffer.updateFloat4(
        'tbZenith',
        zenith.r,
        zenith.g,
        zenith.b,
        _scene.metadata?.climate?.dust ?? 0
      );
      // Keep the 80 m work area clear. The outer seam stays at the same
      // player-relative distance on every preset, even when the drone pans.
      const workRadius = _scene.activeCamera?.name === 'construction-view' ? 80 : 0;
      uniformBuffer.updateFloat4('tbView', player?.x ?? 0, player?.z ?? 0, _scene.fogEnd, workRadius);
    }
    for (let i = 0; i < tracks.length; i++) {
      const bay = this.bays[i];
      uniformBuffer.updateFloat4(
        tracks[i],
        bay?.[0] ?? 0,
        bay?.[1] ?? 0,
        bay?.[2] ?? 0,
        bay?.[3] ?? 0
      );
    }
    uniformBuffer.updateFloat('tbHeightScale', this.heightScale);
    uniformBuffer.updateFloat('tbChunkSize', this.chunkSize);
    uniformBuffer.updateFloat('tbUvTileScale', this.uvTileScale);
    uniformBuffer.updateFloat('tbSplatSize', this.splatMap.getSize().width);

    uniformBuffer.setTexture('tbRegolith', this.textures.regolith);
    uniformBuffer.setTexture('tbMossTex', this.textures.mossTex);
    uniformBuffer.setTexture('tbBumpyTex', this.textures.bumpyTex);
    uniformBuffer.setTexture('tbFlatTex', this.textures.flatTex);
    uniformBuffer.setTexture('tbSteepTex', this.textures.jointMap);
    uniformBuffer.setTexture('tbRockyTex', this.textures.rockyTex);
    uniformBuffer.setTexture('tbSplatMap', this.splatMap);
    uniformBuffer.setTexture('tbPolarMap', this.polarMap);
    uniformBuffer.setTexture('tbWaterIceDetail', this.textures.waterIceDetail);
    uniformBuffer.setTexture('tbCo2IceDetail', this.textures.co2IceDetail);
  }

  public getCustomCode(shaderType: string): { [pointName: string]: string } | null {
    if (shaderType === 'vertex') {
      return {
        CUSTOM_VERTEX_DEFINITIONS: `
          varying vec2 tbMetres;
          varying float vTerrainHeight;
          varying vec2 vTerrainUV;
          varying float vTerrainCutDepth;
          #ifdef TERRAIN_VOLUME
            attribute float tbCutDepth;
            attribute float tbOcclusion;
            varying float vTerrainOcclusion;
            attribute vec3 tbSurfacePosition;
            attribute vec2 tbOreWeights;
            varying vec2 vTerrainOreWeights;
            varying vec3 vTerrainRockPosition;
          #endif
        `,
        CUSTOM_VERTEX_MAIN_END: `
          #ifdef TERRAIN_VOLUME
          vec3 tbNativePosition=tbSurfacePosition;
          #else
          vec3 tbNativePosition=positionUpdated;
          #endif
          tbMetres = tbNativePosition.xz;
          vTerrainHeight = tbNativePosition.y;
          vTerrainUV = clamp(tbNativePosition.xz / max(tbChunkSize, 1.0), 0.0, 1.0);
          vTerrainCutDepth = 0.0;
          #ifdef TERRAIN_VOLUME
            vTerrainCutDepth = tbCutDepth;
            vTerrainOcclusion = tbOcclusion;
            vTerrainOreWeights = tbOreWeights;
            vTerrainRockPosition = tbNativePosition + tbNoiseOffset;
          #endif
        `,
      };
    }

    if (shaderType === 'fragment') {
      return {
        CUSTOM_FRAGMENT_DEFINITIONS: `
          ${marsSky}
          // Two tyre paths swept from the rear loading door. Tread and
          // raised shoulder filter out separately at low projected sizes.
          vec2 tbTracks(vec2 p,vec4 dock,float grit,float pixel) {
            if(dot(dock.zw,dock.zw)<.5) return vec2(0.);
            vec2 rel = p - dock.xy;
            float outwards = -dot(rel,dock.zw) - 5.68;
            if(outwards <= 0. || outwards >= 14.) return vec2(0.);
            float s = max(0.,outwards-2.);
            float x = dot(rel,vec2(dock.w,-dock.z));
            float bend = .052*s*s - .028*s;
            float turn = inversesqrt(1.+.0108*s*s);
            float path = abs((x-bend)*turn);
            float center = path - .864 + grit*.081;
            float fade = smoothstep(0.,1.35,outwards)*(1.-smoothstep(7.,14.,outwards));
            float stepZ = outwards+.00178*s*s*s-.104*s*sign(x-bend)*.864;
            float bars = smoothstep(.04,.65,sin(24.*stepZ + 13.*abs(center)));
            bars = mix(.5,bars,1.-smoothstep(.033,.105,pixel));
            float wheel = 1.-smoothstep(.113,.209+pixel,abs(center));
            float ridge = 1.-smoothstep(.005,.087+pixel,abs(abs(center)-.22));
            float lane = 1.-smoothstep(.91,1.64,path);
            return fade * vec2((.19+.13*bars)*wheel + .054*lane - .108*ridge,
                                .15*wheel);
          }
          varying vec2 tbMetres;
          varying float vTerrainHeight;
          varying vec2 vTerrainUV;
          varying float vTerrainCutDepth;
          uniform sampler2D tbMossTex;
          uniform sampler2D tbBumpyTex;
          uniform sampler2D tbFlatTex;
          uniform sampler2D tbSteepTex;
          uniform sampler2D tbRockyTex;
          uniform sampler2D tbSplatMap;
          uniform sampler2D tbPolarMap;
          uniform sampler2D tbWaterIceDetail;
          uniform sampler2D tbCo2IceDetail;
          uniform sampler2D tbRegolith;
          #ifdef TERRAIN_VOLUME
            varying float vTerrainOcclusion;
            varying vec3 vTerrainRockPosition;
            varying vec2 vTerrainOreWeights;
            float tbRockHash(vec3 p) {
              p = fract(p * 0.1031);
              p += dot(p, p.yzx + 33.33);
              return fract((p.x + p.y) * p.z);
            }
            float tbRockNoise(vec3 p) {
              vec3 cell = floor(p), t = fract(p);
              t = t * t * (3.0 - 2.0 * t);
              return mix(mix(mix(tbRockHash(cell), tbRockHash(cell + vec3(1,0,0)), t.x),
                             mix(tbRockHash(cell + vec3(0,1,0)), tbRockHash(cell + vec3(1,1,0)), t.x), t.y),
                         mix(mix(tbRockHash(cell + vec3(0,0,1)), tbRockHash(cell + vec3(1,0,1)), t.x),
                             mix(tbRockHash(cell + vec3(0,1,1)), tbRockHash(cell + vec3(1,1,1)), t.x), t.y), t.z);
            }
          #endif
          // Evaluated before Babylon calls reflectivityBlock. Share the result
          // instead of resampling the polar mask, splat map and both ice maps.
          float tb_roughness;
        `,
        CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
          #ifdef FOG
            // The outer belt recedes into the same dust as the sky. At playable
            // distances, keep Babylon's normal fog and climate response.
            float tb_distance = length(tbView.xy - vPositionW.xz);
            float tb_far = tbView.z > 500. ? 247. : 123.;
            float tb_start = max(tbView.w, tb_far*.53);
            if (tb_distance > tb_start) {
              vec3 sky = tbHorizon;
              vec3 direction = marsSkyRay(normalize(vPositionW.xyz-vEyePosition.xyz), tbSkyFrame);
              sky = tbView.z > 250. ? marsSky(direction, tbHorizon,tbZenith.rgb,tbSun,tbZenith.a)
                : marsLight(direction, tbHorizon,tbZenith.rgb,tbSun,tbZenith.a);
              finalColor.rgb = mix(finalColor.rgb, sky, smoothstep(tb_start,tb_far,tb_distance));
            }
          #endif
        `,
        CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
          metallicRoughness.g = tb_roughness;
        `,
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
          // Low-light adaptation preserves slope, texture and cavity detail
          // for navigation at night without turning the solar light back on.
          float tb_night = 1. - smoothstep(-.12, .14, tbSun.y);
          finalAmbient += tb_night * vec3(.10,.22,.47) * surfaceAlbedo *
            (.60 + .4 * max(0.,dot(marsSkyRay(normalW, tbSkyFrame), normalize(vec3(.3,.8,-.5)))));
          finalAmbient *= tb_ao;
          #if defined(REFLECTION) && !defined(UNLIT)
            finalIrradiance *= tb_ao;
            finalRadianceScaled *= tb_ao;
          #endif
        `,
        CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
          float tb_normHeight = clamp(vTerrainHeight / max(tbHeightScale, 1.0), 0.0, 1.0);
          // Geometric slope chooses the biome; micro-normal detail only affects lighting.
          float tb_slope = 1.0 - clamp(abs(normalize(vNormalW).y), 0.0, 1.0);

          float tb_cut = smoothstep(0.04, 0.28, vTerrainCutDepth);
          vec3 tb_caveRelief = vec3(0.0);
          float tb_caveNoise = 0.5;
          vec2 tb_uvDetail = vTerrainUV * tbUvTileScale;
          vec4 tb_mask = texture2D(tbPolarMap, (vTerrainUV * ${POLAR_MASK_SIZE - 1}.0 + 0.5) / ${POLAR_MASK_SIZE}.0);
          float tb_drift = tb_mask.a - 0.5;
          vec2 tb_grainWarp = vec2(-0.23, 0.36) * tb_drift;
          vec4 tb_grain = texture2D(tbRegolith, tb_uvDetail + tb_grainWarp);
          // Blend into side projections only on cliffs. A single tilted
          // projection collapses to lines where it becomes edge-on.
          if (tb_slope > .27 && tb_cut < 1.) {
            float tb_high = vTerrainHeight * .125;
            vec2 tb_side = vNormalW.xz * vNormalW.xz;
            vec4 tb_sideX = texture2D(tbRegolith, vec2(tb_high, tb_uvDetail.y) + tb_grainWarp);
            vec4 tb_sideZ = texture2D(tbRegolith, vec2(tb_uvDetail.x, tb_high) + tb_grainWarp);
            vec4 tb_flank = mix(tb_sideZ, tb_sideX, tb_side.x / max(.0001,tb_side.x + tb_side.y));
            tb_grain = mix(tb_grain, tb_flank, smoothstep(.27, .76, tb_slope));
          }
          // Break up texture repetition without a second fetch per biome.
          vec2 tb_weathered = tb_uvDetail + vec2(0.50, -0.33) * tb_drift;
          vec3 tb_mossCol = texture2D(tbMossTex, tb_weathered).rgb;
          // Two scan scales, both continuous across 128 m tile boundaries.
          // Gravel collects in deflation hollows. Dust softens the exposed flats.
          vec2 tb_lagUV = mat2(2.,1.,-1.,2.) * tb_uvDetail + tb_drift * 0.23;
          vec3 tb_gravel = texture2D(tbBumpyTex, tb_lagUV).rgb;
          // Integer matrix coefficients in chunk UV space avoid a seam or a
          // long row of identical stones along either cardinal direction.
          vec2 tb_sandUV = mat2(23.,-12.,12.,23.) * vTerrainUV - tb_drift * 0.38;
          vec3 tb_sand = texture2D(tbFlatTex, tb_sandUV).rgb;
          vec3 tb_fan = texture2D(tbFlatTex, mat2(4.,3.,-3.,4.)*vTerrainUV + tb_drift*0.28).rgb;
          float tb_wash = smoothstep(0.15,0.61,tb_fan.g + tb_drift * .34);
          tb_sand = mix(tb_sand, tb_fan, .36 * tb_wash);
          vec3 tb_bumpyCol = tb_gravel * vec3(1.37, 1.18, 1.04);
          vec3 tb_flatCol = tb_sand * vec3(1.18, 1.04, 0.96);
          // Two oblique, nonparallel rock projections. Integer XZ periods
          // meet exactly on the shared edge of each 128 m tile. Height offsets
          // keep the joints legible on near-vertical faces without contour bands.
          vec2 tb_jointUV = mat2(7.,4.,-4.,7.) * vTerrainUV
            + vec2(.038,-.061)*vTerrainHeight + vec2(.27,.19)*tb_drift;
          vec4 tb_joint = texture2D(tbSteepTex,tb_jointUV);
          vec2 tb_breachUV = mat2(-3.,2.,2.,3.)*vTerrainUV
            + vec2(-.026,-.014)*vTerrainHeight - vec2(.19,.35)*tb_drift;
          vec4 tb_breach = texture2D(tbSteepTex,tb_breachUV);
          float tb_block = mix(tb_joint.b, tb_breach.b, .42) - .5;
          vec3 tb_steepCol = vec3(.58,.37,.24) * (1. + tb_block * 1.32 + .22*tb_drift);
          vec3 tb_rockyCol = texture2D(tbRockyTex, tb_uvDetail + tb_drift*.32 + vec2(-.043,.036)*vTerrainHeight).rgb;
          // Drift and surface wear vary the exposed powder and compacted crust.
          float tb_pack = smoothstep(.19,.83,tb_breach.b - tb_drift*.54 + tb_slope);
          vec3 tb_snowCol = mix(vec3(.95,.958,.965),vec3(.70,.788,.84),tb_pack)
            * (.94+.12*tb_grain.b);

          #ifdef TERRAIN_VOLUME
            // Rim/floor smoothing normals can point upward on a vertical cut.
            // Project rock on the physical face instead: XZ there collapses
            // into vertical bands. Evaluate derivatives outside the cut branch.
            vec3 tb_rockFace = cross(dFdx(vTerrainRockPosition), dFdy(vTerrainRockPosition));
            float tb_rockFaceLength2 = dot(tb_rockFace, tb_rockFace);
            tb_rockFace = tb_rockFaceLength2 > 1.e-20
              ? tb_rockFace * inversesqrt(tb_rockFaceLength2) : normalize(vNormalW);
            if (tb_cut > 0.001) {
              // World-anchored triplanar mapping avoids stretched walls and phase jumps.
              vec3 tb_weights = pow(abs(tb_rockFace), vec3(4.0));
              tb_weights /= max(dot(tb_weights, vec3(1.0)), 0.0001);
              vec3 tb_uvRock = vTerrainRockPosition * 0.125;
              vec3 tb_wallColor = texture2D(tbRockyTex, tb_uvRock.zy).rgb * tb_weights.x
                + texture2D(tbRockyTex, tb_uvRock.xz).rgb * tb_weights.y
                + texture2D(tbRockyTex, tb_uvRock.xy).rgb * tb_weights.z;
              vec4 tb_gx = texture2D(tbRegolith, tb_uvRock.zy);
              vec4 tb_gy = texture2D(tbRegolith, tb_uvRock.xz);
              vec4 tb_gz = texture2D(tbRegolith, tb_uvRock.xy);
              vec4 tb_rockGrain = tb_gx * tb_weights.x + tb_gy * tb_weights.y + tb_gz * tb_weights.z;
              tb_caveNoise = tbRockNoise(vTerrainRockPosition * 0.35);
              // Terrain4 is a dark grayscale relief image, not fresh regolith
              // albedo. Retain its triplanar detail in the existing warm native
              // mineral matrix instead of darkening that grayscale twice.
              float tb_wallValue = dot(tb_wallColor, vec3(0.2126, 0.7152, 0.0722));
              // Match the native ferric mineral palette without projecting its
              // horizontal gravel image vertically down the cave walls.
              vec3 tb_wallMatrix = mix(vec3(0.36, 0.205, 0.12), vec3(0.64, 0.40, 0.25),
                clamp(tb_wallValue * 2.2, 0.0, 1.0)) * mix(0.91, 1.09, tb_caveNoise);
              tb_rockyCol = mix(tb_rockyCol, tb_wallMatrix, tb_cut);
              tb_grain = mix(tb_grain, tb_rockGrain, tb_cut);
              vec2 tb_dx = tb_gx.rg * 2.0 - 1.0, tb_dy = tb_gy.rg * 2.0 - 1.0, tb_dz = tb_gz.rg * 2.0 - 1.0;
              tb_caveRelief = 0.65 * vec3(tb_dy.x * tb_weights.y + tb_dz.x * tb_weights.z,
                tb_dx.y * tb_weights.x + tb_dz.y * tb_weights.z, tb_dx.x * tb_weights.x + tb_dy.y * tb_weights.y);
            }
          #endif
          vec2 tb_grid = vec2(tbSplatSize);
          vec4 tb_splat = texture2D(tbSplatMap, (vTerrainUV * (tb_grid-1.)+.5)/tb_grid);
          float tb_pad = 1.0 - smoothstep(.05,.98,tb_splat.a + (tb_grain.b-.5)*.24);

          float tb_ao = (1.0 - 0.68 * tb_splat.b) * (1.0 - .32 * tb_pad * tb_pad);
          #ifdef TERRAIN_VOLUME
            tb_ao *= clamp(vTerrainOcclusion, 0.28, 1.0);
          #endif
          tb_normHeight += tb_drift * 0.09;

          // Procedural Mars biome weights driven by slope and elevation
          ${TERRAIN_BIOME_GLSL}

          float tb_totalBase = max(tb_snowW + tb_rockyW + tb_steepW + tb_bumpyW + tb_flatW, 0.0001);
          vec3 tb_blendedBase = (
            tb_flatCol * tb_flatW +
            tb_bumpyCol * tb_bumpyW +
            tb_steepCol * tb_steepW +
            tb_rockyCol * tb_rockyW +
            tb_snowCol * tb_snowW
          ) / tb_totalBase;

          // Dynamic painting layers from splatMap:
          // G = dug / exposed regolith crater, R = terraformed moss
          float tb_dugPaint = max(clamp(tb_splat.g, 0.0, 1.0), tb_cut);
          float tb_exposed = smoothstep(.025,.32,tb_slope);
          float tb_face = smoothstep(.012,.21,tb_slope)*(1.-tb_dugPaint);
          float tb_weather = tb_block + .24*(tb_fan.g-.39);
          tb_blendedBase *= 1. + tb_face * tb_weather*.66;
          // On fresh cuts the 3D field continues into cave walls and ceilings.
          float tb_strata = clamp(tb_block*2. + tb_cut*(tb_caveNoise-.5), -1.,1.);
          // Saltating fines form shallow asymmetric ribs on the sheltered sand.
          // Limit the frequency in screen space to avoid crawling at grazing angles.
          float tb_shelter = tb_flatW * (1.-tb_pad) * tb_wash * (1. - tb_dugPaint) * (1. - tb_splat.r);
          float tb_phase = dot(tb_uvDetail, vec2(11.,5.)) * 6.2831853 + 22.0 * tb_drift
            + 1.72*sin(dot(vTerrainUV,vec2(73.,-19.)*6.2831853)+8.*tb_drift);
          float tb_wind = tb_shelter * (1. - smoothstep(0.55, 2.5, fwidth(tb_phase)));
          float tb_ripple = sin(tb_phase) + 0.23 * sin(2.0 * tb_phase);
          vec3 tb_fines = vec3(0.72,0.476,0.323) * (0.96 - 0.22 * tb_drift);
          tb_blendedBase = mix(tb_blendedBase, tb_fines, tb_flatW * (0.25 - 0.4 * tb_drift));
          tb_blendedBase *= .93 + .14*tb_wash + 0.046 * tb_wind * tb_ripple;
          tb_blendedBase = mix(tb_blendedBase, tb_sand * vec3(.97,.94,.92),
            .57*tb_pad*(1.-tb_exposed));
          vec3 tb_dugColor = tb_rockyCol * mix(0.60 + 0.08 * tb_strata,
            0.92 + 0.06 * tb_strata, tb_cut);
          #ifdef TERRAIN_VOLUME
            vec2 tb_ore = clamp(vTerrainOreWeights, 0.0, 1.0);
            vec3 tb_ironOre = mix(vec3(0.30,0.12,0.055),vec3(0.73,0.38,0.16),tb_caveNoise);
            vec3 tb_silicaOre = mix(vec3(0.48,0.55,0.59),vec3(0.91,0.95,0.96),tb_grain.b);
            tb_dugColor = mix(tb_dugColor,tb_ironOre,tb_ore.x);
            tb_dugColor = mix(tb_dugColor,tb_silicaOre,tb_ore.y);
          #endif
          vec3 tb_withDug = mix(tb_blendedBase, tb_dugColor, tb_dugPaint);

          float tb_mossPaint = clamp(tb_splat.r, 0.0, 1.0) * (1.0 - tb_cut);
          vec3 tb_finalSrgb = mix(tb_withDug, tb_mossCol, tb_mossPaint);
          tb_finalSrgb *= (1.0 + tb_drift * 0.26 + (tb_grain.b - 0.5) * 0.34);
          tb_roughness = clamp(tb_grain.a - 0.09 * tb_rockyW - 0.05 * tb_dugPaint + 0.06 * tb_mossPaint, 0.46, 1.0);
          tb_roughness = mix(tb_roughness, max(0.88, tb_roughness), tb_cut);
          tb_roughness = mix(tb_roughness, tb_joint.a, tb_face * .68);
          tb_roughness = mix(tb_roughness, .94-.22*tb_pack, tb_snowW*(1.-tb_dugPaint)*(1.-tb_mossPaint));
          vec2 tb_gradient = (tb_grain.rg * 2.0 - 1.0) * (0.52 + 0.35 * tb_dugPaint);
          tb_gradient += vec2(0.114, 0.055) * tb_wind * (cos(tb_phase) + 0.46 * cos(tb_phase * 2.0));
          vec2 tb_ice = vec2(tb_mask.r * (1.0 - tb_mask.g), tb_mask.g) * (1.0 - max(tb_dugPaint, tb_mossPaint));
          float tb_iceCoverage = tb_ice.x + tb_ice.y;
          if (tb_iceCoverage > 0.001) {
            vec4 tb_waterDetail = texture2D(tbWaterIceDetail, tb_uvDetail);
            vec4 tb_co2Detail = texture2D(tbCo2IceDetail, tb_uvDetail);
            float tb_dust = tb_mask.b;
            tb_roughness = tb_roughness * (1.0 - tb_iceCoverage) + dot(tb_ice, vec2(tb_waterDetail.a, tb_co2Detail.a));
            vec3 tb_waterColor = mix(vec3(0.38, 0.59, 0.65), vec3(0.84, 0.92, 0.94), tb_waterDetail.b);
            vec3 tb_co2Color = mix(vec3(0.71, 0.74, 0.66), vec3(0.97, 0.975, 0.94), tb_co2Detail.b);
            vec3 tb_iceColor = (tb_waterColor * tb_ice.x + tb_co2Color * tb_ice.y) / tb_iceCoverage;
            // Wind-packed ice retains its blue, exposed veins. Fresh powder
            // gathers on sheltered facets above the darker, denser ice.
            float tb_frost = (1.0-tb_pack) * (1.0-tb_dust) * .58;
            tb_iceColor = mix(tb_iceColor, tb_snowCol, tb_frost);
            tb_roughness = mix(tb_roughness, .93, tb_frost*tb_iceCoverage);
            tb_iceColor = mix(tb_iceColor, vec3(0.60, 0.43, 0.30), tb_dust * 0.55);
            tb_finalSrgb = mix(tb_finalSrgb, tb_iceColor, tb_iceCoverage);
            tb_gradient = tb_gradient * (1.0 - tb_iceCoverage)
              + 0.4 * ((tb_waterDetail.rg * 2.0 - 1.0) * tb_ice.x + (tb_co2Detail.rg * 2.0 - 1.0) * tb_ice.y);
          }
          vec2 tb_rutted = vec2(0.);
          float tb_pixel = length(fwidth(tbMetres));
          if(tb_pixel < .33) {
            ${tracks.map((name) => 'tb_rutted += tbTracks(tbMetres,' + name + ',tb_grain.b-.5,tb_pixel);').join('\n')}
            tb_rutted *= (1.-smoothstep(.135,.33,tb_pixel)) * (1.-tb_dugPaint) * (1.-tb_mossPaint) * (1.-tb_iceCoverage);
            tb_finalSrgb *= 1.-min(.39,tb_rutted.x)*(.95+(.5-tb_grain.b)*1.17);
            tb_roughness -= min(.18,tb_rutted.y);
          }
          // Project the world XZ height gradient onto the local tangent plane.
          vec3 tb_relief = mix(vec3(tb_gradient.x, 0.0, tb_gradient.y), tb_caveRelief, tb_cut);
          // Pull both baked height gradients back into the rock projections.
          vec2 tb_j = tb_joint.rg*2.-1., tb_k = tb_breach.rg*2.-1.;
          tb_relief += tb_face * (1.-tb_iceCoverage) * (1.-tb_mossPaint) *
            (vec3(.37,.0,-.21)*tb_j.x + vec3(.21,.0,.37)*tb_j.y
             + vec3(-.12,-.13,.08)*tb_k.x + vec3(.08,-.07,.12)*tb_k.y
             + vec3(.0,.26*tb_j.x-.41*tb_j.y,.0));
          normalW = normalize(normalW + tb_relief - normalW * dot(normalW, tb_relief));
          // Convert sRGB JPEG samples to linear space for PBR lighting (prevents washed-out pale pink double-gamma)
          surfaceAlbedo = pow(max(tb_finalSrgb, vec3(0.0)), vec3(2.2));
        `,
      };
    }

    return null;
  }
}

export default class TerrainMaterial {
  // Rocks share the already resident cliff texture, including its mip chain.
  static cliffAlbedo(scene: Scene) {
    return sceneTextureCache.get(scene)?.steepTex;
  }

  // Share the resident snow and fissure maps with the cap outcrops.
  static polarStone(scene: Scene, co2: boolean) {
    const tiles = sceneTextureCache.get(scene);
    if (tiles)
      return { color: tiles.snowTex, detail: co2 ? tiles.co2IceDetail : tiles.waterIceDetail };
  }

  private static getOrCreateTextures(scene: Scene): TerrainTextureSet {
    const cached = sceneTextureCache.get(scene);
    if (cached) return cached;

    const loadTex = (path: string, uScale = 1, vScale = 1): Texture => {
      const tex = new Texture(path, scene, false, true, Texture.TRILINEAR_SAMPLINGMODE);
      tex.wrapU = Texture.WRAP_ADDRESSMODE;
      tex.wrapV = Texture.WRAP_ADDRESSMODE;
      tex.uScale = uScale;
      tex.vScale = vScale;
      tex.anisotropicFilteringLevel = 4;
      tex.hasAlpha = false;
      return tex;
    };

    const set: TerrainTextureSet = {
      mossTex: loadTex(BIOME_TEXTURE_PATHS.mossTex),
      bumpyTex: loadTex(BIOME_TEXTURE_PATHS.bumpyTex),
      flatTex: loadTex(BIOME_TEXTURE_PATHS.flatTex),
      steepTex: loadTex(BIOME_TEXTURE_PATHS.steepTex),
      jointMap: RawTexture.CreateRGBATexture(
        weatheredRock(),
        ROCK_SIZE,
        ROCK_SIZE,
        scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE
      ),
      rockyTex: loadTex(BIOME_TEXTURE_PATHS.rockyTex),
      snowTex: loadTex(BIOME_TEXTURE_PATHS.snowTex),
      regolith: RawTexture.CreateRGBATexture(
        generateRegolith(),
        REGOLITH_SIZE,
        REGOLITH_SIZE,
        scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE
      ),
      waterIceDetail: RawTexture.CreateRGBATexture(
        generatePolarDetail('water_ice'),
        128,
        128,
        scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE
      ),
      co2IceDetail: RawTexture.CreateRGBATexture(
        generatePolarDetail('frozen_co2'),
        128,
        128,
        scene,
        true,
        false,
        Texture.TRILINEAR_SAMPLINGMODE
      ),
    };
    for (const texture of [set.regolith, set.jointMap, set.waterIceDetail, set.co2IceDetail]) {
      texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE;
      texture.gammaSpace = false;
    }

    sceneTextureCache.set(scene, set);
    return set;
  }

  /**
   * Creates a PBRMaterial with the TerrainBiomePlugin, normal-mapped micro-detail,
   * and a per-chunk RGBA splat map for dynamic terrain painting (moss & dug regolith).
   */
  public static create(
    name: string,
    scene: Scene,
    splatResolution = 64,
    chunkSize = 128,
    origin: PolarPoint = { x: 0, z: 4608 },
    spent: Record<string, number> = {},
    geographicAt?: (point: PolarPoint) => PolarPoint
  ): {
    material: PBRMaterial;
    splatMap: RawTexture;
    splatBuffer: Uint8Array;
    plugin: TerrainBiomePlugin;
    polarMap: RawTexture;
  } {
    const textures = this.getOrCreateTextures(scene);

    const splatBuffer = new Uint8Array(splatResolution * splatResolution * 4);
    for (let i = 3; i < splatBuffer.length; i += 4) {
      splatBuffer[i] = 255;
    }

    const splatMap = RawTexture.CreateRGBATexture(
      splatBuffer,
      splatResolution,
      splatResolution,
      scene,
      false,
      false,
      Texture.BILINEAR_SAMPLINGMODE,
      Engine.TEXTURETYPE_UNSIGNED_BYTE
    );
    splatMap.wrapU = Texture.CLAMP_ADDRESSMODE;
    splatMap.wrapV = Texture.CLAMP_ADDRESSMODE;
    const polarMap = RawTexture.CreateRGBATexture(
      buildPolarMask(origin, chunkSize, spent, geographicAt),
      POLAR_MASK_SIZE,
      POLAR_MASK_SIZE,
      scene,
      false,
      false,
      Texture.BILINEAR_SAMPLINGMODE
    );
    polarMap.wrapU = polarMap.wrapV = Texture.CLAMP_ADDRESSMODE;
    polarMap.gammaSpace = false;

    const material = new PBRMaterial(name, scene);
    material.metallic = 0.0;
    material.roughness = 0.95;
    material.environmentIntensity = 0.2;
    material.directIntensity = 1.15;
    material.albedoColor = Color3.White();
    material.backFaceCulling = true;

    const plugin = new TerrainBiomePlugin(material, textures, splatMap, polarMap);
    plugin.chunkSize = chunkSize;

    return { material, splatMap, splatBuffer, plugin, polarMap };
  }

  public static disposeSceneCache(scene: Scene): void {
    const cached = sceneTextureCache.get(scene);
    if (!cached) return;
    Object.values(cached).forEach((tex) => tex.dispose());
    sceneTextureCache.delete(scene);
  }
}
