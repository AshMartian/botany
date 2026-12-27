// src/tools/iconStudio.ts
import {
  Engine,
  Camera,
  CubeTexture,
  ShadowGenerator,
  ImageProcessingConfiguration,
  Scene,
  ArcRotateCamera,
  Vector3,
  Color4,
  Color3,
  HemisphericLight,
  DirectionalLight,
  GlowLayer,
  TransformNode,
  SceneLoader,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { ITEM_ICON_SPECS, ItemIconSpec } from '@/models/inventory/ItemIconRegistry';
import { createProceduralBuilding } from '@/models/building/ProceduralBuildingBuilder';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { createStudioProp } from './iconStudioModels';

declare global {
  interface Window {
    __ICON_STUDIO__?: {
      ready: boolean;
      specs: readonly ItemIconSpec[];
      renderSpec: (fileStem: string) => Promise<{ ok: boolean; error?: string }>;
    };
  }
}

async function bootStudio() {
  const canvas = document.getElementById('studio-canvas') as HTMLCanvasElement;
  const engine = new Engine(canvas, true, {
    preserveDrawingBuffer: true,
    stencil: true,
    antialias: true,
  });

  // Capture at twice the target resolution to preserve etched lines and curved edges.
  engine.setHardwareScalingLevel(0.5);
  const scene = new Scene(engine);
  setSurfaceQuality(scene, 'high');
  scene.environmentTexture = CubeTexture.CreateFromPrefilteredData(
    '/resources/graphics/textures/environment.env',
    scene
  );
  scene.environmentIntensity = 0.72;
  scene.imageProcessingConfiguration.toneMappingEnabled = true;
  scene.imageProcessingConfiguration.toneMappingType =
    ImageProcessingConfiguration.TONEMAPPING_ACES;
  // Exact pure #000000 pitch-black background matching iron.jpg, regolith.jpg, water.jpg, chest.jpg
  scene.clearColor = new Color4(0, 0, 0, 1);

  const camera = new ArcRotateCamera(
    'studioCam',
    (38 * Math.PI) / 180,
    (66 * Math.PI) / 180,
    6,
    Vector3.Zero(),
    scene
  );
  camera.minZ = 0.05;
  camera.maxZ = 200;
  camera.mode = Camera.ORTHOGRAPHIC_CAMERA;

  // 3-point studio lighting: soft fill + warm key + cool cyan rim
  const hemi = new HemisphericLight('studioHemi', new Vector3(0.2, 1, 0.3), scene);
  hemi.intensity = 0.68;
  hemi.diffuse = new Color3(0.95, 0.98, 1.0);
  hemi.groundColor = new Color3(0.28, 0.22, 0.2);

  const keyLight = new DirectionalLight(
    'studioKey',
    new Vector3(-0.72, -0.94, -0.38).normalize(),
    scene
  );
  keyLight.intensity = 3.15;
  keyLight.diffuse = new Color3(1.0, 0.95, 0.88);

  const shadows = new ShadowGenerator(1024, keyLight);
  shadows.usePercentageCloserFiltering = true;
  shadows.bias = 0.0004;
  shadows.normalBias = 0.002;
  const rimLight = new DirectionalLight('studioRim', new Vector3(0.75, -0.3, 0.7), scene);
  rimLight.intensity = 2.1;
  rimLight.diffuse = new Color3(0.55, 0.92, 1.0);

  const glow = new GlowLayer('studioGlow', scene, {
    mainTextureFixedSize: 256,
    blurKernelSize: 24,
  });
  glow.intensity = 0.36;

  let activeRoot: TransformNode | null = null;

  const disposeActive = () => {
    if (activeRoot) {
      activeRoot.dispose(false, true);
      activeRoot = null;
    }
  };

  const frameSubject = (
    root: TransformNode,
    yawDeg = 38,
    pitchDeg = 24,
    padding = 1,
    azimuthOffset = 45
  ) => {
    root.computeWorldMatrix(true);
    for (const child of root.getChildMeshes(false)) {
      child.computeWorldMatrix(true);
    }

    const { min, max } = root.getHierarchyBoundingVectors(true);
    const center = min.add(max).scale(0.5);
    const extents = max.subtract(min);
    const radius = Math.max(0.25, extents.length() * 0.5);

    // Recenter at world origin
    root.position.subtractInPlace(center);
    root.computeWorldMatrix(true);

    const alpha = ((yawDeg + azimuthOffset) * Math.PI) / 180;
    const beta = ((90 - pitchDeg) * Math.PI) / 180;
    camera.setTarget(Vector3.Zero());
    camera.alpha = alpha;
    camera.beta = beta;
    camera.radius = 3 * radius;
    keyLight.position.copyFrom(keyLight.direction).scaleInPlace(-3 * radius);
    keyLight.shadowMinZ = radius;
    keyLight.shadowMaxZ = 5 * radius;

    // Frame the projected silhouette rather than the diagonal of its 3D bounds.
    // This keeps a wafer, spool and long turbine blade readable at hotbar scale.
    const view = camera.getViewMatrix(true);
    const point = new Vector3();
    let left = Infinity,
      right = -Infinity,
      top = -Infinity,
      bottom = Infinity;
    const casters = [];
    for (const mesh of root.getChildMeshes(false)) {
      const positions = mesh.getVerticesData('position');
      if (!positions || !mesh.isVisible || !mesh.isEnabled() || !mesh.visibility) continue;
      const transform = mesh.computeWorldMatrix(true).multiply(view);
      for (let i = 0; i < positions.length; i += 3) {
        Vector3.TransformCoordinatesFromFloatsToRef(
          positions[i],
          positions[i + 1],
          positions[i + 2],
          transform,
          point
        );
        left = Math.min(left, point.x);
        right = Math.max(right, point.x);
        top = Math.max(top, point.y);
        bottom = Math.min(bottom, point.y);
      }
      mesh.receiveShadows = true;
      casters.push(mesh);
    }
    const map = shadows.getShadowMap();
    if (map) map.renderList = casters;
    const half = (Math.max(right - left, top - bottom) * Math.max(1, padding)) / 1.52;
    if (!Number.isFinite(half) || half <= 0) throw new Error('No renderable subject');
    camera.orthoLeft = (left + right) / 2 - half;
    camera.orthoRight = (left + right) / 2 + half;
    camera.orthoBottom = (bottom + top) / 2 - half;
    camera.orthoTop = (bottom + top) / 2 + half;
  };

  const waitFrames = async (count = 4) => {
    for (let i = 0; i < count; i++) {
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      scene.render();
    }
  };

  const renderSpec = async (fileStem: string): Promise<{ ok: boolean; error?: string }> => {
    const spec = ITEM_ICON_SPECS.find((s) => s.fileStem === fileStem);
    if (!spec) {
      return { ok: false, error: `Unknown icon spec: ${fileStem}` };
    }
    if (spec.source.kind === 'handcrafted') {
      return { ok: false, error: `Spec ${fileStem} is handcrafted` };
    }

    disposeActive();

    try {
      let subject: TransformNode;
      if (spec.source.kind === 'prefab') {
        const idx = spec.source.prefabPath.lastIndexOf('/');
        const rootUrl = spec.source.prefabPath.slice(0, idx + 1);
        const fileName = spec.source.prefabPath.slice(idx + 1);
        const container = await SceneLoader.LoadAssetContainerAsync(rootUrl, fileName, scene);
        const wrapper = new TransformNode(`prefab_${fileStem}`, scene);
        const entries = container.instantiateModelsToScene((n) => `${fileStem}_${n}`, false, {
          doNotInstantiate: true,
        });
        for (const node of entries.rootNodes) {
          node.parent = wrapper;
        }
        if (fileStem === 'pickaxe') {
          wrapper.rotation.set(0.2, 0.35, -0.65);
        }
        subject = wrapper;
      } else if (spec.source.kind === 'procedural-building') {
        subject = createProceduralBuilding(spec.source.preset, `studio_${fileStem}`, scene);
      } else {
        subject = createStudioProp(spec.source.propId, scene);
      }

      activeRoot = subject;
      const isKit =
        spec.source.kind === 'procedural-building' ||
        spec.itemIds.some((id) => id.endsWith('_kit'));
      frameSubject(
        subject,
        spec.source.yawDeg,
        spec.source.pitchDeg,
        spec.source.padding,
        isKit ? 25 : 45
      );
      await scene.whenReadyAsync();
      await waitFrames(3);
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  };

  window.__ICON_STUDIO__ = {
    ready: true,
    specs: ITEM_ICON_SPECS,
    renderSpec,
  };
}

void bootStudio();
