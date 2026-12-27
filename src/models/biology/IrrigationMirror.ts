import {
  MaterialPluginBase,
  Matrix,
  MirrorTexture,
  Plane,
  Vector3,
  type AbstractMesh,
  type Material,
  type MaterialDefines,
  type Mesh,
  type Node,
  type RenderTargetTexture,
  type Scene,
  type SmartArray,
  type UniformBuffer,
} from '@babylonjs/core';
import { getSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { toRaw } from 'vue';

interface Basin {
  floor: Mesh;
  root: Node;
  height: number;
  enabled: boolean;
  wet?: WaterFilm;
}
const systems = new WeakMap<Scene, Reflections>();

// All the pools within a forest lie on the same plane. Only the nearest
// visible floor can contribute a mirror target to Babylon's camera pass.
class Reflections {
  floors = new Set<Basin>();
  mirror?: MirrorTexture;
  selected?: Basin;
  readonly projection = Matrix.Identity();
  private observer;
  constructor(private scene: Scene) {
    this.observer = scene.onBeforeRenderObservable.add(() => this.update());
  }

  private update() {
    const scene = this.scene;
    const eye = scene.activeCamera;
    let next: Basin | undefined;
    let best = 13 * 13;
    let level = 0;
    if (eye && getSurfaceQuality(scene) === 'high') {
      eye.getViewMatrix();
      eye.getProjectionMatrix();
      for (const pool of this.floors) {
        const floor = pool.floor;
        if (
          !pool.enabled ||
          !floor.isVisible ||
          !floor.isEnabled() ||
          floor.visibility <= 0 ||
          !(floor.layerMask & eye.layerMask)
        )
          continue;
        const world = floor.computeWorldMatrix().m;
        const height = world[13] + pool.height * world[5];
        const distance = Vector3.DistanceSquared(eye.globalPosition, floor.getAbsolutePosition());
        if (distance >= best || eye.globalPosition.y <= height || !eye.isInFrustum(floor)) continue;
        next = pool;
        best = distance;
        level = height;
      }
    }
    this.select(next);
    if (this.mirror && next) this.mirror.mirrorPlane.d = level;
  }

  private select(next?: Basin) {
    if (next === this.selected) return;
    this.selected?.wet?.use(undefined);
    this.selected = next;
    if (next) {
      this.mirror ??= this.makeMirror();
      next.wet?.use(this.mirror);
      this.mirror.resetRefreshCounter();
    }
  }

  remove(floor: Basin) {
    if (this.selected === floor) this.select();
    this.floors.delete(floor);
    if (this.floors.size) return;
    this.scene.onBeforeRenderObservable.remove(this.observer);
    systems.delete(this.scene);
    this.mirror?.dispose();
  }

  private makeMirror() {
    const mirror = new MirrorTexture(
      'Forest irrigation reflection',
      { width: 320, height: 192 },
      this.scene,
      false
    );
    mirror.mirrorPlane = new Plane(0, -1, 0, 0);
    mirror.refreshRate = 4;
    mirror.renderParticles = mirror.renderSprites = false;
    const objects: AbstractMesh[] = [];
    // Capture the reflected view-projection with its image. Reprojecting the
    // surface against that matrix avoids screen-locked sliding between refreshes.
    mirror.onBeforeRenderObservable.add(() => {
      this.projection.copyFrom(this.scene.getTransformMatrix());
    });
    mirror.getCustomRenderList = () => {
      objects.length = 0;
      const mask = this.scene.activeCamera?.layerMask ?? 0;
      for (const mesh of this.selected?.root.getChildMeshes() ?? []) {
        if (
          mesh === this.selected?.floor ||
          !mesh.isVisible ||
          !mesh.isEnabled() ||
          !(mesh.layerMask & mask) ||
          mesh.visibility <= 0 ||
          !/(?:_wood|_leaf|_frond|_gold|_sap|_(?:caps|bloom|cohort|flower)_tissue)$/.test(mesh.name)
        )
          continue;
        objects.push(mesh);
        if (objects.length === 8) break;
      }
      return objects;
    };
    return mirror;
  }
}

// Blend the mirror directly into the soil, before fog and colour grading.
// No transparent surface above the ground, z-fighting or extra depth pass.
class WaterFilm extends MaterialPluginBase {
  private mirror?: MirrorTexture;
  constructor(
    material: Material,
    private reflection: Reflections
  ) {
    super(material, 'IrrigationFilm', 174, { TT_IRRIGATION: false });
    this.doNotSerialize = true;
    this.registerForExtraEvents = true;
    this._enable(true);
  }
  getClassName() {
    return 'IrrigationFilm';
  }
  use(mirror?: MirrorTexture) {
    this.mirror = mirror;
    this.markAllDefinesAsDirty();
  }
  prepareDefines(defines: MaterialDefines & { TT_IRRIGATION: boolean }) {
    defines.TT_IRRIGATION = !!this.mirror;
  }
  hasRenderTargetTextures() {
    return !!this.mirror;
  }
  fillRenderTargetTextures(targets: SmartArray<RenderTargetTexture>) {
    if (this.mirror) targets.push(this.mirror);
  }
  getSamplers(names: string[]) {
    names.push('ttForestMirror');
  }
  getUniforms() {
    return {
      ubo: [
        { name: 'ttWetView', size: 16, type: 'mat4' },
        { name: 'ttWetGamma', size: 1, type: 'float' },
      ],
      vertex: 'uniform mat4 ttWetView;',
      fragment: 'uniform float ttWetGamma;',
    };
  }
  bindForSubMesh(buffer: UniformBuffer) {
    if (!this.mirror) return;
    buffer.updateMatrix('ttWetView', this.reflection.projection);
    buffer.updateFloat('ttWetGamma', this.mirror.gammaSpace ? 1 : 0);
    buffer.setTexture('ttForestMirror', this.mirror);
  }
  getCustomCode(stage: string): Record<string, string> {
    const varying = '#ifdef TT_IRRIGATION\nvarying vec4 ttPool;\n#endif\n';
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_DEFINITIONS: varying,
        CUSTOM_VERTEX_MAIN_END: `
        #ifdef TT_IRRIGATION
          ttPool = ttWetView * worldPos;
        #endif`,
      };
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: varying + 'uniform sampler2D ttForestMirror;',
      CUSTOM_FRAGMENT_BEFORE_FOG: `
        #if defined(TT_IRRIGATION) && defined(AMBIENT) && defined(ALBEDO)
          float basin = texture2D(ambientSampler, vAmbientUV).a;
          float water = smoothstep(.44, .63, basin + .31 * (.5 - albedoTexture.a));
          if (water > .001 && ttPool.w > .0) {
            vec2 uvPool = .5 + .5 * ttPool.xy / ttPool.w + .008 * normalW.xz;
            vec2 border = min(uvPool, 1.0 - uvPool);
            water *= smoothstep(.0, .04, min(border.x, border.y));
            vec3 reflected = texture2D(ttForestMirror, uvPool).rgb;
            if (ttWetGamma > .5) reflected = toLinearSpace(reflected);
            float sheen = pow(1. - clamp(abs(viewDirectionW.y), 0., 1.), 4.);
            finalColor.rgb = mix(finalColor.rgb, reflected * vec3(.79,.88,.92),
                                 water * (.19 + .67 * sheen));
          }
        #endif`,
    };
  }
}

export function irrigationMirror(floor: Mesh, root: Node, height: number) {
  const scene = toRaw(floor.getScene());
  const pool: Basin = { floor, root, height, enabled: true };
  if (scene.getEngine().isWebGPU || !floor.material) return pool;
  const system = systems.get(scene) ?? new Reflections(scene);
  systems.set(scene, system);
  system.floors.add(pool);
  pool.wet = new WaterFilm(floor.material, system);
  floor.onDisposeObservable.addOnce(() => system.remove(pool));
  return pool;
}
