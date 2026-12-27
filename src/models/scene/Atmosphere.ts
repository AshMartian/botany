import { useColonyStore } from '@/stores/colonyStore';
import { AIR, airAt } from './Climate';
import { useProductionStore } from '@/stores/productionStore';
import { patchKey } from '@/models/biology/Wilderness';
import { DOME, MAT } from '@/models/biology/Biosphere';
import { marsSky } from './MarsSky';
import {
  Color3,
  Color4,
  ImageProcessingConfiguration,
  Material,
  MaterialPluginBase,
  MeshBuilder,
  PBRBaseMaterial,
  type MaterialDefines,
  Scene,
  ShaderMaterial,
  UniformBuffer,
  Vector3,
  Vector4,
} from '@babylonjs/core';
import { createNoise2D } from 'simplex-noise';
import alea from 'alea';
import { watch, toRaw } from 'vue';
import { MATURE_LITRES, SEEDER } from '@/models/machines/Irrigation';
import WorldManager from '@/models/terrain/WorldManager';
import { sunDirection } from './SunShadows';
import { bankIntegral, updateFogBanks } from './FogBanks';
import { usePerformanceStore } from '@/stores/performanceStore';
import { useBuildingStore } from '@/stores/buildingStore';

const front = createNoise2D(alea('mars-weather-1'));
const saturate = (v: number) => Math.min(1, Math.max(0, v));

/** Shared moving pressure fronts. Absolute Mars coordinates survive rebasing and reloading. */
export function localClimate(
  x: number,
  z: number,
  seconds: number,
  basin: number,
  green: number,
  dustFactor = 1
) {
  const phase = (seconds % 86400) * ((Math.PI * 2) / 86400);
  // Integral periods per day prevent a discontinuity at midnight UTC.
  const frontDust = saturate(
    0.45 +
      0.56 * front(x / 520 + Math.sin(phase * 23) * 3, z / 520 + Math.cos(phase * 23) * 3) +
      0.19 * front(x / 130 + Math.cos(phase * 87), z / 130 + Math.sin(phase * 87))
  );
  const dust = saturate(frontDust * dustFactor);
  const shelter = saturate(basin / 9);
  const moss = saturate(green);
  return {
    dust,
    moss,
    basin: shelter,
    density: (0.0024 + 0.0034 * dust + 0.0012 * shelter) * (1 - 0.42 * moss),
    layer: 0.35 + 0.52 * shelter + 0.27 * moss,
  };
}

// Integrate a layer of linearly falling density along each view ray. The mean of
// the positive part of a linear ramp is a trapezoid (or triangle across its top).
// Babylon interpolates the optical distance and applies exponential extinction.
class HeightFog extends MaterialPluginBase {
  private lastBuffer?: Float32Array;
  private lastSample = -1;

  constructor(
    material: PBRBaseMaterial,
    private layer: Vector3,
    private weather: { high: boolean; banks: Vector4[]; sample: number }
  ) {
    super(material, 'MarsHeightFog', 180, { TT_FOG_BANKS: false }, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'MarsHeightFog';
  }
  prepareDefines(defines: MaterialDefines & { TT_FOG_BANKS: boolean }) {
    defines.TT_FOG_BANKS = this.weather.high;
  }
  getUniforms() {
    const names = ['marsBankX', 'marsBankY', 'marsBankZ', 'marsBankWeight'];
    return {
      ubo: [
        { name: 'marsFog', size: 3, type: 'vec3' },
        ...names.map((name) => ({ name, size: 4, type: 'vec4' })),
      ],
      vertex: 'uniform vec3 marsFog;',
      fragment: names.map((name) => 'uniform vec4 ' + name + ';').join('\n'),
    };
  }
  bindForSubMesh(buffer: UniformBuffer) {
    // Weather is sampled at most every 160 ms. Skip the five uniform comparisons
    // per material between samples. New buffers and non-UBO effects need a bind.
    if (buffer.useUbo && !buffer.isDynamic()) {
      const data = buffer.getData();
      if (data && data === this.lastBuffer && this.lastSample === this.weather.sample) return;
      this.lastBuffer = data;
      this.lastSample = this.weather.sample;
    }
    buffer.updateFloat3('marsFog', this.layer.x, this.layer.y, this.layer.z);
    if (!this.weather.high) return;
    const [a, b, c, d] = this.weather.banks;
    buffer.updateFloat4('marsBankX', a.x, b.x, c.x, d.x);
    buffer.updateFloat4('marsBankY', a.y, b.y, c.y, d.y);
    buffer.updateFloat4('marsBankZ', a.z, b.z, c.z, d.z);
    buffer.updateFloat4('marsBankWeight', a.w, b.w, c.w, d.w);
  }
  getCustomCode(type: string): Record<string, string> | null {
    // Factor the extra path into Babylon's existing exponential fog mix,
    // before image processing. Per-pixel clipping works on large wall triangles.
    if (type === 'fragment')
      return {
        CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
      #if defined(FOG) && defined(TT_FOG_BANKS)
        ${bankIntegral}
        // Keep the thin layer of suspended dust between the camera and a
        // nearby facade translucent. Preserve the full bank beyond town.
        float ttRange = length(vFogDistance);
        float ttStage = smoothstep(15.0, 118.0, ttRange);
        float ttTransmission = vFogInfos.x == FOGMODE_EXP
          ? exp(-vFogInfos.w * (ttRange * mix(.41, 1., ttStage) + ttBankPath * mix(.27, 1., ttStage)))
          : CalcFogFactor();
        #define CalcFogFactor() ttTransmission
      #endif
    `,
      };
    if (type !== 'vertex') return null;
    return {
      CUSTOM_VERTEX_MAIN_END: `
      #ifdef FOG
        vec2 below = marsFog.x - vec2(vEyePosition.y, worldPos.y);
        vec2 depths = max(below, vec2(0.));
        float fraction = clamp(max(depths.x,depths.y) / max(0.001,abs(below.x-below.y)), 0., 1.);
        float opticalDepth = min(2.0, (depths.x + depths.y) * fraction * 0.5 * marsFog.y);
        vFogDistance *= 1.0 + (opticalDepth - 0.72) * marsFog.z;
      #endif
    `,
    };
  }
}

// Camera-centred background at the far depth. Match the sun to the shadow map.
function skyDome(scene: Scene) {
  const sky = MeshBuilder.CreateBox('Mars sky', { size: 2 }, scene);
  sky.infiniteDistance = true;
  sky.isPickable = false;
  sky.applyFog = false;
  const material = new ShaderMaterial(
    'Dust sky',
    scene,
    {
      vertexSource: `
      attribute vec3 position;
      varying vec3 ray;
      uniform mat4 worldViewProjection;
      void main() {
        ray = position;
        gl_Position = worldViewProjection * vec4(position,1.);
        gl_Position.z = gl_Position.w;
      }`,
      fragmentSource: `
      varying vec3 ray;
      uniform vec3 horizon, zenith, toSun;
      uniform float dust;
      ${marsSky}
      void main() {
        gl_FragColor = vec4(marsSky(normalize(ray), horizon, zenith, toSun, dust),1.);
      }`,
    },
    {
      attributes: ['position'],
      uniforms: ['worldViewProjection', 'horizon', 'zenith', 'dust', 'toSun'],
    }
  );
  material.setVector3('toSun', sunDirection.negate());
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  sky.material = material;
  return material;
}

export function installAtmosphere(
  scene: Scene,
  clockSeconds: () => number = () => Date.now() / 1000
) {
  scene = toRaw(scene);
  const processing = scene.imageProcessingConfiguration;
  processing.toneMappingType = ImageProcessingConfiguration.TONEMAPPING_ACES;
  processing.toneMappingEnabled = true;
  processing.exposure = 1.24;
  scene.fogMode = Scene.FOGMODE_EXP;
  scene.fogEnabled = true;
  scene.fogColor = new Color3(0.82, 0.59, 0.44);
  scene.fogDensity = 0.005;
  scene.clearColor = new Color4(0.82, 0.59, 0.44, 1);
  const sky = skyDome(scene);
  const layer = new Vector3(0, 0, 0);
  const zenith = new Color3();
  (scene.metadata ??= {}).zenith = zenith;
  const climate = { dust: 0, moss: 0, basin: 0 };
  scene.metadata.climate = climate;
  const performanceStore = usePerformanceStore();
  const weather = {
    high: performanceStore.quality === 'high',
    sample: 0,
    banks: Array.from({ length: 4 }, () => Vector4.Zero()),
  };
  // Also cover PBR assets imported before environment setup and metal/roughness materials.
  function attach(material: Material) {
    if (
      material instanceof PBRBaseMaterial &&
      toRaw(material.getScene()) === scene &&
      !material.pluginManager?.getPlugin('MarsHeightFog')
    )
      new HeightFog(material, layer, weather);
  }
  for (const material of scene.materials) attach(material);
  const observer = Material.OnEventObservable.add(attach, 1 /* MaterialPluginEvent.Created */);
  const buildings = useBuildingStore();
  const production = useProductionStore();
  const colony = useColonyStore();
  let next = 0;
  const stop = watch(
    () => performanceStore.quality === 'high',
    (high) => {
      weather.high = high;
      next = 0;
      for (const material of scene.materials)
        material.pluginManager?.getPlugin('MarsHeightFog')?.markAllDefinesAsDirty();
    },
    { flush: 'sync' }
  );
  scene.onDisposeObservable.addOnce(() => {
    stop();
    Material.OnEventObservable.remove(observer);
  });
  scene.onBeforeRenderObservable.add(() => {
    const now = performance.now();
    const camera = scene.activeCamera;
    if (!camera || now < next) return;
    next = now + (weather.high ? 160 : 350);
    const seconds = clockSeconds();
    const eye = camera.parent ? camera.globalPosition : camera.position;
    const { x, y, z } = eye;
    const global = WorldManager.toGlobal(eye);
    const originX = global.x - x,
      originZ = global.z - z;
    const terrain = window.terrainManager;
    const height = (px: number, pz: number) => terrain?.sampleHeightAtEngine(px, pz)?.y;
    const ground = height(x, z) ?? y - 2;
    const basin =
      ((height(x + 24, z) ?? ground) +
        (height(x - 24, z) ?? ground) +
        (height(x, z + 24) ?? ground) +
        (height(x, z - 24) ?? ground)) /
        4 -
      ground;
    const sites = toRaw(buildings.placedBuildings);
    const bio = toRaw(production.data).biology;
    const vegetation = (px: number, pz: number) => {
      const cell = bio?.wild?.[patchKey({ x: px + originX, z: pz + originZ })];
      const cover = (p?: { growth: number; health?: number }) =>
        p ? p.growth * (p.health ?? 1) : 0;
      let green = 0.5 * cover(cell?.mat) + 0.5 * cover(cell?.plant);
      for (const site of sites) {
        const growth =
          site.blueprintId === SEEDER
            ? (site.irrigatedLitres ?? 0) / MATURE_LITRES
            : site.blueprintId === 'mycelium_dome_01'
              ? 0.65
              : site.blueprintId === DOME
                ? (bio?.beds[site.id]?.forest ?? 0)
                : site.blueprintId === MAT
                  ? (bio?.patches[site.id]?.quality ?? 0) * 0.42
                  : 0;
        if (!growth) continue;
        const dx = site.globalPosition
          ? px + originX - site.globalPosition.x
          : px - site.position.x;
        const dz = site.globalPosition
          ? pz + originZ - site.globalPosition.z
          : pz - site.position.z;
        green += growth * saturate(1 - (dx * dx + dz * dz) / 6400);
        if (green >= 1) return 1;
      }
      return saturate(green);
    };
    const air = airAt(toRaw(colony.data.atmosphere), global);
    scene.metadata.atmosphere = air;
    const {
      dust,
      moss,
      density,
      layer: strength,
      basin: shelter,
    } = localClimate(global.x, global.z, seconds, basin, vegetation(x, z), air.dustFactor);
    climate.dust = dust;
    climate.moss = moss;
    climate.basin = shelter;
    if (weather.high)
      updateFogBanks(weather.banks, x, z, originX, originZ, seconds, dust, height, vegetation);
    layer.set(ground + 12, 1 / 14, strength);
    weather.sample++;
    // Short streaming horizons need a denser distant veil.
    scene.fogDensity = density * Math.sqrt(800 / scene.fogEnd);
    scene.fogColor.set(
      0.9 + 0.035 * dust - 0.07 * moss,
      0.697 + 0.03 * dust + 0.01 * moss,
      0.555 - 0.04 * dust + 0.085 * moss
    );
    const horizon = new Color3(
      0.935 - 0.067 * moss,
      0.775 + 0.022 * moss,
      0.625 - 0.041 * dust + 0.12 * moss
    );

    zenith.set(
      0.537 + 0.21 * dust - 0.076 * moss,
      0.448 + 0.073 * dust + 0.015 * moss,
      0.429 + 0.081 * moss
    );
    // Use the live gas column for both the terrain seam and the sky. Dust
    // fronts keep their warm veil even in a dense, blue atmosphere.
    const column = saturate((air.pressure - 1) / (AIR.importTarget - 1));
    const blue = column * (1 - dust * 0.72);
    const tint = (color: Color3, r: number, g: number, b: number) =>
      color.set(
        color.r + (r - color.r) * blue,
        color.g + (g - color.g) * blue,
        color.b + (b - color.b) * blue
      );
    tint(scene.fogColor, 0.68, 0.789, 0.845);
    tint(horizon, 0.82, 0.887, 0.924);
    tint(zenith, 0.177, 0.456, 0.697);
    scene.clearColor.set(horizon.r, horizon.g, horizon.b, 1);
    sky.setColor3('horizon', horizon).setColor3('zenith', zenith).setFloat('dust', dust);
  });
}
