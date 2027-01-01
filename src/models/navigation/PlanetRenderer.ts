import { liveMapSurfacePalette } from './LiveMapRaster';
import type { GlobeAnnotationFrame } from './MarsLandmarkProjection';
import { GlobeSun, trackGlobeSun } from './GlobeSun';
import { globeReliefPositions } from './GlobeRelief';
import { QUALITY_PRESETS } from '@/models/performance/QualityProfiles';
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
  Matrix,
  Quaternion,
  Color3,
  Color4,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  Texture,
  RawTexture,
  HemisphericLight,
  VertexData,
  VertexBuffer,
  PointerEventTypes,
  DynamicTexture,
  type AbstractEngine,
} from '@babylonjs/core';
import {
  getLiveMapTileAdapter,
  LiveMapCapacityError,
  type LiveMapTile,
} from './LiveMapTileAdapter';
import {
  SurveyOverview,
  MapDwellRefinement,
  cachedMapRefinementPixels,
  type MapRefinementStage,
} from './SurveyOverview';
import { usePerformanceStore } from '@/stores/performanceStore';
import performanceService from '@/services/PerformanceService';
import WorldManager from '@/models/terrain/WorldManager';
import { bindQuality } from '@/models/performance/ApplyQuality';
import { createAtlasEngine } from './AtlasEngine';
import { AtlasStartupMetrics } from './AtlasStartupMetrics';
import { AtlasPaintYield } from './AtlasPaintYield';
import { retainedSurfacePixels, surfaceRetentionEvictions } from './SurfaceTileRetention';
import { mapTileInView, mapTilesOverlap, mapTilePriority } from './MapViewTiles';
import { latitudeScale } from './AtlasViewScale';
import { fromGlobe, toGlobe, type MapPoint } from './AtlasCoordinates';
import { createFlightTrajectoryLayer, type FlightMapTrajectory } from './FlightTrajectoryLayer';
import { flightTrajectoryView } from './FlightTrajectoryView';
import {
  globeFootprint,
  globeRadiusForSpan,
  GLOBE_RADIUS,
  ATLAS_POLE_LIMIT,
  atlasViewCenter,
  type AtlasView,
} from './AtlasViewScale';

// Both layers fit below the closest supported camera (radius +1e-5).
// Distinct float32-representable offsets keep markers above the terrain shell.
export const ATLAS_TILE_RADIUS = GLOBE_RADIUS + 0.000001;
export const ATLAS_MARKER_RADIUS = GLOBE_RADIUS + 0.000002;

/** CSS pixels in the globe viewport. Only the label moves off the true contact. */
export interface LandingCallout {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

export interface PlanetSite {
  id: string;
  position: MapPoint;
  footprint?: MapPoint[];
}

export interface PlanetMarkerBatch {
  mesh: Mesh;
  points: Vector3[];
  matrices: Float32Array;
}
/** A category is one mesh/material, including thousands of independently pickable sites. */
export function createPlanetMarkerBatch(
  scene: Scene,
  name: string,
  color: string,
  sites: readonly PlanetSite[],
  pickable = true
): PlanetMarkerBatch {
  const mesh = MeshBuilder.CreateSphere(name, { diameter: 1, segments: 8 }, scene);
  const material = new StandardMaterial(name + '-material', scene);
  material.emissiveColor = Color3.FromHexString(color);
  material.disableLighting = true;
  mesh.material = material;
  mesh.isPickable = pickable;
  mesh.thinInstanceEnablePicking = pickable;
  const points = sites.map((site) => {
    const p = toGlobe(site.position, ATLAS_MARKER_RADIUS);
    return new Vector3(p.x, p.y, p.z);
  });
  const matrices = new Float32Array(points.length * 16),
    matrix = new Matrix(),
    scale = new Vector3(0.008, 0.008, 0.008);
  points.forEach((point, index) => {
    Matrix.ComposeToRef(scale, Quaternion.Identity(), point, matrix);
    matrix.copyToArray(matrices, index * 16);
  });
  if (points.length) mesh.thinInstanceSetBuffer('matrix', matrices, 16, false);
  else mesh.setEnabled(false);
  mesh.metadata = {
    atlasSiteIds: sites.map((site) => site.id),
    atlasSitePoints: sites.map((site) => ({ ...site.position })),
    markerCategory: name,
  };
  return { mesh, points, matrices };
}
export function resolvePlanetSitePick(pick: {
  pickedMesh: Mesh | null;
  thinInstanceIndex?: number;
}): { point: MapPoint; siteId: string } | null {
  const metadata = pick.pickedMesh?.metadata as {
    atlasSiteIds?: string[];
    atlasSitePoints?: MapPoint[];
  } | null;
  const index = pick.thinInstanceIndex ?? -1;
  const siteId = metadata?.atlasSiteIds?.[index],
    point = metadata?.atlasSitePoints?.[index];
  return siteId && point ? { siteId, point: { ...point } } : null;
}

export function createAtlasScene(engine: AbstractEngine): Scene {
  const scene = new Scene(engine);
  // Sphere U increases clockwise in Babylon's left-handed world. Viewed from
  // outside, a right-handed camera keeps east on screen-right like the survey.
  scene.useRightHandedSystem = true;
  return scene;
}

/** StandardMaterial adds emissiveTexture to emissiveColor. Use one color sample
 * so the map's already-shaded RGB is displayed without clipping or squaring it. */
export function createAtlasMapMaterial(
  name: string,
  scene: Scene,
  texture: Texture
): StandardMaterial {
  const material = new StandardMaterial(name, scene);
  material.diffuseTexture = texture;
  material.emissiveColor = Color3.White();
  material.diffuseColor = Color3.Black();
  material.specularColor = Color3.Black();
  material.disableLighting = true;
  new GlobeSun(material);
  return material;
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
interface GlobeTerrainTile {
  x: number;
  z: number;
  lod: number;
  pixels: number;
  requestedPixels: number;
  inFlight: boolean;
  stale: boolean;
  layerKey: string;
  mesh: Mesh;
  material: StandardMaterial;
  texture: DynamicTexture;
  controller: AbortController;
  revision: number;
  acceptedAt: number;
  ready: boolean;
  hasUnavailable?: boolean;
  retryOnCapacity?: boolean;
  failedRequest?: string;
}
export default class PlanetRenderer {
  readonly ready: Promise<boolean>;
  private paintYield?: AtlasPaintYield;
  private initializing = true;
  private readonly startup = new AtlasStartupMetrics();
  private engine!: Engine;
  private scene!: Scene;
  private camera!: ArcRotateCamera;
  private globe!: Mesh;
  private sites: Mesh[] = [];
  private markerBatches = new Map<string, PlanetMarkerBatch>();
  private markerSignatures = new Map<string, string>();
  private footprints: Mesh | null = null;
  private forestLayer?: { mesh: Mesh; map: RawTexture };
  private destination!: Mesh;
  private terrainTexture!: DynamicTexture;
  private overviewFrame = 0;
  private overview!: SurveyOverview;
  private readonly tileAdapter = getLiveMapTileAdapter();
  private terrainTiles = new Map<string, GlobeTerrainTile>();
  private unsubscribeTerrain: () => void = () => undefined;
  private unsubscribeCapacity: () => void = () => undefined;
  private terrainCapacityVersion = 0;
  private readonly annotationMatrix = Matrix.Identity();
  private terrainDirty = true;
  private lastTerrainStream = 0;
  private terrainView = '';
  private paintVisible = true;
  private planningWater = false;
  private planningLevel = 256;
  private relief = false;
  private reliefSource: { width: number; height: number; heights: Float32Array } | null = null;
  private reliefBase: Float32Array | null = null;
  private reliefRequest: AbortController | null = null;
  private orbitLine: Mesh | null = null;
  private orbitShip: Mesh | null = null;
  private flightTrajectory?: ReturnType<typeof createFlightTrajectoryLayer>;
  private disposed = false;
  private refinementStage: MapRefinementStage = 'coarse';
  private refinementPixels: 64 | 128 | 256 = 64;
  private refinementView = '';
  private readonly maxPixels =
    usePerformanceStore().quality === 'low' ||
    window.matchMedia?.('(pointer: coarse)')?.matches ||
    window.innerWidth < 701
      ? 128
      : 256;
  private readonly refinement = new MapDwellRefinement((stage, pixels) => {
    this.refinementStage = stage;
    this.refinementPixels = pixels;
    this.terrainDirty = true;
    this.lastTerrainStream = 0;
  }, this.maxPixels);

  private resize = () => this.engine.resize();
  private resizeObserver!: ResizeObserver;
  private render = () => this.scene.render();
  private stopZoom: (() => void) | undefined;
  private interactive = true;
  private consumedPointer = false;
  private visible = true;
  private markerDiameters = new Map<Mesh, number>();
  private landingCallout: LandingCallout | null = null;
  private altitudeZoom!: AtlasAltitudeZoom;

  constructor(
    canvas: HTMLCanvasElement,
    select: (point: MapPoint, siteId?: string) => void,
    private readonly detail: (view?: AtlasView) => boolean | void,
    externalZoom = false,
    private onLandingCallout?: (callout: LandingCallout | null) => void
  ) {
    // Start at the selected pixel budget: avoid allocating a full-resolution back buffer
    // only to resize it immediately in bindQuality. Further resizes follow CSS quality.
    try {
      const scale = QUALITY_PRESETS[usePerformanceStore().quality].renderScale;
      this.engine = this.startup.measure('engine', () => createAtlasEngine(canvas, scale));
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
    } catch (error) {
      this.dispose();
      throw error;
    }
    try {
      this.paintYield = new AtlasPaintYield();
    } catch (error) {
      this.dispose();
      throw error;
    }
    this.ready = this.initialize(canvas, select, detail);
    // Preserve rejection for awaiters without an unhandled rejection on immediate close.
    void this.ready.catch(() => undefined);
  }

  private async initialize(
    canvas: HTMLCanvasElement,
    select: (point: MapPoint, siteId?: string) => void,
    detail: (view?: AtlasView) => boolean | void
  ): Promise<boolean> {
    try {
      if (!(await this.paintYield?.ready) || this.disposed) return false;
      this.finishInitialization(canvas, select, detail);
      this.initializing = false;
      return true;
    } catch (error) {
      this.dispose();
      throw error;
    }
  }
  private finishInitialization(
    canvas: HTMLCanvasElement,
    select: (point: MapPoint, siteId?: string) => void,
    detail: (view?: AtlasView) => boolean | void
  ): void {
    const light = new HemisphericLight('atlasFill', Vector3.Up(), this.scene);
    light.intensity = 0.65;
    trackGlobeSun(this.scene);
    this.globe = this.startup.measure('globe-mesh', () =>
      MeshBuilder.CreateSphere(
        'atlasMars',
        { diameter: 5, segments: 96, updatable: true },
        this.scene
      )
    );
    this.terrainTexture = this.startup.measure(
      'overview-texture',
      () =>
        new DynamicTexture(
          'atlas-procedural-overview',
          { width: 1152, height: 576 },
          this.scene,
          false,
          Texture.BILINEAR_SAMPLINGMODE
        )
    );
    const material = createAtlasMapMaterial('atlasMarsMaterial', this.scene, this.terrainTexture);
    this.globe.material = material;
    this.globe.metadata = {
      terrainSource: 'procedural-elevation',
      waterMode: 'none',
      overviewState: 'loading',
    };
    this.overview = new SurveyOverview(() => this.refreshOverview());
    this.unsubscribeTerrain = this.tileAdapter.subscribe((change) => {
      const halo = {
        x: change.rect.x - 2,
        z: change.rect.z - 2,
        width: change.rect.width + 4,
        height: change.rect.height + 4,
      };
      this.invalidateTerrain(change.chart === 'raster' ? halo : undefined);
    });
    this.unsubscribeCapacity =
      this.tileAdapter.onCapacityAvailable?.(() => this.terrainCapacityAvailable()) ??
      (() => undefined);
    this.refreshOverview();
    this.startup.measure('stars', () => this.createStars());
    this.destination = this.marker('destination', 0.045, '#ffd48a');
    this.destination.setEnabled(false);
    this.scene.onPointerObservable.add((info) => {
      if (info.type === PointerEventTypes.POINTERDOWN) this.consumedPointer = false;
      // The viewport owns a multi-touch pinch and consumes its pointer-ups.
      // Babylon can later synthesize a tap from the first finger on canvas blur
      // (for example when Set waypoint takes focus). Only a fresh down rearms it.
      if (
        this.consumedPointer &&
        (info.type === PointerEventTypes.POINTERTAP ||
          info.type === PointerEventTypes.POINTERDOUBLETAP)
      )
        return;
      if (info.type === PointerEventTypes.POINTERTAP && info.event.button === 0) {
        const pick = info.pickInfo;
        const site = pick
          ? resolvePlanetSitePick({
              pickedMesh: pick.pickedMesh as Mesh | null,
              thinInstanceIndex: pick.thinInstanceIndex,
            })
          : null;
        if (site) select(site.point, site.siteId);
        else if (pick?.pickedMesh === this.globe && pick.pickedPoint) {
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
    this.scene.onBeforeCameraRenderObservable.add(() => {
      this.scaleMarkers();
      this.streamTerrain();
    });
    this.resizeObserver = new ResizeObserver(this.resize);
    this.resizeObserver.observe(canvas);
    window.addEventListener('resize', this.resize);
    this.scene.onAfterRenderObservable.addOnce(() => this.startup.firstFrame());
    if (this.visible) this.engine.runRenderLoop(this.render);
  }

  /** Exaggerated surface height for site planning; detail tiles retain their exact sphere. */
  async setRelief(enabled: boolean): Promise<void> {
    this.relief = enabled;
    if (!this.globe || this.disposed) return;
    if (!this.reliefBase)
      this.reliefBase = Float32Array.from(
        this.globe.getVerticesData(VertexBuffer.PositionKind) ?? []
      );
    if (enabled && !this.reliefSource) {
      this.reliefRequest?.abort();
      const request = (this.reliefRequest = new AbortController());
      try {
        const tile = await this.tileAdapter.overview(
          { width: 288, height: 144, paint: false },
          request.signal
        );
        if (this.disposed || request.signal.aborted) return;
        this.reliefSource = {
          width: tile.width,
          height: tile.height,
          heights: tile.heights.slice(),
        };
      } catch {
        return;
      }
    }
    if (this.disposed || !this.reliefBase) return;
    const grid = this.reliefSource;
    const positions =
      this.relief && grid
        ? globeReliefPositions(this.reliefBase, grid.heights, grid.width, grid.height, GLOBE_RADIUS)
        : this.reliefBase;
    this.globe.updateVerticesData(VertexBuffer.PositionKind, positions, true);
    const normals: number[] = [];
    VertexData.ComputeNormals(positions, this.globe.getIndices() ?? [], normals);
    this.globe.updateVerticesData(VertexBuffer.NormalKind, normals);
    this.camera.lowerRadiusLimit = GLOBE_RADIUS + (this.relief ? 0.18 : 0.00001);
    const material = this.globe.material as StandardMaterial;
    material.disableLighting = !this.relief;
    material.diffuseColor = this.relief ? Color3.White() : Color3.Black();
    material.emissiveColor = this.relief ? new Color3(0.3, 0.3, 0.3) : Color3.White();
    this.globe.metadata = {
      ...this.globe.metadata,
      relief: this.relief,
      reliefSource: 'live-elevation',
      reliefExaggerated: this.relief,
    };
    for (const entry of this.terrainTiles.values())
      entry.mesh.setEnabled(!this.relief && entry.ready);
    this.terrainDirty = true;
    this.paintOverview();
  }
  setLandingOrbit(enabled: boolean): void {
    this.orbitLine?.dispose();
    this.orbitLine = null;
    this.orbitShip?.dispose();
    this.orbitShip = null;
    if (!enabled || !this.scene || this.disposed) return;
    const points = Array.from({ length: 129 }, (_, i) => {
      const t = (i / 128) * Math.PI * 2;
      return new Vector3(3.05 * Math.cos(t), 1.15 * Math.sin(t), 2.82 * Math.sin(t));
    });
    const orbit = (this.orbitLine = MeshBuilder.CreateLines(
      'pioneer-arrival-orbit',
      { points },
      this.scene
    ));
    orbit.color = Color3.FromHexString('#93e9ea');
    orbit.isPickable = false;
    const dot = (this.orbitShip = MeshBuilder.CreateSphere(
      'pioneer-in-orbit',
      { diameter: 0.08, segments: 8 },
      this.scene
    ));
    const m = new StandardMaterial('pioneer-orbit-marker', this.scene);
    m.emissiveColor = Color3.FromHexString('#f4cf8e');
    m.disableLighting = true;
    dot.material = m;
    dot.isPickable = false;
    const observer = this.scene.onBeforeRenderObservable.add(() => {
      const t = performance.now() / 9000;
      if (this.orbitShip === dot)
        dot.position.set(3.05 * Math.cos(t), 1.15 * Math.sin(t), 2.82 * Math.sin(t));
      else this.scene.onBeforeRenderObservable.remove(observer);
    });
  }

  setFlightTrajectory(data: FlightMapTrajectory | null): void {
    if (this.initializing || this.disposed) return;
    if (!data && !this.flightTrajectory) return;
    this.flightTrajectory ??= createFlightTrajectoryLayer(this.scene, (mesh, diameter) =>
      this.markerDiameters.set(mesh, diameter)
    );
    this.flightTrajectory.update(data);
  }

  frameFlightTrajectory(data: FlightMapTrajectory): void {
    if (this.initializing || this.disposed) return;
    const { verticalFov, aspect } = cameraProjection(this.camera);
    const view = flightTrajectoryView(data, verticalFov, aspect, GLOBE_RADIUS);
    this.altitudeZoom.reset();
    this.camera.inertialAlphaOffset =
      this.camera.inertialBetaOffset =
      this.camera.inertialRadiusOffset =
        0;
    this.camera.upperRadiusLimit = Math.max(16, view.distance * 2);
    this.camera.maxZ = Math.max(100, view.distance + view.radius * 3);
    this.camera.setTarget(Vector3.Zero());
    this.camera.setPosition(view.position);
    this.camera.getViewMatrix(true);
  }

  private refreshOverview(): void {
    if (this.disposed || !this.overview || !this.terrainTexture || this.overviewFrame) return;
    this.overviewFrame = requestAnimationFrame(() => {
      this.overviewFrame = 0;
      if (!this.disposed) this.startup.measure('overview-upload', () => this.paintOverview());
    });
  }
  private paintReliefSnapshot(context: CanvasRenderingContext2D): void {
    const grid = this.reliefSource;
    if (!this.relief || !grid) return;
    const canvas = document.createElement('canvas');
    canvas.width = grid.width;
    canvas.height = grid.height;
    const c = canvas.getContext('2d');
    if (!c) return;
    const pixels = c.createImageData(grid.width, grid.height);
    for (let z = 0; z < grid.height; z++)
      for (let x = 0; x < grid.width; x++) {
        const i = z * grid.width + x,
          h = grid.heights[i];
        if (!Number.isFinite(h)) {
          pixels.data.set([28, 36, 44, 255], i * 4);
          continue;
        }
        const point = {
          x: ((x + 0.5) / grid.width) * WorldManager.WORLD_WIDTH,
          z: ((z + 0.5) / grid.height) * WorldManager.WORLD_HEIGHT,
        };
        const color = liveMapSurfacePalette(
          h,
          0,
          point,
          0,
          0,
          {},
          WorldManager.WORLD_WIDTH / grid.width
        );
        const flood = this.planningWater && h <= this.planningLevel;
        for (let k = 0; k < 3; k++)
          pixels.data[i * 4 + k] = flood ? color[k] * 0.35 + [35, 148, 207][k] * 0.65 : color[k];
        pixels.data[i * 4 + 3] = 255;
      }
    c.putImageData(pixels, 0, 0);
    context.drawImage(canvas, 0, 0, 1152, 576);
  }
  private paintOverview(): void {
    const context = this.terrainTexture.getContext() as CanvasRenderingContext2D;
    // Neutral loading color; overview readiness remains explicit in metadata.
    context.fillStyle = '#5b392b';
    context.fillRect(0, 0, 1152, 576);
    this.paintReliefSnapshot(context);
    this.overview.draw(context, {
      center: { x: WorldManager.WORLD_WIDTH / 2, z: WorldManager.WORLD_HEIGHT / 2 },
      span: WorldManager.WORLD_WIDTH,
      latitudeScale: 1,
      width: 1152,
      height: 576,
      patches: this.paintVisible,
      water: this.planningWater,
      level: this.planningLevel,
    });
    this.terrainTexture.update(false);
    this.globe.metadata = {
      ...this.globe.metadata,
      ...this.overview.getDiagnostics(),
      waterMode: this.planningWater ? 'sea-preview' : 'none',
    };
  }
  private terrainPatch(x: number, z: number, lod: number): GlobeTerrainTile {
    const size = 128 * 2 ** lod,
      segments = Math.max(8, Math.min(32, Math.ceil(size / 64))),
      positions: number[] = [],
      normals: number[] = [],
      uvs: number[] = [],
      indices: number[] = [];
    for (let row = 0; row <= segments; row++)
      for (let col = 0; col <= segments; col++) {
        const p = toGlobe(
          {
            x: (x + col / segments) * size,
            z: Math.min(WorldManager.WORLD_HEIGHT, (z + row / segments) * size),
          },
          ATLAS_TILE_RADIUS
        );
        positions.push(p.x, p.y, p.z);
        normals.push(p.x / GLOBE_RADIUS, p.y / GLOBE_RADIUS, p.z / GLOBE_RADIUS);
        uvs.push(col / segments, row / segments);
      }
    for (let row = 0; row < segments; row++)
      for (let col = 0; col < segments; col++) {
        const i = row * (segments + 1) + col;
        indices.push(i, i + segments + 1, i + 1, i + 1, i + segments + 1, i + segments + 2);
      }
    const mesh = new Mesh(`atlas-terrain-${lod}-${x}-${z}`, this.scene);
    const data = new VertexData();
    data.positions = positions;
    data.normals = normals;
    data.uvs = uvs;
    data.indices = indices;
    data.applyToMesh(mesh);
    mesh.isPickable = false;
    mesh.setEnabled(false);
    const texture = new DynamicTexture(
      `atlas-tile-${lod}-${x}-${z}`,
      128,
      this.scene,
      false,
      Texture.BILINEAR_SAMPLINGMODE
    );
    texture.wrapU = texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    texture.hasAlpha = true;
    const material = createAtlasMapMaterial(
      `atlas-tile-material-${lod}-${x}-${z}`,
      this.scene,
      texture
    );
    material.backFaceCulling = false;
    material.alpha = 0;
    material.useAlphaFromDiffuseTexture = true;
    material.diffuseTexture = texture;
    mesh.material = material;
    return {
      x,
      z,
      lod,
      pixels: 0,
      requestedPixels: 0,
      inFlight: false,
      stale: false,
      layerKey: this.terrainLayerKey(),
      mesh,
      material,
      texture,
      controller: new AbortController(),
      revision: -1,
      acceptedAt: 0,
      ready: false,
    };
  }
  private acceptTerrain(entry: GlobeTerrainTile, data: LiveMapTile): boolean {
    if (
      this.disposed ||
      entry.controller.signal.aborted ||
      (!data.coverage.native && !data.coverage.overview && !data.unavailable?.some(Boolean))
    )
      return false;
    if (!entry.stale && entry.layerKey === this.terrainLayerKey() && entry.pixels > data.width)
      return false;
    const replacing = entry.ready;
    if (entry.texture.getSize().width !== data.width)
      entry.texture.scaleTo(data.width, data.height);
    const context = entry.texture.getContext() as CanvasRenderingContext2D;
    const pixels = context.createImageData(data.width, data.height);
    pixels.data.set(data.rgba);
    context.putImageData(pixels, 0, 0);
    entry.texture.update(false);
    entry.revision = data.revision;
    entry.acceptedAt = performance.now() - (replacing ? 180 : 0);
    entry.ready = true;
    entry.stale = false;
    entry.pixels = data.width;
    entry.layerKey = this.terrainLayerKey();
    // Transparent patches render coarse-to-fine; an upgrade never reveals the blurry overview.
    entry.mesh.alphaIndex = Math.log2(data.width) - (entry.lod ?? data.lod);
    entry.material.alpha = replacing ? 1 : 0;
    entry.hasUnavailable = !!data.unavailable?.some(Boolean);
    if (entry.hasUnavailable) entry.material.alpha = 1;
    entry.mesh.setEnabled(true);
    entry.mesh.metadata = {
      terrainSource: 'procedural-elevation',
      key: data.key,
      revision: data.revision,
      coverage: { ...data.coverage },
      waterMode: data.waterMode,
      surfaceUnavailable: entry.hasUnavailable,
    };
    return true;
  }
  private terrainLayerKey(): string {
    return `${this.paintVisible}:${this.planningWater ? this.planningLevel : 'none'}`;
  }
  private terrainBounds(entry: Pick<GlobeTerrainTile, 'x' | 'z' | 'lod'>) {
    const size = 128 * 2 ** entry.lod;
    return { x: entry.x * size, z: entry.z * size, width: size, height: size };
  }
  private invalidateTerrain(rect?: { x: number; z: number; width: number; height: number }): void {
    for (const entry of this.terrainTiles?.values() ?? []) {
      if (rect && !mapTilesOverlap(this.terrainBounds(entry), rect)) continue;
      entry.stale = true;
      entry.retryOnCapacity = false;
      entry.failedRequest = undefined;
      // A retained child must not cover newer parent imagery after a real edit.
      entry.mesh.setEnabled(false);
      entry.inFlight = false;
      entry.controller.abort();
    }
    this.terrainDirty = true;
    this.refinement?.cancel();
    this.refinementView = '';
    this.lastTerrainStream = -Infinity;
  }
  private terrainCapacityAvailable(): void {
    if (this.disposed) return;
    this.terrainCapacityVersion++;
    let retry = false;
    for (const entry of this.terrainTiles.values()) {
      if (entry.retryOnCapacity && !entry.inFlight) {
        entry.retryOnCapacity = false;
        retry = true;
      }
    }
    if (retry) {
      this.terrainDirty = true;
      this.lastTerrainStream = -Infinity;
    }
  }
  private requestTerrain(entry: GlobeTerrainTile): void {
    const requestKey = `${this.refinementPixels}:${this.terrainLayerKey()}`;
    if (
      entry.inFlight ||
      entry.retryOnCapacity ||
      entry.failedRequest === requestKey ||
      (!entry.stale &&
        entry.ready &&
        entry.layerKey === this.terrainLayerKey() &&
        entry.pixels >= this.refinementPixels)
    )
      return;
    let accepted = false;
    const capacityVersion = this.terrainCapacityVersion;
    const requestedPixels = this.refinementPixels;
    const controller = new AbortController(),
      layer = this.terrainLayerKey();
    entry.controller = controller;
    entry.failedRequest = undefined;
    entry.inFlight = true;
    entry.requestedPixels = this.refinementPixels;
    void this.tileAdapter
      .request(
        {
          chart: 'raster',
          x: entry.x,
          z: entry.z,
          lod: entry.lod,
          pixels: this.refinementPixels,
          paint: this.paintVisible,
          ...(this.planningWater ? { seaLevel: this.planningLevel } : {}),
        },
        controller.signal
      )
      .then((data) => {
        if (
          entry.controller === controller &&
          !controller.signal.aborted &&
          layer === this.terrainLayerKey()
        )
          accepted = this.acceptTerrain(entry, data);
      })
      .catch((error) => {
        if (!controller.signal.aborted && !this.disposed && entry.controller === controller) {
          if (error instanceof LiveMapCapacityError) {
            // Keep the useful image. Only a real freed queue slot wakes this
            // temporary rejection; normal render frames never poll it.
            entry.retryOnCapacity = true;
          } else {
            entry.mesh.metadata = {
              ...entry.mesh.metadata,
              stale: true,
              error: error instanceof Error ? error.message : 'Tile unavailable',
            };
          }
        }
      })
      .finally(() => {
        if (entry.controller !== controller) return;
        entry.inFlight = false;
        if (!this.disposed && !controller.signal.aborted && entry.retryOnCapacity) {
          // A capacity event can precede finalization while inFlight was true.
          if (this.terrainCapacityVersion !== capacityVersion) {
            entry.retryOnCapacity = false;
            this.terrainDirty = true;
            this.lastTerrainStream = -Infinity;
          }
          return;
        }
        if (!accepted && !controller.signal.aborted) entry.failedRequest = requestKey;
        if (
          !this.disposed &&
          !controller.signal.aborted &&
          accepted &&
          requestedPixels < this.refinementPixels &&
          entry.ready &&
          entry.pixels < this.refinementPixels
        ) {
          this.terrainDirty = true;
          this.lastTerrainStream = -Infinity;
        }
      });
  }
  private streamTerrain(): void {
    if (this.relief) return;
    if (this.disposed || !this.visible) return;
    const now = performance.now();
    for (const entry of this.terrainTiles.values())
      if (entry.ready)
        entry.material.alpha = entry.hasUnavailable
          ? 1
          : Math.min(1, (now - entry.acceptedAt) / 180);
    if (now - this.lastTerrainStream < 200) return;
    this.lastTerrainStream = now;
    const view = this.getGroundView();
    if (view.span > 4096) return;
    const aspect = this.engine.getRenderHeight() / Math.max(1, this.engine.getRenderWidth()),
      latitude = latitudeScale(view.point);
    const inView = (entry: Pick<GlobeTerrainTile, 'x' | 'z' | 'lod'>) =>
      mapTileInView(this.terrainBounds(entry), view.point, view.span * 1.05, aspect, latitude);
    const nativeLod = Math.max(0, Math.min(4, Math.ceil(Math.log2(view.span / 256))));
    const refinementView = `${view.point.x.toFixed(2)}:${view.point.z.toFixed(2)}:${view.span.toFixed(2)}:${this.terrainLayerKey()}`;
    if (refinementView !== this.refinementView) {
      this.refinementView = refinementView;
      const size = 128 * 2 ** nativeLod,
        cx = Math.floor(view.point.x / size),
        cz = Math.floor(view.point.z / size);
      const requests = Array.from({ length: 9 }, (_, i) => ({
        chart: 'raster' as const,
        x:
          (((cx + (i % 3) - 1) % (WorldManager.WORLD_WIDTH / size)) +
            WorldManager.WORLD_WIDTH / size) %
          (WorldManager.WORLD_WIDTH / size),
        z: cz + Math.floor(i / 3) - 1,
        lod: nativeLod,
        paint: this.paintVisible,
        ...(this.planningWater ? { seaLevel: this.planningLevel } : {}),
      })).filter((r) => r.z >= 0 && r.z * size < WorldManager.WORLD_HEIGHT);
      const retained = retainedSurfacePixels(
        [...this.terrainTiles.values()].map((entry) => ({
          lod: entry.lod,
          pixels: entry.ready ? entry.pixels : 0,
          pendingPixels:
            entry.inFlight && !entry.controller.signal.aborted ? entry.requestedPixels : 0,
          valid: !entry.stale && entry.layerKey === this.terrainLayerKey(),
          inView: inView(entry),
        })),
        nativeLod,
        this.maxPixels
      );
      const cached =
        retained >= this.maxPixels
          ? retained
          : Math.max(
              retained,
              cachedMapRefinementPixels(this.tileAdapter, requests, this.maxPixels)
            );
      this.refinement.move(refinementView, cached);
    }
    const lod = this.refinementStage === 'coarse' ? Math.max(2, nativeLod) : nativeLod;
    const size = 128 * 2 ** lod,
      cx = Math.floor(view.point.x / size),
      cz = Math.floor(view.point.z / size);
    const viewKey = `${lod}:${this.refinementPixels}:${cx}:${cz}:${this.terrainLayerKey()}`;
    if (!this.terrainDirty && this.terrainView === viewKey) return;
    this.terrainView = viewKey;
    const wanted = Array.from({ length: 9 }, (_, i) => ({
      x:
        (((cx + (i % 3) - 1) % (WorldManager.WORLD_WIDTH / size)) +
          WorldManager.WORLD_WIDTH / size) %
        (WorldManager.WORLD_WIDTH / size),
      z: cz + Math.floor(i / 3) - 1,
      lod,
    }))
      .filter((r) => r.z >= 0 && r.z * size < WorldManager.WORLD_HEIGHT)
      .sort(
        (a, b) =>
          mapTilePriority(this.terrainBounds(a), view.point, view.span, aspect, latitude) -
          mapTilePriority(this.terrainBounds(b), view.point, view.span, aspect, latitude)
      );
    const required = new Set(wanted.map((r) => `${r.lod}:${r.x}:${r.z}`));
    const candidates = [...this.terrainTiles].map(([id, entry]) => ({
      id,
      inView: inView(entry),
      required: required.has(id),
      density: entry.stale
        ? 0
        : Math.max(entry.pixels, entry.inFlight ? entry.requestedPixels : 0) /
          (128 * 2 ** entry.lod),
    }));
    for (const target of wanted) {
      const id = `${lod}:${target.x}:${target.z}`;
      if (!this.terrainTiles.has(id))
        candidates.push({
          id,
          inView: inView(target),
          required: true,
          density: this.refinementPixels / size,
        });
    }
    const evicted = new Set(surfaceRetentionEvictions(candidates, 9));
    // Dispose before allocating replacements: never exceed the nine-patch GPU bound.
    for (const [id, entry] of this.terrainTiles)
      if (evicted.has(id)) {
        entry.controller.abort();
        entry.mesh.dispose(false, true);
        this.terrainTiles.delete(id);
      }
    for (const target of wanted) {
      const id = `${lod}:${target.x}:${target.z}`;
      if (evicted.has(id)) continue;
      const entry = this.terrainTiles.get(id) ?? this.terrainPatch(target.x, target.z, lod);
      this.terrainTiles.delete(id);
      this.terrainTiles.set(id, entry);
      this.requestTerrain(entry);
    }
    this.terrainDirty = false;
  }
  setTerrainPaintVisible(visible: boolean): void {
    if (this.paintVisible === visible) return;
    this.paintVisible = visible;
    this.invalidateTerrain();
    this.refreshOverview();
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

  private landingTargetMarker(size: number, color: string): Mesh {
    const mesh = new Mesh('atlasLandingTarget', this.scene);
    const data = new VertexData();
    // Nose, clipped wings and tail corners distinguish the shuttle contact.
    data.positions = [
      0, 0.7, 0, 0.18, 0, 0, 0.6, -0.3, 0, 0.2, -0.2, 0, 0.16, -0.5, 0, -0.16, -0.5, 0, -0.18, 0, 0,
      -0.6, -0.3, 0, -0.2, -0.2, 0,
    ].map((n) => n * size);
    data.indices = [0, 1, 6, 1, 2, 3, 1, 3, 4, 1, 4, 5, 1, 5, 6, 6, 5, 8, 6, 8, 7];
    data.normals = [];
    VertexData.ComputeNormals(data.positions, data.indices, data.normals);
    data.applyToMesh(mesh);
    const material = new StandardMaterial('atlasLandingTargetMaterial', this.scene);
    material.emissiveColor = Color3.FromHexString(color);
    material.disableLighting = true;
    material.backFaceCulling = false;
    mesh.material = material;
    mesh.billboardMode = Mesh.BILLBOARDMODE_ALL;
    this.markerDiameters.set(mesh, size);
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

  private updateMarkerBatch(
    name: string,
    color: string,
    sites: PlanetSite[],
    pickable = false
  ): boolean {
    const signature = sites
      .map(
        (site) =>
          `${site.id}:${site.position.x}:${site.position.z}:${site.footprint?.map((p) => `${p.x}/${p.z}`).join(',') ?? ''}`
      )
      .join('|');
    if (this.markerSignatures.get(name) === signature) return false;
    this.markerSignatures.set(name, signature);
    this.markerBatches.get(name)?.mesh.dispose(false, true);
    this.markerBatches.set(name, createPlanetMarkerBatch(this.scene, name, color, sites, pickable));
    return true;
  }
  setSites(
    sites: PlanetSite[],
    player: MapPoint | null,
    patches: MapPoint[],
    waypoint: MapPoint | null = null,
    landingTarget: MapPoint | null = null
  ): void {
    if (this.initializing || this.disposed) return;
    const changed = this.updateMarkerBatch('atlas-base-sites', '#8ce8ff', sites, true);
    this.updateMarkerBatch(
      'atlas-painted-patches',
      '#67dd9d',
      patches.map((position, index) => ({ id: String(index), position }))
    );
    if (changed) {
      this.footprints?.dispose(false, true);
      this.footprints = null;
      const lines = sites
        .filter((site) => site.footprint && site.footprint.length >= 3)
        .map((site) => {
          const polygon = site.footprint ?? [];
          return [...polygon, polygon[0]].map((point) => {
            const p = toGlobe(point, this.relief ? GLOBE_RADIUS + 0.15 : ATLAS_MARKER_RADIUS);
            return new Vector3(p.x, p.y, p.z);
          });
        });
      if (lines.length) {
        const outlines = MeshBuilder.CreateLineSystem(
          'atlas-building-footprints',
          { lines },
          this.scene
        );
        outlines.color = Color3.FromHexString('#c4f6ff');
        outlines.isPickable = false;
        this.footprints = outlines;
      }
    }
    this.sites.forEach((mesh) => {
      this.markerDiameters.delete(mesh);
      mesh.dispose(false, true);
    });
    this.sites = [];
    if (!landingTarget) this.publishLandingCallout(null);
    for (const [name, point, size, color] of [
      ['atlasPlayer', player, 0.05, '#ffffff'],
      ['atlasWaypoint', waypoint, 0.055, '#ffcf72'],
      ['atlasLandingTarget', landingTarget, 0.075, '#73f5a1'],
    ] as const) {
      if (!point) continue;
      const mesh =
        name === 'atlasLandingTarget'
          ? this.landingTargetMarker(size, color)
          : this.marker(name, size, color);
      mesh.position.copyFromFloats(
        ...this.xyz(toGlobe(point, this.relief ? GLOBE_RADIUS + 0.15 : ATLAS_MARKER_RADIUS))
      );
      mesh.isPickable = false;
      mesh.metadata = {
        navigationMarker:
          name === 'atlasPlayer'
            ? 'player'
            : name === 'atlasLandingTarget'
              ? 'landing-target'
              : 'waypoint',
        ...(name === 'atlasLandingTarget'
          ? { symbol: 'shuttle', label: 'Shuttle landing target' }
          : {}),
        point: { ...point },
      };
      this.sites.push(mesh);
    }
  }
  setEntrances(entrances: { id: string; point: MapPoint; label?: string }[]): void {
    if (this.initializing || this.disposed) return;
    this.updateMarkerBatch(
      'atlas-real-entrances',
      '#84ebff',
      entrances.map((door) => ({ id: door.id, position: door.point }))
    );
  }

  setWrecks(wrecks: { id: string; point: MapPoint }[]): void {
    if (this.initializing || this.disposed) return;
    this.updateMarkerBatch(
      'atlas-pioneer-wrecks',
      '#ff8c66',
      wrecks.map((wreck) => ({ id: wreck.id, position: wreck.point }))
    );
  }

  private xyz(point: { x: number; y: number; z: number }): [number, number, number] {
    return [point.x, point.y, point.z];
  }
  setDestination(point: MapPoint): void {
    if (!this.destination || this.disposed) return;
    this.destination.setEnabled(true);
    this.destination.isPickable = false;
    this.destination.position.copyFromFloats(
      ...this.xyz(toGlobe(point, this.relief ? GLOBE_RADIUS + 0.15 : ATLAS_MARKER_RADIUS))
    );
  }
  setForest(bio?: Biosphere) {
    if (this.initializing || this.disposed) return;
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
    new GlobeSun(material);
    material.zOffset = -0.5;
    mesh.alphaIndex = -1;
    mesh.material = material;
    this.forestLayer = { mesh, map };
  }
  setWaterLevel(level: number, visible: boolean): void {
    if (this.planningLevel === level && this.planningWater === visible) return;
    this.planningLevel = level;
    this.planningWater = visible;
    this.invalidateTerrain();
    this.refreshOverview();
  }

  setVisible(visible: boolean): void {
    if (this.disposed) return;
    if (this.visible === visible) return;
    this.visible = visible;
    this.engine.stopRenderLoop(this.render);
    if (visible && !this.initializing) {
      this.engine.resize();
      this.engine.runRenderLoop(this.render);
    }
  }
  getViewCenter(): MapPoint {
    this.camera.getViewMatrix(true);
    return fromGlobe(this.camera.position);
  }
  /** Read-only camera snapshot for the single canvas annotation layer. */
  getAnnotationFrame(): GlobeAnnotationFrame | null {
    if (this.initializing || this.disposed || !this.camera) return null;
    this.camera
      .getViewMatrix()
      .multiplyToRef(this.camera.getProjectionMatrix(), this.annotationMatrix);
    return {
      matrix: this.annotationMatrix.m,
      camera: this.camera.position,
      radius: GLOBE_RADIUS,
      relief: this.relief ? this.reliefSource : null,
    };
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
  private cancelPointerSelection(): void {
    this.consumedPointer = true;
    // Drain Babylon's active first finger through its public blur handler.
    // A guard alone prevents the stale tap but can swallow the next real tap.
    this.engine.getRenderingCanvas()?.blur();
  }
  cancelOrbitGesture(): void {
    this.cancelPointerSelection();
    freezeCamera(this.camera);
    if (this.interactive) this.camera.attachControl(this.engine.getRenderingCanvas(), true);
  }
  freezeView(): void {
    this.cancelPointerSelection();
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
    this.stopZoom?.();
    this.interactive = true;
    this.stopZoom = observeSurfaceZoom(this.camera, this.detail, () => this.interactive);
    const canvas = this.engine.getRenderingCanvas();
    if (canvas) this.camera.attachControl(canvas, true);
  }
  projectedPick(xNorm: number, yNorm: number): { point: MapPoint; siteId?: string } | null {
    if (this.initializing || this.disposed) return null;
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
      (mesh) => mesh === this.globe || !!mesh.metadata?.atlasSiteIds,
      false,
      this.camera
    );
    if (!pick?.hit || !pick.pickedPoint) return null;
    const site = resolvePlanetSitePick({
      pickedMesh: pick.pickedMesh as Mesh | null,
      thinInstanceIndex: pick.thinInstanceIndex,
    });
    return site ?? { point: fromGlobe(pick.pickedPoint) };
  }
  /** Use the same camera and CSS dimensions as marker sizing, even on a scaled GPU buffer. */
  getLandingCallout(width: number, height: number): LandingCallout | null {
    const target = this.sites.find((mesh) => mesh.metadata.navigationMarker === 'landing-target');
    if (!target || !target.isEnabled() || !width || !height) return null;
    const eye = this.camera.position;
    const visible = (p: Vector3) => Vector3.Dot(p, eye) > p.lengthSquared();
    if (!visible(target.position)) return null;
    const transform = this.camera.getTransformationMatrix();
    const anchor = Vector3.TransformCoordinates(target.position, transform);
    if (Math.abs(anchor.x) > 1 || Math.abs(anchor.y) > 1 || Math.abs(anchor.z) > 1) return null;
    const projected = new Vector3();
    const overlaps = (p: Vector3, gap: number) => {
      if (!visible(p)) return false;
      Vector3.TransformCoordinatesToRef(p, transform, projected);
      const dx = (projected.x - anchor.x) * width / 2;
      const dy = (projected.y - anchor.y) * height / 2;
      return dx * dx + dy * dy < gap * gap;
    };
    // Check the few individual pins first. A coincident destination avoids
    // scanning any structure instances, even on a fully built planet.
    let crowded = false;
    for (const mesh of this.markerDiameters.keys()) {
      if (mesh === target || !mesh.isEnabled() || mesh.isDisposed()) continue;
      if (overlaps(mesh.position, mesh.metadata?.flightTrajectoryMarker === 'SHIP' ? 26 : 16)) {
        crowded = true;
        break;
      }
    }
    if (!crowded) {
      for (const batch of this.markerBatches.values()) {
        if (batch.mesh.isEnabled() && batch.points.some((p) => overlaps(p, 16))) {
          crowded = true;
          break;
        }
      }
    }
    if (!crowded) return null;
    const x = Math.round((1 + anchor.x) * width / 2);
    const y = Math.round((1 - anchor.y) * height / 2);
    // The white SHIP label sits above the craft. Prefer the space below it.
    return { x, y, dx: x + 128 <= width ? 26 : -26, dy: y + 72 <= height ? 26 : -26 };
  }
  private publishLandingCallout(next: LandingCallout | null): void {
    const last = this.landingCallout;
    if (last?.x === next?.x && last?.y === next?.y && last?.dx === next?.dx && last?.dy === next?.dy)
      return;
    this.landingCallout = next;
    this.onLandingCallout?.(next);
  }
  private scaleMarkers(): void {
    this.camera.getViewMatrix(true);
    const { verticalFov } = cameraProjection(this.camera);
    const height =
      this.engine.getRenderingCanvas()?.clientHeight ||
      this.engine.getRenderHeight() * this.engine.getHardwareScalingLevel();
    const forward = this.camera.getForwardRay().direction;
    const matrix = new Matrix(),
      scale = new Vector3(),
      rotation = Quaternion.Identity();
    for (const batch of this.markerBatches.values()) {
      if (!batch.points.length || batch.mesh.isDisposed()) continue;
      batch.points.forEach((point, index) => {
        const depth =
          (point.x - this.camera.position.x) * forward.x +
          (point.y - this.camera.position.y) * forward.y +
          (point.z - this.camera.position.z) * forward.z;
        const diameter =
          (2 * Math.max(0.0000001, depth) * Math.tan(verticalFov / 2) * 9) / Math.max(1, height);
        scale.setAll(diameter);
        Matrix.ComposeToRef(scale, rotation, point, matrix);
        matrix.copyToArray(batch.matrices, index * 16);
      });
      batch.mesh.thinInstanceBufferUpdated('matrix');
    }
    for (const [mesh, baseDiameter] of this.markerDiameters) {
      if (mesh.isDisposed() || !mesh.isEnabled()) continue;
      const depth = Vector3.Dot(mesh.position.subtract(this.camera.position), forward);
      const pixels = mesh.metadata?.navigationMarker === 'landing-target' ? 16 : 9;
      const diameter =
        (2 * Math.max(0.0000001, depth) * Math.tan(verticalFov / 2) * pixels) / Math.max(1, height);
      mesh.scaling.setAll(diameter / baseDiameter);
    }
    if (this.onLandingCallout) {
      const width = this.engine.getRenderingCanvas()?.clientWidth ||
        this.engine.getRenderWidth() * this.engine.getHardwareScalingLevel();
      this.publishLandingCallout(this.getLandingCallout(width, height));
    }
  }
  focus(point: MapPoint): void {
    const center = atlasViewCenter(point);
    const p = toGlobe(center);
    this.camera.alpha = Math.atan2(p.z, p.x);
    this.camera.beta = (center.z / WorldManager.WORLD_HEIGHT) * Math.PI;
  }
  getLiveMapDiagnostics() {
    const sizes = [...this.terrainTiles.values()].map((entry) => entry.texture.getSize());
    return {
      startup: this.startup?.diagnostics() ?? null,
      refinementStage: this.refinementStage,
      pixelCap: this.maxPixels,
      tileCount: this.terrainTiles.size,
      maxTiles: 9,
      initializing: this.initializing,
      gpuTextures: this.terrainTiles.size + Number(!!this.terrainTexture),
      gpuTextureBytes: sizes.reduce(
        (sum, size) => sum + size.width * size.height * 4,
        this.terrainTexture ? 1152 * 576 * 4 : 0
      ),
      markerBatchCount: this.markerBatches.size,
      markerInstanceCount: [...this.markerBatches.values()].reduce(
        (sum, batch) => sum + batch.points.length,
        0
      ),
      footprintDrawCalls: Number(!!this.footprints),
      retainedRGBAHeightBytes: 0,
      overview: this.overview?.getDiagnostics() ?? null,
      diagnostics: this.tileAdapter.diagnostics(),
    };
  }
  dispose(): void {
    this.publishLandingCallout(null);
    this.onLandingCallout = undefined;
    this.flightTrajectory?.dispose();
    this.reliefRequest?.abort();
    this.reliefSource = null;
    this.reliefBase = null;
    if (this.disposed) return;
    this.paintYield?.cancel();
    this.refinement.cancel();
    this.disposed = true;
    if (this.overviewFrame) cancelAnimationFrame(this.overviewFrame);
    this.overviewFrame = 0;
    this.unsubscribeTerrain();
    this.unsubscribeCapacity?.();
    this.overview?.dispose();
    for (const entry of this.terrainTiles.values()) {
      entry.controller.abort();
      entry.mesh.dispose(false, true);
    }
    this.terrainTiles.clear();
    this.markerBatches.clear();
    this.markerSignatures.clear();
    this.altitudeZoom?.dispose();
    this.stopZoom?.();
    window.removeEventListener('resize', this.resize);
    this.resizeObserver?.disconnect();
    this.engine?.stopRenderLoop();
    this.scene?.dispose();
    this.markerDiameters.clear();
    this.engine?.dispose();
  }
}
