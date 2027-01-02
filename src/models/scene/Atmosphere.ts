import { useColonyStore } from '@/stores/colonyStore';
import { AIR, airAt } from './AirSample';
import { useProductionStore } from '@/stores/productionStore';
import { localCover } from '@/models/biology/ForestGrid';
import { DOME, MAT } from '@/models/biology/Biosphere';
import { marsSky } from './MarsSky';
import {
  type Camera,
  Color3,
  Color4,
  DirectionalLight,
  ImageProcessingConfiguration,
  Material,
  MaterialPluginBase,
  MeshBuilder,
  PBRBaseMaterial,
  Quaternion,
  type MaterialDefines,
  Scene,
  ShaderMaterial,
  UniformBuffer,
  Vector3,
  Vector4,
} from '@babylonjs/core';
import { climateAt } from '../MarsClimate';
import { watch, toRaw } from 'vue';
import { fieldCover } from '@/models/biology/Outdoor';
import { SEEDER } from '@/models/machines/Irrigation';
import WorldManager from '@/models/terrain/WorldManager';
import type { PlanetPoint, TerrainChart } from '@/models/terrain/PlanetTopology';
import { localSun, daylightLevels } from './SunShadows';
import { bankIntegral, updateFogBanks } from './FogBanks';
import { usePerformanceStore } from '@/stores/performanceStore';
import { useBuildingStore } from '@/stores/buildingStore';

const saturate = (v: number) => Math.min(1, Math.max(0, v));

interface SkyObserver {
  address: PlanetPoint;
  origin: PlanetPoint;
  chart: TerrainChart;
  sceneToSky: Quaternion;
}
type SetObserver = (camera: Camera, observer?: SkyObserver) => void;
const observers = new WeakMap<Scene, SetObserver>();

/** A flight camera sees the sky from the ship's subpoint. No observer is
 * installed on the walking camera or on previews in another scene. */
export const setSkyObserver: SetObserver = (camera, observer) => {
  observers.get(toRaw(camera.getScene()))?.(toRaw(camera), observer);
};

// Shared weather already includes terraforming. Basin depth and vegetation
// modify visibility locally without changing energy production.
export function localClimate(dust: number, basin: number, green: number) {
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

// Limit optical depth along the drone's sightline to the working plane.
// d / (1 + d / 0.32) keeps at least ~73% transmission through base haze,
// while retaining the weather gradient and leaving near-ground views intact.
export function constructionFogDensity(density: number, height: number, down: number) {
  // Ease out during takeoff/landing when the drone is facing the horizon.
  const descent = saturate(down / 0.35);
  const distance = (Math.max(0, height) * descent) / Math.max(0.35, down);
  return density / (1 + (density * distance) / 0.32);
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
  // In the transparent pass, draw behind the globe (-2), detail (-1) and local effects.
  sky.alphaIndex = -3;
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
      uniform vec4 sceneToSky;
      uniform float dust, simpleSky, skyOpacity;
      ${marsSky}
      void main() {
        vec3 dir = marsSkyRay(normalize(ray), sceneToSky);
        vec3 color = simpleSky > .5 ? marsLight(dir, horizon, zenith, toSun, dust) :
          marsSky(dir, horizon, zenith, toSun, dust);
        gl_FragColor = vec4(color,skyOpacity);
      }`,
    },
    {
      attributes: ['position'],
      uniforms: [
        'worldViewProjection',
        'horizon',
        'zenith',
        'dust',
        'toSun',
        'sceneToSky',
        'simpleSky',
        'skyOpacity',
      ],
    }
  );
  material.backFaceCulling = false;
  material.disableDepthWrite = true;
  // Babylon selects blending for fractional visibility. A custom shader must
  // supply its own alpha each draw, including between weather samples.
  sky.onBeforeBindObservable.add(() => material.setFloat('skyOpacity', sky.visibility));
  sky.material = material;
  return material;
}

export function installAtmosphere(
  scene: Scene,
  sample: (point: {
    x: number;
    z: number;
  }) => Pick<
    ReturnType<typeof climateAt>,
    'east' | 'north' | 'up' | 'dust' | 'windFactor'
  > = climateAt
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
  const toSun = Vector3.Zero();
  const skySun = Vector3.Zero();
  const sceneToSky = Quaternion.Identity();
  const skyToScene = Quaternion.Identity();
  // Flight may fade the scene's clear colour to space independently of haze.
  const horizon = new Color3();
  const projection = { sun: skySun, sceneToSky, horizon };
  const views = new WeakMap<Camera, SkyObserver>();
  let lastCamera: Camera | null = null;
  let lastView: SkyObserver | undefined;
  const target = Vector3.Zero();
  let lastFrame = 0;
  let light: DirectionalLight | undefined;
  scene.metadata.toSun = toSun;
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
  let aerial = false;
  let surfaceDensity = scene.fogDensity;
  let groundY = 0;
  const forward = Vector3.Zero();
  let drift = 0;
  let previous = 0;
  const stop = watch(
    () => performanceStore.quality,
    (quality) => {
      weather.high = quality === 'high';
      next = 0;
      for (const material of scene.materials)
        material.pluginManager?.getPlugin('MarsHeightFog')?.markAllDefinesAsDirty();
    },
    { flush: 'sync' }
  );
  scene.onDisposeObservable.addOnce(() => {
    stop();
    observers.delete(scene);
    Material.OnEventObservable.remove(observer);
  });
  function projectSun() {
    sceneToSky.conjugateToRef(skyToScene);
    skySun.applyRotationQuaternionToRef(skyToScene, toSun);
    if (light) toSun.scaleToRef(-1, light.direction);
  }
  function update() {
    const now = performance.now();
    const camera = scene.activeCamera;
    if (scene.isDisposed) return;
    if (!camera) {
      lastCamera = null;
      lastView = undefined;
      scene.metadata.skyProjection = undefined;
      return;
    }
    const view = views.get(camera);
    const switched =
      camera !== lastCamera ||
      view?.chart !== lastView?.chart ||
      view?.origin.x !== lastView?.origin.x ||
      view?.origin.z !== lastView?.origin.z;
    lastCamera = camera;
    lastView = view;
    if (view) sceneToSky.copyFrom(view.sceneToSky);
    else sceneToSky.set(0, 0, 0, 1);
    scene.metadata.skyProjection = view ? projection : undefined;
    // Production advances in one-second steps. Smooth the apparent motion of
    // the disc in observer coordinates, never between two tangent frames.
    if (!skySun.equals(target)) {
      const weight = 1 - Math.exp(-(now - lastFrame) / 400);
      Vector3.LerpToRef(skySun, target, weight, skySun);
      if (Vector3.DistanceSquared(skySun, target) < 1e-12) skySun.copyFrom(target);
      else skySun.normalize();
    }
    lastFrame = now;
    // A handoff refreshes local weather. Between samples the flight basis
    // can still change every frame, independently of the climate clock.
    const building = camera.name === 'construction-view';
    if (!switched && building === aerial && now < next) return projectSun();
    aerial = building;
    next = now + (weather.high ? 160 : 350);

    const eye = camera.parent ? camera.globalPosition : camera.position;
    const { x, y, z } = eye;
    const global = WorldManager.toGlobal(eye);
    const point = view?.address ?? global;
    const reading = sample(point);
    localSun(reading, point, view?.chart ?? WorldManager.terrainChart, target);
    // First frame, atlas travel and crossing the horizon should take effect immediately.
    if (switched || Vector3.DistanceSquared(skySun, target) > 0.0003 || skySun.y * target.y <= 0)
      skySun.copyFrom(target);
    const daylight = saturate((reading.up + 0.15) / 0.34);
    const twilight = 4 * daylight * (1 - daylight);
    const main = scene.getLightById('MainDirectionLight');
    if (main instanceof DirectionalLight) {
      light = main;
      light.intensity =
        daylightLevels.direct * Math.sqrt(saturate(reading.up / 0.56)) * (1 - 0.75 * reading.dust);
      light.diffuse.set(1, 0.782 - twilight * 0.13, 0.604 - twilight * 0.11);
      light.specular.copyFrom(light.diffuse);
    }
    projectSun();
    // Leave enough diffuse sky bounce to see an unpowered outpost at night.
    scene.environmentIntensity = 0.37 + daylight * (daylightLevels.bounce - 0.37);
    drift += Math.min(1, (now - previous) / 1000) * (0.12 + 1.6 * reading.windFactor);
    previous = now;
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
      let green = localCover(bio, { x: px + originX, z: pz + originZ });
      for (const site of sites) {
        const growth =
          site.blueprintId === SEEDER
            ? fieldCover(bio?.stands?.[site.id])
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
    const air = airAt(toRaw(colony.data.atmosphere), point);
    scene.metadata.atmosphere = air;
    const {
      dust,
      moss,
      density,
      layer: strength,
      basin: shelter,
    } = localClimate(reading.dust, basin, vegetation(x, z));
    climate.dust = dust;
    climate.moss = moss;
    climate.basin = shelter;
    if (weather.high)
      updateFogBanks(weather.banks, x, z, originX, originZ, drift, dust, height, vegetation);
    layer.set(ground + 12, 1 / 14, strength);
    weather.sample++;
    // Short streaming horizons need a denser distant veil.
    surfaceDensity = density * Math.sqrt(800 / scene.fogEnd);
    groundY = ground;
    if (!aerial) scene.fogDensity = surfaceDensity;
    scene.fogColor.set(
      0.9 + 0.035 * dust - 0.07 * moss,
      0.697 + 0.03 * dust + 0.01 * moss,
      0.555 - 0.04 * dust + 0.085 * moss
    );
    horizon.set(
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
    const shade = (color: Color3, nightR: number, nightG: number, nightB: number) =>
      color.set(
        nightR + daylight * (color.r - nightR),
        nightG + daylight * (color.g - nightG) - 0.09 * twilight,
        nightB + daylight * (color.b - nightB) - 0.07 * twilight
      );
    shade(scene.fogColor, 0.095, 0.112, 0.17);
    shade(horizon, 0.15 + 0.045 * dust, 0.16, 0.23);
    shade(zenith, 0.02, 0.035, 0.085);
    // Keep the latest surface horizon available when the flight camera yields.
    scene.metadata.horizon = horizon;
    scene.clearColor.set(horizon.r, horizon.g, horizon.b, 1);
    sky
      .setVector3('toSun', skySun)
      .setQuaternion('sceneToSky', sceneToSky)
      .setFloat('simpleSky', performanceStore.quality === 'low' ? 1 : 0)
      .setColor3('horizon', horizon)
      .setColor3('zenith', zenith)
      .setFloat('dust', dust);
  }
  observers.set(scene, (camera, view) => {
    if (view) views.set(camera, view);
    else views.delete(camera);
    // Flight can commit a prepared terrain frame between render callbacks.
    if (scene.activeCamera === camera) update();
  });
  scene.onActiveCameraChanged.add(() => {
    if (lastView || (scene.activeCamera && views.has(scene.activeCamera))) update();
  });
  scene.onBeforeRenderObservable.add(update);

  // Follow zoom and orbit every frame without repeating terrain or climate work.
  // At wide zoom the eye can be over unloaded terrain, so use the player's
  // elevation as a stable reference for the loaded district.
  scene.onBeforeRenderObservable.add(() => {
    const camera = scene.activeCamera;
    if (!aerial || !camera) return;
    camera.getDirectionToRef(Vector3.LeftHandedForwardReadOnly, forward);
    const base = globalThis.camera?.meshHead?.position.y ?? groundY;
    scene.fogDensity = constructionFogDensity(surfaceDensity, camera.position.y - base, -forward.y);
  });
}
