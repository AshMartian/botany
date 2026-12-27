import {
  AbstractEngine,
  AbstractMesh,
  Color3,
  FresnelParameters,
  MaterialDefines,
  MaterialPluginBase,
  Mesh,
  MeshBuilder,
  MirrorTexture,
  PBRMaterial,
  Plane,
  Quaternion,
  Scene,
  StandardMaterial,
  SubMesh,
  UniformBuffer,
  Vector3,
} from '@babylonjs/core';
import { toRaw } from 'vue';
import type { QualityLevel } from '@/models/performance/QualityProfiles';

// Project converging ripples onto the ice under the pool, before fog and tone mapping.
// The ice material is shared, so bind the current vent's plane for each draw.
class VentCaustics extends MaterialPluginBase {
  enabled = false;

  constructor(
    material: PBRMaterial,
    private pools: Map<AbstractMesh, Mesh>
  ) {
    super(material, 'VentCaustics', 170, { TT_VENT_CAUSTICS: false });
    this.registerForExtraEvents = true;
    this.doNotSerialize = true;
    this._enable(true);
  }

  getClassName() {
    return 'VentCaustics';
  }

  prepareDefines(defines: MaterialDefines & { TT_VENT_CAUSTICS: boolean }) {
    defines.TT_VENT_CAUSTICS = this.enabled;
  }

  getUniforms() {
    return {
      ubo: [{ name: 'ttVent', size: 2, type: 'vec2' }],
      fragment: 'uniform vec2 ttVent;',
    };
  }

  hardBindForSubMesh(ubo: UniformBuffer, scene: Scene, _engine: AbstractEngine, sub: SubMesh) {
    if (!this.enabled) return;
    const pool = this.pools.get(toRaw(sub.getMesh()));
    const eye = scene.activeCamera?.globalPosition;
    const center = pool?.getAbsolutePosition();
    // Disable the projection where the water film itself is culled.
    const visible = center && eye && Vector3.DistanceSquared(center, eye) < poolRange * poolRange;
    ubo.updateFloat2(
      'ttVent',
      visible ? (Date.now() % 6283185) * 0.001 : 0,
      visible ? center.y : -1e9
    );
  }

  getCustomCode(stage: string): Record<string, string> {
    const varying = `
      #if defined(UV1)
        varying vec2 ttCrater;
      #endif
    `;
    if (stage === 'vertex') {
      return {
        CUSTOM_VERTEX_DEFINITIONS: varying,
        CUSTOM_VERTEX_MAIN_END: `
          #if defined(UV1)
            ttCrater = uvUpdated - vec2(0.5);
          #endif
        `,
      };
    }
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varying,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        #if defined(UV1)
          float ttDist = length(ttCrater)+.019*sin(ttCrater.x*47.)*sin(ttCrater.y*44.);
          float ttSediment = smoothstep(.264,.428,ttDist);
          surfaceAlbedo = mix(surfaceAlbedo, vec3(.225,.096,.043)*(.55+.97*surfaceAlbedo.r),ttSediment);
        #endif
      `,
      CUSTOM_FRAGMENT_UPDATE_METALLICROUGHNESS: `
        #if defined(UV1)
          metallicRoughness.g = mix(metallicRoughness.g,.93,smoothstep(.25,.39,length(ttCrater)));
        #endif
      `,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        #if defined(TT_VENT_CAUSTICS) && defined(UV1)
          float ttRadius2 = dot(ttCrater, ttCrater);
          if (ttRadius2 < 0.0256 && vPositionW.y < ttVent.y && geometricNormalW.y > 0.0) {
            vec2 ttP = ttCrater * 89.0;
            ttP += .43*sin(ttP.yx*1.64 - ttVent.x*.73) + .18*sin(ttP*2.57+ttVent.x*1.51);
            vec2 ttWarp = sin(ttP + sin(ttP.yx * 0.82 + ttVent.x) + ttVent.x * vec2(0.72, -0.49));
            float ttMesh = 1.0 - smoothstep(0.02, 0.32, abs(ttWarp.x + ttWarp.y));
            float ttEdge = 1.0 - smoothstep(0.0144, 0.0256, ttRadius2);
            finalEmissive += vec3(0.13, 0.54, 0.61) * (ttMesh + .063) * ttEdge;
          }
        #endif
      `,
    };
  }
}

// Vertex UVs stay fixed to the level film through world-origin shifts.
// Capillary waves perturb highlights, never the horizontal mirror plane.
class CapillaryWaves extends MaterialPluginBase {
  constructor(material: StandardMaterial) {
    super(material, 'CapillaryWaves', 171, {}, true, true);
    this.doNotSerialize = true;
  }
  getClassName() {
    return 'CapillaryWaves';
  }
  getUniforms() {
    return {
      ubo: [{ name: 'waveTime', size: 1, type: 'float' }],
      fragment: 'uniform float waveTime;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer) {
    buffer.updateFloat('waveTime', (performance.now() * 0.001) % (Math.PI * 20));
  }
  getCustomCode(stage: string): Record<string, string> {
    const varying = 'varying vec2 ventPoint;';
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: varying,
        CUSTOM_VERTEX_MAIN_END: 'ventPoint = positionUpdated.xy;',
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varying,
      CUSTOM_FRAGMENT_BEFORE_LIGHTS: `
        vec2 q = ventPoint;
        float radius = length(q);
        float rings = cos(74.*radius - 4.6*waveTime + 0.75*sin(dot(q,vec2(27.,14.))));
        vec2 waves = vec2(sin(dot(q,vec2(31.,23.))+2.7*waveTime),
                          cos(dot(q,vec2(18.,-44.))-3.1*waveTime));
        vec2 gradient = .046*waves + .053*rings*q/max(radius,.05);
        normalW = normalize(normalW + vec3(gradient.x,0.,gradient.y));
        diffuseColor *= .64 + .5*smoothstep(.12,.46,radius) + .11*rings;
      `,
    };
  }
}

const poolRange = 30;
function waterFilm(scene: Scene, mirror?: MirrorTexture) {
  const film = new StandardMaterial(mirror ? 'Vent reflection' : 'Vent water', scene);
  film.diffuseColor = new Color3(0.04, 0.29, 0.39);
  film.specularColor = new Color3(0.63, 0.91, 1);
  film.specularPower = 96;
  film.alpha = 0.65;
  if (!scene.getEngine().isWebGPU) new CapillaryWaves(film);
  // StandardMaterial interpolates left -> right by |N.V|^power and
  // multiplies the tint by emissiveColor (black by default).
  film.emissiveColor = new Color3(0.085, 0.275, 0.317);
  film.emissiveFresnelParameters = new FresnelParameters({
    leftColor: new Color3(0.44, 0.88, 1),
    rightColor: new Color3(0.093, 0.256, 0.291),
    power: 0.45,
  });
  if (mirror) {
    film.reflectionTexture = mirror;
    film.reflectionFresnelParameters = new FresnelParameters({
      leftColor: new Color3(0.74, 0.87, 0.92),
      rightColor: new Color3(0.055, 0.075, 0.09),
      power: 0.35,
    });
  }
  return film;
}

class VentWater {
  quality: QualityLevel = 'low';
  readonly pools = new Map<AbstractMesh, Mesh>();
  private caustics = new Map<PBRMaterial, VentCaustics>();
  private film?: StandardMaterial;
  private reflectiveFilm?: StandardMaterial;
  private mirror?: MirrorTexture;
  private selected?: Mesh;
  private mirrorEye = new Vector3(Infinity, Infinity, Infinity);
  private mirrorForward = Vector3.Zero();
  private readonly reflected: AbstractMesh[] = [];

  constructor(private scene: Scene) {}

  add(vent: Mesh, size: number) {
    const existing = this.pools.get(vent);
    if (existing) return existing;
    const ice = toRaw(vent.material);
    if (ice instanceof PBRMaterial && !this.caustics.has(ice) && !this.scene.getEngine().isWebGPU) {
      // The nearly opaque rim must occlude the film, with no separate depth pass.
      ice.forceDepthWrite = true;
      const effect = new VentCaustics(ice, this.pools);
      effect.enabled = this.quality !== 'low';
      this.caustics.set(ice, effect);
      ice.onDisposeObservable.addOnce(() => this.caustics.delete(ice));
    }
    const disc = MeshBuilder.CreateDisc(
      vent.name + '_pool',
      { radius: 0.43 * size, tessellation: 24 },
      this.scene
    );
    disc.parent = vent;
    disc.position.y = size * 0.345;
    const tilt = vent.rotationQuaternion ?? Quaternion.FromEulerVector(vent.rotation);
    disc.rotationQuaternion = tilt
      .conjugate()
      .multiply(Quaternion.FromEulerAngles(Math.PI / 2, 0, 0));
    disc.material = this.film ??= waterFilm(this.scene);
    disc.isPickable = false;
    disc.receiveShadows = true;
    vent.alphaIndex = 0;
    disc.alphaIndex = 1;
    disc.addLODLevel(poolRange, null);
    disc.setEnabled(this.quality !== 'low');
    this.pools.set(vent, disc);
    disc.onDisposeObservable.addOnce(() => {
      this.pools.delete(vent);
      if (this.selected === disc) {
        this.selected = undefined;
        this.reflected.length = 0;
      }
    });
    return disc;
  }

  setQuality(quality: QualityLevel) {
    if (quality === this.quality) return;
    this.quality = quality;
    for (const disc of this.pools.values()) disc.setEnabled(quality !== 'low');
    for (const effect of this.caustics.values()) {
      effect.enabled = quality !== 'low';
      effect.markAllDefinesAsDirty();
    }
    if (quality !== 'high') this.select(undefined);
  }

  update() {
    const camera = this.scene.activeCamera;
    if (!camera || this.quality !== 'high' || !this.pools.size) return;
    // onBeforeRender can run before Babylon updates the new camera transform.
    camera.getViewMatrix();
    camera.getProjectionMatrix();
    let best = 12 * 12;
    let nearest: Mesh | undefined;
    for (const pool of this.pools.values()) {
      const vent = pool.parent as Mesh;
      if (
        !pool.isEnabled() ||
        !pool.isVisible ||
        !vent?.isVisible ||
        !vent.visibility ||
        !(pool.layerMask & camera.layerMask)
      )
        continue;
      const center = pool.getAbsolutePosition();
      const distance = Vector3.DistanceSquared(center, camera.globalPosition);
      if (distance >= best || camera.globalPosition.y <= center.y || !camera.isInFrustum(pool))
        continue;
      best = distance;
      nearest = pool;
    }
    this.select(nearest);
    // A throttled reflection can stick to the camera during a pan. Invalidate
    // only the selected near pool while its viewpoint actually changes.
    if (nearest && this.mirror) {
      const view = camera.getViewMatrix().m;
      if (
        Vector3.DistanceSquared(camera.globalPosition, this.mirrorEye) > 0.000004 ||
        Math.abs(view[2] - this.mirrorForward.x) +
          Math.abs(view[6] - this.mirrorForward.y) +
          Math.abs(view[10] - this.mirrorForward.z) >
          0.0005
      ) {
        this.mirrorEye.copyFrom(camera.globalPosition);
        this.mirrorForward.set(view[2], view[6], view[10]);
        this.mirror.resetRefreshCounter();
      }
    }
  }

  private select(next?: Mesh) {
    if (next !== this.selected) {
      if (this.selected && this.film) this.selected.material = this.film;
      this.reflected.length = 0;
      this.selected = next;
      if (next) {
        this.mirror ??= this.createMirror();
        this.reflectiveFilm ??= waterFilm(this.scene, this.mirror);
        next.material = this.reflectiveFilm;
        this.mirror.resetRefreshCounter();
      }
    }
    if (next && this.mirror) this.mirror.mirrorPlane.d = next.getAbsolutePosition().y;
  }

  private createMirror() {
    const mirror = new MirrorTexture('Vent planar reflection', 192, this.scene, false);
    mirror.mirrorPlane = new Plane(0, -1, 0, 0);
    mirror.refreshRate = 3;
    mirror.renderParticles = false;
    mirror.renderSprites = false;
    const objects = this.reflected;
    const distance = new Float64Array(32);
    // Babylon only schedules the mirror while its one reflective material is visible.
    // Rebuild its small draw list on refresh, never during normal frame traversal.
    mirror.getCustomRenderList = () => {
      objects.length = 0;
      const center = this.selected?.getAbsolutePosition();
      if (!center) return objects;
      const mask = this.scene.activeCamera?.layerMask ?? 0;
      for (const mesh of this.scene.meshes) {
        if (
          !mesh.isVisible ||
          mesh.visibility <= 0 ||
          !mesh.isEnabled() ||
          mesh.metadata?.districtBatch ||
          mesh.metadata?.isTerrainChunk ||
          mesh.name.startsWith('terrain_chunk_') ||
          mesh.material === this.film ||
          mesh.material === this.reflectiveFilm ||
          mesh.infiniteDistance ||
          !(mesh.layerMask & mask) ||
          mesh === this.selected?.parent ||
          !mesh.getTotalVertices()
        )
          continue;
        // A tower can be right next to the pool with its centre 16 m up.
        // Measure to the nearest surface and keep a bounded, stable shortlist
        // so early-spawned props cannot crowd out the player or a nearby wall.
        const box = mesh.getBoundingInfo().boundingBox;
        const min = box.minimumWorld,
          max = box.maximumWorld;
        if (max.y <= center.y) continue;
        const x = Math.max(0, min.x - center.x, center.x - max.x);
        const y = Math.max(0, min.y - center.y);
        const z = Math.max(0, min.z - center.z, center.z - max.z);
        const d = x * x + y * y + z * z;
        if (d > 12 * 12) continue;
        let index = objects.length;
        if (index === distance.length && d >= distance[index - 1]) continue;
        if (index === distance.length) index--;
        while (index > 0 && distance[index - 1] > d) {
          objects[index] = objects[index - 1];
          distance[index] = distance[index - 1];
          index--;
        }
        objects[index] = mesh;
        distance[index] = d;
      }
      return objects;
    };
    return mirror;
  }
}

const scenes = new WeakMap<Scene, VentWater>();
function water(scene: Scene) {
  const raw = toRaw(scene);
  let state = scenes.get(raw);
  if (!state) {
    const system = new VentWater(raw);
    scenes.set(raw, system);
    raw.onBeforeRenderObservable.add(() => system.update());
    raw.onDisposeObservable.addOnce(() => scenes.delete(raw));
    state = system;
  }
  return state;
}

export function setWaterQuality(scene: Scene, quality: QualityLevel) {
  water(scene).setQuality(quality);
}

export function addVentPool(vent: Mesh, size: number) {
  return water(vent.getScene()).add(toRaw(vent), size);
}
