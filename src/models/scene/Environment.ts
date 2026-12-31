import {
  Constants,
  CubeTexture,
  GlowLayer,
  Matrix,
  Tools,
  Scene,
  DirectionalLight,
  ShadowGenerator,
  StandardMaterial,
  Vector3,
  AbstractMesh,
  PBRMaterial,
  type Color4,
  type Material,
} from '@babylonjs/core';

import LightPoints from '@/models/scene/LightPoints';
import { installAtmosphere } from './Atmosphere';
import { daylightLevels, focusShadows, sunDirection } from './SunShadows';

// Match the material shader when deciding which meshes can generate bloom.
// PBR modulates its map by color and intensity. Standard adds the texture.
// GlowLayer multiplies our color by that texture in the mask pass.
function bloomSignal(material: Material | null, result?: Color4) {
  if (material instanceof PBRMaterial || material instanceof StandardMaterial) {
    const c = material.emissiveColor;
    const texture = material.emissiveTexture;
    const intensity =
      (material instanceof PBRMaterial ? material.emissiveIntensity : 1) * (texture?.level ?? 1);
    const textureOnly = !!texture && material instanceof StandardMaterial;
    const peak = textureOnly ? 1 : Math.max(c.r, c.g, c.b);
    if (material.alpha > 0 && peak * intensity >= 0.18) {
      if (textureOnly) result?.set(intensity, intensity, intensity, material.alpha);
      else result?.set(c.r * intensity, c.g * intensity, c.b * intensity, material.alpha);
      return true;
    }
  }
  result?.set(0, 0, 0, material?.alpha ?? 1);
  return false;
}

export interface EnvironmentSettings {
  hdr: {
    rotation: number;
    intensity: number;
    gammaSpace: boolean;
  };
  glow: {
    mainTextureFixedSize: number;
    blurKernelSize: number;
    intensity: number;
  };
  directionalLight: { intensity: number };
  shadowGenerator: {
    mapSize: number;
    bias: number;
    filteringQuality: number;
  };
}

const environmentSettings = {
  hdr: {
    rotation: 0,
    intensity: daylightLevels.bounce,
    gammaSpace: false,
  },
  glow: {
    mainTextureFixedSize: 256,
    blurKernelSize: 8,
    intensity: 0.27,
  },
  directionalLight: { intensity: daylightLevels.direct },
  shadowGenerator: {
    mapSize: 1024,
    bias: 0.00018,
    filteringQuality: ShadowGenerator.QUALITY_MEDIUM,
  },
};

export default class Environment {
  shadowGenerator: ShadowGenerator | null;
  scene: Scene;
  settings: EnvironmentSettings;

  constructor() {
    this.scene = globalThis.scene;
    this.shadowGenerator = null;
    this.settings = environmentSettings;
  }

  setupHDR() {
    const url = import.meta.env.VUE_APP_RESOURCES_PATH + 'graphics/textures/environment.env';
    const hdrTexture = CubeTexture.CreateFromPrefilteredData(url, this.scene);
    const hdrRotation = this.settings.hdr.rotation;

    hdrTexture.setReflectionTextureMatrix(Matrix.RotationY(Tools.ToRadians(hdrRotation)));

    hdrTexture.gammaSpace = this.settings.hdr.gammaSpace;
    this.scene.environmentTexture = hdrTexture;
    this.scene.environmentIntensity = this.settings.hdr.intensity;
  }

  setupGlow() {
    // Keep the colour of hot gills and luminous leaf markings through the
    // blur instead of clipping their brightest channel before filtering.
    const caps = this.scene.getEngine().getCaps();
    const gl = new GlowLayer('glow', this.scene, {
      mainTextureType:
        caps.textureHalfFloatRender && caps.textureHalfFloatLinearFiltering
          ? Constants.TEXTURETYPE_HALF_FLOAT
          : Constants.TEXTURETYPE_UNSIGNED_BYTE,
      mainTextureFixedSize: this.settings.glow.mainTextureFixedSize,
      blurKernelSize: this.settings.glow.blurKernelSize,
    });

    gl.intensity = this.settings.glow.intensity;
    // Retain depth occluders between the eye and the furthest visible light.
    // In particular, don't draw distant 128x128 terrain grids a second time for a HUD-sized glow.
    const visible: AbstractMesh[] = [];
    gl.mainTexture.getCustomRenderList = (_, meshes, count) => {
      visible.length = 0;
      const eye = this.scene.activeCamera?.globalPosition;
      if (!eye || !meshes) return visible;
      let reach = 0;
      for (let i = 0; i < count; i++) {
        const mesh = meshes[i];
        if (!bloomSignal(mesh.material) || !gl.hasMesh(mesh) || mesh.visibility <= 0) continue;
        const sphere = mesh.getBoundingInfo().boundingSphere;
        const distance = Vector3.Distance(sphere.centerWorld, eye);
        if (distance - sphere.radiusWorld > 30) continue;
        reach = Math.max(reach, Math.min(38, distance + sphere.radiusWorld));
      }
      if (!reach) return visible;
      for (let i = 0; i < count; i++) {
        const mesh = meshes[i];
        if (mesh.infiniteDistance) continue;
        const box = mesh.getBoundingInfo().boundingBox;
        const min = box.minimumWorld,
          max = box.maximumWorld;
        if (
          eye.x + reach < min.x ||
          eye.x - reach > max.x ||
          eye.z + reach < min.z ||
          eye.z - reach > max.z ||
          eye.y + reach < min.y ||
          eye.y - reach > max.y
        )
          continue;
        visible.push(mesh);
      }
      return visible;
    };
    gl.customEmissiveColorSelector = (_mesh, _subMesh, material, color) => {
      bloomSignal(material, color);
    };
  }

  setupFog() {
    installAtmosphere(this.scene);
  }

  setupLightAndShadow() {
    const lightDirection = sunDirection.clone();
    let light = this.scene.getLightById('MainDirectionLight') as DirectionalLight;

    if (!light) {
      light = new DirectionalLight('MainDirectionLight', lightDirection, this.scene);
      console.warn('Created new directional light - was missing from scene');
    } else {
      light.direction = lightDirection;
    }

    light.position = lightDirection.scale(-70);
    light.diffuse.set(1, 0.782, 0.604);
    light.specular.copyFrom(light.diffuse);
    light.intensity = this.settings.directionalLight.intensity;
    light.shadowEnabled = true;
    const shadowGenerator = new ShadowGenerator(this.settings.shadowGenerator.mapSize, light);
    focusShadows(light, shadowGenerator);
    shadowGenerator.usePercentageCloserFiltering = true;
    shadowGenerator.filteringQuality = this.settings.shadowGenerator.filteringQuality;
    shadowGenerator.bias = this.settings.shadowGenerator.bias;
    shadowGenerator.normalBias = 0.013;
    // Diffuse bounce off the plain keeps the shaded aprons legible.
    shadowGenerator.setDarkness(0.085);
    // Soften the outermost ~2.6 m of the walking map as casters leave it.
    shadowGenerator.frustumEdgeFalloff = 0.16;
    shadowGenerator.forceBackFacesOnly = false;
    // Ice vents and glass structures use alpha blending; let them cast opacity-weighted shadows.
    shadowGenerator.transparencyShadow = true;
    shadowGenerator.enableSoftTransparentShadow = true;

    // Register existing terrain chunks as shadow receivers
    this.scene.meshes.forEach((mesh) => {
      if (mesh.name.startsWith('terrain_chunk_')) {
        mesh.receiveShadows = true;
      }
    });

    // Store shadow generator for later access
    this.shadowGenerator = shadowGenerator;
    globalThis.shadowGenerator = shadowGenerator;
    globalThis.environment = this;
    globalThis.terrainMaterials = {};

    console.log('Shadow system configured with light direction:', light.direction.toString());
  }

  setupLightPoints() {
    const lightPoints = new LightPoints();
    lightPoints.setupLights();
  }

  private isColliderMeshName(name: string): boolean {
    return (
      name.startsWith('playerFoot_') ||
      name.startsWith('playerHead_') ||
      name.startsWith('characterBody_')
    );
  }

  public setupPlayerShadows() {
    if (!this.shadowGenerator) return;

    // Ensure collider/proxy box meshes are never in the shadow map (prevents square shadow)
    for (const mesh of this.scene.meshes) {
      if (this.isColliderMeshName(mesh.name)) {
        this.shadowGenerator.removeShadowCaster(mesh, false);
        mesh.receiveShadows = false;
      } else if (mesh.name.startsWith('characterRoot_')) {
        this.shadowGenerator.removeShadowCaster(mesh, false);
        mesh.receiveShadows = false;

        if (mesh.getChildMeshes) {
          for (const childMesh of mesh.getChildMeshes()) {
            if (
              this.isColliderMeshName(childMesh.name) ||
              !childMesh.isVisible ||
              childMesh.getTotalVertices() === 0
            ) {
              this.shadowGenerator.removeShadowCaster(childMesh, false);
              childMesh.receiveShadows = false;
              continue;
            }
            this.shadowGenerator.addShadowCaster(childMesh, false);
            childMesh.receiveShadows = false;
          }
        }
      } else if (mesh.name.startsWith('terrain_chunk_')) {
        mesh.receiveShadows = true;
      }
    }
  }
}
