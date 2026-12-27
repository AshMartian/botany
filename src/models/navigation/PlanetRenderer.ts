import { atlasWidth, atlasHeight, forestAtlas } from './ForestAtlas';
import type { Biosphere } from '../biology/Biosphere';
import {
  Engine,
  Scene,
  ArcRotateCamera,
  ArcRotateCameraPointersInput,
  ArcRotateCameraMouseWheelInput,
  Camera,
  Vector3,
  Color3,
  Color4,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Texture,
  RawTexture,
  HemisphericLight,
  DirectionalLight,
  VertexData,
  PointerEventTypes,
  ShaderMaterial,
  type AbstractEngine,
} from '@babylonjs/core';
import performanceService from '@/services/PerformanceService';
import WorldManager from '@/models/terrain/WorldManager';
import { bindQuality } from '@/models/performance/ApplyQuality';
import { fromGlobe, toGlobe, type MapPoint } from './AtlasCoordinates';
import {
  globeFootprint,
  globeRadiusForSpan,
  GLOBE_RADIUS,
  ATLAS_POLE_LIMIT,
  atlasViewCenter,
  type AtlasView,
} from './AtlasViewScale';

export interface PlanetSite {
  id: string;
  position: MapPoint;
}

export function createAtlasScene(engine: AbstractEngine): Scene {
  const scene = new Scene(engine);
  // Sphere U increases clockwise in Babylon's left-handed world. Viewed from
  // outside, a right-handed camera keeps east on screen-right like the survey.
  scene.useRightHandedSystem = true;
  return scene;
}

/** Preserve finger-scale ratios in ground altitude, not distance from the planet center. */
export class AtlasPointersInput extends ArcRotateCameraPointersInput {
  constructor(private readonly cancelWheel: () => void = () => undefined) {
    super();
  }
  protected override _computePinchZoom(previousSquared: number, currentSquared: number): void {
    if (!(previousSquared > 0) || !(currentSquared > 0)) return;
    this.cancelWheel();
    const minimum = Math.max(
      0.00001,
      (this.camera.lowerRadiusLimit ?? GLOBE_RADIUS + 0.00001) - GLOBE_RADIUS
    );
    const maximum = (this.camera.upperRadiusLimit ?? 16) - GLOBE_RADIUS;
    const altitude = Math.max(minimum, this.camera.radius - GLOBE_RADIUS);
    this.camera.movement.resetZoomVelocity();
    this.camera.inertialRadiusOffset = 0;
    this.camera.radius =
      GLOBE_RADIUS +
      Math.max(minimum, Math.min(maximum, altitude * Math.sqrt(previousSquared / currentSquared)));
  }
}
/** A bounded exponential wheel target reaches95% in roughly120ms, without radius-based inertia. */
export class AtlasAltitudeZoom {
  private target: number | null = null;
  private previous = performance.now();
  private disposed = false;
  private readonly observer;
  constructor(private readonly camera: ArcRotateCamera) {
    this.observer = camera.getScene().onBeforeRenderObservable.add(() => {
      const now = performance.now(),
        elapsed = Math.max(0, now - this.previous);
      this.previous = now;
      if (this.target === null || this.disposed) return;
      const altitude = Math.max(0.00001, camera.radius - GLOBE_RADIUS);
      const next = altitude + (this.target - altitude) * (1 - Math.exp(-elapsed / 40));
      camera.radius = GLOBE_RADIUS + next;
      if (Math.abs(this.target - next) < Math.max(1e-9, this.target * 1e-8)) {
        camera.radius = GLOBE_RADIUS + this.target;
        this.target = null;
      }
    });
  }
  wheel(delta: number): void {
    if (this.disposed || !Number.isFinite(delta)) return;
    const minimum = Math.max(
      0.00001,
      (this.camera.lowerRadiusLimit ?? GLOBE_RADIUS + 0.00001) - GLOBE_RADIUS
    );
    const maximum = (this.camera.upperRadiusLimit ?? 16) - GLOBE_RADIUS;
    const base = this.target ?? Math.max(minimum, this.camera.radius - GLOBE_RADIUS);
    this.target = Math.max(
      minimum,
      Math.min(maximum, base * Math.exp(-Math.max(-1000, Math.min(1000, delta)) * 0.0015))
    );
    this.previous = performance.now();
    this.camera.movement.resetZoomVelocity();
    this.camera.inertialRadiusOffset = 0;
  }
  reset(): void {
    this.target = null;
    this.previous = performance.now();
  }
  dispose(): void {
    this.reset();
    this.disposed = true;
    this.camera.getScene().onBeforeRenderObservable.remove(this.observer);
  }
}

function cameraProjection(camera: ArcRotateCamera): { verticalFov: number; aspect: number } {
  const aspect = camera.getEngine().getAspectRatio(camera);
  const verticalFov =
    camera.fovMode === Camera.FOVMODE_HORIZONTAL_FIXED
      ? 2 * Math.atan(Math.tan(camera.fov / 2) / aspect)
      : camera.fov;
  return { verticalFov, aspect };
}
function freezeCamera(camera: ArcRotateCamera): void {
  camera.detachControl();
  camera.inertialRadiusOffset = 0;
  camera.inertialAlphaOffset = 0;
  camera.inertialBetaOffset = 0;
  camera.movement.resetZoomVelocity();
  camera.movement.resetRotationVelocity();
  camera.movement.resetPanVelocity();
  camera.movement.activeInput = false;
}
/** Observe actual ground scale, not a device-dependent fixed camera radius. */
export function observeSurfaceZoom(
  camera: ArcRotateCamera,
  detail: (view: AtlasView) => boolean | void,
  interactive: () => boolean = () => true
): () => void {
  let previousRadius = camera.radius;
  let armed = true;
  let pending = false;
  const scene = camera.getScene();
  const observer = scene.onAfterRenderObservable.add(() => {
    if (!interactive()) return;
    const radius = camera.radius;
    const { verticalFov, aspect } = cameraProjection(camera);
    const footprint = globeFootprint(radius, verticalFov, aspect);
    if (footprint.span >= 960) armed = true;
    if (footprint.span > 768) pending = false;
    if (
      armed &&
      footprint.span <= 768 &&
      footprint.edgeSpan <= 1024 &&
      (radius < previousRadius - 0.0001 || pending)
    ) {
      pending = detail({ point: fromGlobe(camera.position), span: footprint.span }) === false;
      if (!pending) {
        armed = false;
        freezeCamera(camera);
      }
    }
    previousRadius = radius;
  });
  return () => {
    scene.onAfterRenderObservable.remove(observer);
  };
}

/** Own scene and engine: map lighting/input never touches the live world. */
export default class PlanetRenderer {
  private engine: Engine;
  private scene: Scene;
  private camera: ArcRotateCamera;
  private globe: Mesh;
  private sites: Mesh[] = [];
  private destination: Mesh;
  private waterMaterial: ShaderMaterial;
  private waterMesh: Mesh;
  private forestLayer?: { mesh: Mesh; map: RawTexture };
  private resize = () => this.engine.resize();
  private resizeObserver: ResizeObserver;
  private render = () => this.scene.render();
  private stopZoom: () => void;
  private interactive = true;
  private visible = true;
  private markerDiameters = new Map<Mesh, number>();
  private altitudeZoom: AtlasAltitudeZoom;

  constructor(
    canvas: HTMLCanvasElement,
    select: (point: MapPoint, siteId?: string) => void,
    private readonly detail: (view?: AtlasView) => boolean | void,
    externalZoom = false
  ) {
    this.engine = new Engine(canvas, true, { stencil: true });
    this.scene = createAtlasScene(this.engine);
    performanceService.attach(this.scene, 'globe');
    bindQuality(this.scene);
    this.scene.clearColor = new Color4(0.004, 0.008, 0.02, 1);
    this.camera = new ArcRotateCamera(
      'atlasCamera',
      -Math.PI / 2,
      Math.PI / 2,
      8,
      Vector3.Zero(),
      this.scene
    );
    this.altitudeZoom = new AtlasAltitudeZoom(this.camera);
    this.camera.inputs.removeByType('ArcRotateCameraPointersInput');
    this.camera.inputs.add(new AtlasPointersInput(() => this.altitudeZoom.reset()));
    const wheel = this.camera.inputs.attached.mousewheel as ArcRotateCameraMouseWheelInput;
    wheel.customComputeDeltaFromMouseWheel = (delta) => {
      this.altitudeZoom.wheel(delta);
      return 0;
    };
    if (externalZoom) this.camera.inputs.removeByType('ArcRotateCameraMouseWheelInput');
    this.camera.minZ = 0.01;
    this.camera.lowerRadiusLimit = GLOBE_RADIUS + 0.00001;
    this.camera.lowerBetaLimit = ATLAS_POLE_LIMIT;
    this.camera.upperBetaLimit = Math.PI - ATLAS_POLE_LIMIT;
    this.camera.upperRadiusLimit = 16;
    this.camera.wheelDeltaPercentage = 0.035;
    this.camera.panningSensibility = 0;
    this.camera.useNaturalPinchZoom = true;
    this.camera.attachControl(canvas, true);
    const light = new HemisphericLight('atlasFill', Vector3.Up(), this.scene);
    light.intensity = 0.65;
    const sun = new DirectionalLight('atlasSun', new Vector3(-1, -0.2, 0.4), this.scene);
    sun.intensity = 1.3;
    sun.diffuse = Color3.FromHexString('#ffe4d0');
    this.globe = MeshBuilder.CreateSphere('atlasMars', { diameter: 5, segments: 96 }, this.scene);
    const material = new StandardMaterial('atlasMarsMaterial', this.scene);
    material.diffuseTexture = new Texture(
      '/resources/images/mars/mars_2k_color.jpg',
      this.scene,
      false,
      false
    );
    material.specularColor = new Color3(0.06, 0.04, 0.03);
    material.emissiveColor = new Color3(0.045, 0.025, 0.02);
    this.globe.material = material;
    // This uses the original 16-bit patch values, never the display JPEG's brightness.
    this.waterMesh = MeshBuilder.CreateSphere(
      'atlasWaterScenario',
      { diameter: GLOBE_RADIUS * 2, segments: 96 },
      this.scene
    );
    this.waterMesh.isPickable = false;
    this.waterMaterial = new ShaderMaterial(
      'atlasWaterMask',
      this.scene,
      {
        vertexSource:
          'precision highp float; attribute vec3 position; attribute vec2 uv; uniform mat4 worldViewProjection; varying vec2 vUV; void main(void) { vUV = uv; gl_Position = worldViewProjection * vec4(position, 1.0); }',
        fragmentSource:
          'precision highp float; varying vec2 vUV; uniform sampler2D heights; uniform float level; void main(void) { vec2 encoded = texture2D(heights, vUV).rg; float height = (encoded.r * 65280.0 + encoded.g * 255.0) / 65535.0; if (height > level) discard; gl_FragColor = vec4(0.10, 0.48, 0.69, 0.58); }',
      },
      {
        attributes: ['position', 'uv'],
        uniforms: ['worldViewProjection', 'level'],
        samplers: ['heights'],
        needAlphaBlending: true,
      }
    );
    this.waterMaterial.setTexture(
      'heights',
      new Texture(
        '/resources/images/mars/mars-height-overview.png',
        this.scene,
        true,
        false,
        Texture.NEAREST_SAMPLINGMODE
      )
    );
    this.waterMaterial.zOffset = -1;
    this.waterMaterial.setFloat('level', 0.5);
    this.waterMesh.material = this.waterMaterial;
    this.createStars();
    this.destination = this.marker('destination', 0.045, '#ffd48a');
    this.destination.setEnabled(false);
    this.scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERTAP && info.event.button === 0) {
        const pick = info.pickInfo;
        if (pick?.pickedMesh?.metadata?.siteId) {
          const marker = pick.pickedMesh;
          select(fromGlobe(marker.position), marker.metadata.siteId);
        } else if (pick?.pickedMesh === this.globe && pick.pickedPoint) {
          select(fromGlobe(pick.pickedPoint));
        }
      }
      if (
        info.type === PointerEventTypes.POINTERDOUBLETAP &&
        info.pickInfo?.pickedMesh === this.globe
      ) {
        const view = this.getGroundView();
        if (info.pickInfo.pickedPoint) view.point = fromGlobe(info.pickInfo.pickedPoint);
        if (detail(view) !== false) this.freezeView();
      }
    });
    this.stopZoom = observeSurfaceZoom(this.camera, detail, () => this.interactive);
    this.scene.onBeforeCameraRenderObservable.add(() => this.scaleMarkers());
    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(canvas);
    window.addEventListener('resize', this.resize);
    this.engine.runRenderLoop(this.render);
  }

  private marker(name: string, size: number, color: string): Mesh {
    const mesh = MeshBuilder.CreateSphere(name, { diameter: size, segments: 8 }, this.scene);
    this.markerDiameters.set(mesh, size);
    const mat = new StandardMaterial(`${name}Material`, this.scene);
    mat.emissiveColor = Color3.FromHexString(color);
    mat.disableLighting = true;
    mesh.material = mat;
    return mesh;
  }

  private createStars(): void {
    // Deterministic, distributed over a sphere, with subtle warm/cool variation.
    let seed = 771;
    const random = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    const positions: number[] = [];
    const colors: number[] = [];
    const indices: number[] = [];
    for (let i = 0; i < 2400; i++) {
      const y = random() * 2 - 1;
      const a = random() * Math.PI * 2;
      const r = Math.sqrt(1 - y * y);
      positions.push(80 * r * Math.cos(a), 80 * y, 80 * r * Math.sin(a));
      const brightness = 0.2 + random() * 0.8;
      colors.push(brightness * (0.8 + random() * 0.2), brightness * 0.9, brightness, 1);
      indices.push(i);
    }
    const stars = new Mesh('atlasStarfield', this.scene);
    const data = new VertexData();
    data.positions = positions;
    data.colors = colors;
    data.indices = indices;
    data.applyToMesh(stars);
    const mat = new StandardMaterial('atlasStarlight', this.scene);
    mat.pointsCloud = true;
    mat.pointSize = 2;
    mat.disableLighting = true;
    mat.emissiveColor = Color3.White();
    stars.material = mat;
    stars.isPickable = false;
  }

  setSites(sites: PlanetSite[], player: MapPoint | null, patches: MapPoint[]): void {
    this.sites.forEach((mesh) => {
      this.markerDiameters.delete(mesh);
      mesh.dispose(false, true);
    });
    this.sites = sites.map((site) => {
      const mesh = this.marker(`site-${site.id}`, 0.035, '#8ce8ff');
      mesh.position.copyFromFloats(...this.xyz(toGlobe(site.position, GLOBE_RADIUS + 0.0000001)));
      mesh.metadata = { siteId: site.id };
      return mesh;
    });
    if (player) {
      const mesh = this.marker('atlasPlayer', 0.05, '#ffffff');
      mesh.position.copyFromFloats(...this.xyz(toGlobe(player, GLOBE_RADIUS + 0.0000001)));
      mesh.isPickable = false;
      this.sites.push(mesh);
    }
    for (const patch of patches) {
      const mesh = this.marker('atlasMoss', 0.028, '#67dd9d');
      mesh.position.copyFromFloats(...this.xyz(toGlobe(patch, GLOBE_RADIUS + 0.0000001)));
      mesh.isPickable = false;
      this.sites.push(mesh);
    }
  }

  private xyz(point: { x: number; y: number; z: number }): [number, number, number] {
    return [point.x, point.y, point.z];
  }
  setDestination(point: MapPoint): void {
    this.destination.setEnabled(true);
    this.destination.isPickable = false;
    this.destination.position.copyFromFloats(...this.xyz(toGlobe(point, GLOBE_RADIUS + 0.0000001)));
  }
  setForest(bio?: Biosphere) {
    if (!bio?.forest) {
      this.forestLayer?.mesh.setEnabled(false);
      return;
    }
    const pixels = forestAtlas(bio);
    if (this.forestLayer) {
      this.forestLayer.mesh.setEnabled(true);
      this.forestLayer.map.update(pixels);
      return;
    }
    const mesh = MeshBuilder.CreateSphere(
      'atlasVegetation',
      { diameter: GLOBE_RADIUS * 2, segments: 96 },
      this.scene
    );
    mesh.isPickable = false;
    const map = RawTexture.CreateRGBATexture(
      pixels,
      atlasWidth,
      atlasHeight,
      this.scene,
      false,
      false,
      Texture.BILINEAR_SAMPLINGMODE
    );
    map.hasAlpha = true;
    map.wrapV = Texture.CLAMP_ADDRESSMODE;
    const material = new StandardMaterial('atlasVegetation', this.scene);
    material.diffuseTexture = map;
    material.emissiveTexture = map;
    material.emissiveColor = new Color3(0.13, 0.16, 0.12);
    material.useAlphaFromDiffuseTexture = true;
    material.specularColor = Color3.Black();
    material.zOffset = -0.5;
    mesh.alphaIndex = -1;
    mesh.material = material;
    this.forestLayer = { mesh, map };
  }
  setWaterLevel(level: number, visible: boolean): void {
    this.waterMaterial.setFloat('level', level / 512);
    this.waterMesh.setEnabled(visible);
  }
  setVisible(visible: boolean): void {
    if (this.visible === visible) return;
    this.visible = visible;
    this.engine.stopRenderLoop(this.render);
    if (visible) {
      this.engine.resize();
      this.engine.runRenderLoop(this.render);
    }
  }
  getViewCenter(): MapPoint {
    this.camera.getViewMatrix(true);
    return fromGlobe(this.camera.position);
  }
  getGroundView(): AtlasView {
    const point = this.getViewCenter();
    const { verticalFov, aspect } = cameraProjection(this.camera);
    return { point, span: globeFootprint(this.camera.radius, verticalFov, aspect).span };
  }
  getMaximumSpan(): number {
    const { verticalFov, aspect } = cameraProjection(this.camera);
    return globeFootprint(this.camera.upperRadiusLimit ?? 16, verticalFov, aspect).span;
  }
  getMinimumSpan(): number {
    const { verticalFov, aspect } = cameraProjection(this.camera);
    return globeFootprint(
      this.camera.lowerRadiusLimit ?? GLOBE_RADIUS + 0.00001,
      verticalFov,
      aspect
    ).span;
  }
  setZoomSpan(span: number): void {
    this.altitudeZoom.reset();
    const { verticalFov, aspect } = cameraProjection(this.camera);
    this.camera.radius = Math.max(
      this.camera.lowerRadiusLimit ?? GLOBE_RADIUS + 0.00001,
      Math.min(this.camera.upperRadiusLimit ?? 16, globeRadiusForSpan(span, verticalFov, aspect))
    );
    this.camera.minZ = Math.max(
      0.000001,
      Math.min(0.01, (this.camera.radius - GLOBE_RADIUS) * 0.1)
    );
  }
  cancelOrbitGesture(): void {
    freezeCamera(this.camera);
    if (this.interactive) this.camera.attachControl(this.engine.getRenderingCanvas(), true);
  }
  freezeView(): void {
    this.altitudeZoom.reset();
    this.interactive = false;
    freezeCamera(this.camera);
  }
  setGroundView(point: MapPoint, span: number): void {
    this.altitudeZoom.reset();
    if (this.interactive) this.freezeView();
    this.engine.resize();
    const { verticalFov, aspect } = cameraProjection(this.camera);
    this.camera.radius = Math.max(
      GLOBE_RADIUS + 0.00001,
      globeRadiusForSpan(span, verticalFov, aspect)
    );
    this.camera.minZ = Math.max(
      0.000001,
      Math.min(0.01, (this.camera.radius - GLOBE_RADIUS) * 0.1)
    );
    this.focus(point);
    this.camera.getViewMatrix(true);
  }
  returnToGlobe(point: MapPoint, span: number): void {
    this.setGroundView(point, span);
    this.stopZoom();
    this.interactive = true;
    this.stopZoom = observeSurfaceZoom(this.camera, this.detail, () => this.interactive);
    const canvas = this.engine.getRenderingCanvas();
    if (canvas) this.camera.attachControl(canvas, true);
  }
  projectedPick(xNorm: number, yNorm: number): { point: MapPoint; siteId?: string } | null {
    if (
      !Number.isFinite(xNorm) ||
      !Number.isFinite(yNorm) ||
      xNorm < 0 ||
      xNorm > 1 ||
      yNorm < 0 ||
      yNorm > 1
    )
      return null;
    const scale = this.engine.getHardwareScalingLevel();
    const pick = this.scene.pick(
      xNorm * this.engine.getRenderWidth() * scale,
      yNorm * this.engine.getRenderHeight() * scale,
      (mesh) => mesh === this.globe || !!mesh.metadata?.siteId,
      false,
      this.camera
    );
    if (!pick?.hit || !pick.pickedPoint) return null;
    const siteId = pick.pickedMesh?.metadata?.siteId as string | undefined;
    return {
      point: fromGlobe(siteId && pick.pickedMesh ? pick.pickedMesh.position : pick.pickedPoint),
      ...(siteId ? { siteId } : {}),
    };
  }
  private scaleMarkers(): void {
    this.camera.getViewMatrix(true);
    const { verticalFov } = cameraProjection(this.camera);
    const height =
      this.engine.getRenderingCanvas()?.clientHeight ||
      this.engine.getRenderHeight() * this.engine.getHardwareScalingLevel();
    const forward = this.camera.getForwardRay().direction;
    for (const [mesh, baseDiameter] of this.markerDiameters) {
      if (mesh.isDisposed() || !mesh.isEnabled()) continue;
      const depth = Vector3.Dot(mesh.position.subtract(this.camera.position), forward);
      const diameter =
        (2 * Math.max(0.0000001, depth) * Math.tan(verticalFov / 2) * 9) / Math.max(1, height);
      mesh.scaling.setAll(diameter / baseDiameter);
    }
  }
  focus(point: MapPoint): void {
    const center = atlasViewCenter(point);
    const p = toGlobe(center);
    this.camera.alpha = Math.atan2(p.z, p.x);
    this.camera.beta = (center.z / WorldManager.WORLD_HEIGHT) * Math.PI;
  }
  dispose(): void {
    this.altitudeZoom.dispose();
    this.stopZoom();
    window.removeEventListener('resize', this.resize);
    this.resizeObserver.disconnect();
    this.engine.stopRenderLoop();
    this.scene.dispose();
    this.markerDiameters.clear();
    this.engine.dispose();
  }
}
