import {
  Color3,
  MaterialPluginBase,
  Matrix,
  Mesh,
  PBRMaterial,
  Quaternion,
  RawTexture,
  Texture,
  TransformNode,
  type UniformBuffer,
  VertexBuffer,
  VertexData,
  type Scene,
} from '@babylonjs/core';
import type { LiveMapTile, LiveMapRequest } from '@/models/navigation/LiveMapTypes';
import type { LiveMapTileAdapter } from '@/models/navigation/LiveMapTileAdapter';
import { bindSkyRotation, marsSky } from '@/models/scene/MarsSky';
import {
  flightFrameRadius,
  localPositionToPlanet,
  planetVectorToAddress,
  type FlightEnvironment,
} from './PlanetFlight';
import type { RocketFlightState } from './FlightDynamics';
import {
  flightGlobeBuffers,
  flightGlobeRequests,
  sampleFlightGlobeHeight,
} from './FlightGlobeGeometry';
import { flightMetresPerSceneUnit, flightSceneRadius } from './FlightSceneFrame';

type Patch = { mesh: Mesh; material: PBRMaterial; texture: RawTexture; tile: LiveMapTile };
type Adapter = Pick<
  LiveMapTileAdapter,
  'overview' | 'request' | 'subscribe' | 'onCapacityAvailable'
>;
const keyOf = (r: LiveMapRequest) => `${r.lod}:${r.x}:${r.z}`;

// Match TerrainMaterial's low-light adaptation across the globe/chunk handoff.
// Work in linear light before ACES, retaining albedo and slope even when the
// local sun is below the horizon. The daylight contribution is exactly zero.
class FlightRegolithLight extends MaterialPluginBase {
  constructor(
    material: PBRMaterial,
    private readonly approach: { haze: number }
  ) {
    super(material, 'FlightRegolithLight', 190, {}, true, true);
    this.doNotSerialize = true;
  }

  getClassName() {
    return 'FlightRegolithLight';
  }

  getUniforms() {
    return {
      ubo: [
        { name: 'flightAmbient', size: 3, type: 'vec3' },
        { name: 'flightView', size: 4, type: 'vec4' },
        { name: 'flightHorizon', size: 3, type: 'vec3' },
        { name: 'flightSun', size: 3, type: 'vec3' },
        { name: 'flightSkyFrame', size: 4, type: 'vec4' },
        { name: 'flightZenith', size: 4, type: 'vec4' },
      ],
      vertex: 'uniform vec4 flightView;',
      fragment:
        'uniform vec3 flightAmbient, flightHorizon, flightSun; uniform vec4 flightView, flightZenith, flightSkyFrame;',
    };
  }

  bindForSubMesh(buffer: UniformBuffer, scene: Scene) {
    // 1 - smoothstep(-0.12, 0.14, sun.y), as on the native terrain.
    const sky = scene.metadata?.skyProjection;
    const sun = sky?.sun ?? scene.metadata?.toSun;
    bindSkyRotation(buffer, 'flightSkyFrame', sky?.sceneToSky);
    const up = sun?.y ?? 1;
    const t = Math.max(0, Math.min(1, (up + 0.12) / 0.26));
    const night = 1 - t * t * (3 - 2 * t);
    buffer.updateFloat3('flightAmbient', 0.1 * night, 0.22 * night, 0.47 * night);
    const eye =
      globalThis.camera?.meshHead?.getAbsolutePosition() ?? scene.activeCamera?.globalPosition;
    buffer.updateFloat4('flightView', eye?.x ?? 0, eye?.z ?? 0, scene.fogEnd, this.approach.haze);
    if (!this.approach.haze) return;
    const horizon = sky?.horizon ?? scene.clearColor,
      zenith = scene.metadata?.zenith ?? horizon;
    buffer.updateFloat3('flightHorizon', horizon.r, horizon.g, horizon.b);
    buffer.updateFloat3('flightSun', sun?.x ?? 0, up, sun?.z ?? 0);
    buffer.updateFloat4(
      'flightZenith',
      zenith.r,
      zenith.g,
      zenith.b,
      scene.metadata?.climate?.dust ?? 0
    );
  }

  getCustomCode(stage: string): Record<string, string> | null {
    if (stage === 'vertex')
      return {
        CUSTOM_VERTEX_MAIN_END: `
        #ifdef FOG
          vFogDistance *= flightView.w;
        #endif
      `,
      };
    if (stage !== 'fragment') return null;
    return {
      CUSTOM_FRAGMENT_DEFINITIONS: marsSky,
      CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: `
        finalAmbient += flightAmbient * surfaceAlbedo *
          (.60 + .4 * max(0., dot(marsSkyRay(normalW, flightSkyFrame), normalize(vec3(.3, .8, -.5)))));
      `,
      // TerrainMaterial fades the outer streamed belt to the sky in display
      // space. Use that same belt and viewpoint on both sides of the join.
      CUSTOM_FRAGMENT_BEFORE_FRAGCOLOR: `
        #ifdef FOG
          float rangeXZ = length(flightView.xy - vPositionW.xz);
          float belt = flightView.z > 500. ? 247. : 123.;
          float haze = flightView.w * smoothstep(.53 * belt, belt, rangeXZ);
          if (haze > 0.) {
            vec3 dir = marsSkyRay(normalize(vPositionW.xyz - vEyePosition.xyz), flightSkyFrame);
            vec3 sky = flightView.z > 250.
              ? marsSky(dir, flightHorizon, flightZenith.rgb, flightSun, flightZenith.a)
              : marsLight(dir, flightHorizon, flightZenith.rgb, flightSun, flightZenith.a);
            finalColor.rgb = mix(finalColor.rgb, sky, haze);
          }
        #endif
      `,
    };
  }
}

/** One persistent native-height globe and at most nine detail meshes/two shared-cache jobs.
 * This is presentation only; detailed terrain chunks remain collision/landing authority. */
export class FlightGlobeSurface {
  readonly mesh: Mesh;
  private readonly frame: TransformNode;
  private readonly material: PBRMaterial;
  private readonly approach = { haze: 0 };
  private readonly rotation = Matrix.Identity();
  private readonly frameQuaternion = Quaternion.Identity();
  private overview: LiveMapTile | null = null;
  private texture?: RawTexture;
  private adapter?: Adapter;
  private baseRadius = 30000;
  private frameLongitude = NaN;
  private frameLatitude = NaN;
  private frameWidth = NaN;
  private frameHeight = NaN;
  private stale = new Set<string>();
  private patches = new Map<string, Patch>();
  private pending = new Map<string, AbortController>();
  private overviewController?: AbortController;
  private overviewWork?: Promise<boolean>;
  private overviewDirty = true;
  private nextOverview = 0;
  private revision = 0;
  private wanted: LiveMapRequest[] = [];
  private unsubscribers: (() => void)[] = [];
  private nextView = 0;
  private disposed = false;
  private paused = true;

  constructor(private readonly scene: Scene) {
    this.frame = new TransformNode('Pioneer geographic globe frame', scene);
    this.frame.rotationQuaternion = this.frameQuaternion;
    this.mesh = new Mesh('Pioneer curved Mars', scene);
    this.mesh.parent = this.frame;
    this.mesh.isPickable = false;
    this.mesh.alphaIndex = -2;
    this.material = this.makeMaterial('Pioneer distant regolith');
    // Neutral regolith until the first overview arrives. The live tile then
    // supplies the full palette, including polar ice and edits.
    this.material.albedoColor = Color3.FromHexString('#9a6349').toLinearSpace();
    this.mesh.material = this.material;
    this.applyGeometry(this.mesh, null, 192, 96);
    this.frame.setEnabled(false);
  }

  connect(adapter: Adapter) {
    if (this.adapter || this.disposed) return;
    this.adapter = adapter;
    this.unsubscribers.push(
      adapter.onCapacityAvailable(() => {
        if (!this.paused) this.pump();
      }),
      adapter.subscribe(() => {
        // Revisions use the shared adapter's authoritative invalidation and queue budgets.
        this.revision++;
        this.overviewDirty = true;
        this.nextView = 0;
        for (const key of this.patches.keys()) this.stale.add(key);
      })
    );
    this.refreshOverview();
  }

  /** Does not enable rendering, change the camera or request detailed patches.
   * Shares any pending load and resolves false on disposal, failure or a 10s timeout. */
  prepareOverview(): Promise<boolean> {
    if (this.disposed) return Promise.resolve(false);
    if (this.overviewWork) return this.overviewWork;
    if (this.overview && !this.overviewDirty) return Promise.resolve(true);
    return this.refreshOverview();
  }

  private refreshOverview(): Promise<boolean> {
    if (this.overviewWork) return this.overviewWork;
    if (!this.adapter || this.disposed) return Promise.resolve(false);
    const controller = new AbortController();
    const revision = this.revision;
    this.overviewDirty = false;
    this.nextOverview = performance.now() + 1000;
    this.overviewController = controller;
    let abort!: () => void;
    const canceled = new Promise<false>((resolve) => {
      abort = () => resolve(false);
      controller.signal.addEventListener('abort', abort, { once: true });
    });
    const timer = setTimeout(() => controller.abort(), 10000);
    let load: Promise<LiveMapTile>;
    try {
      load = this.adapter.overview({ width: 1152, height: 576, paint: false }, controller.signal);
    } catch (error) {
      load = Promise.reject(error);
    }
    const work = Promise.race([load, canceled])
      .then((tile) => {
        if (!tile || controller.signal.aborted || this.disposed) {
          this.overviewDirty = true;
          return false;
        }
        if (revision !== this.revision) {
          this.overviewDirty = true;
          return false;
        }
        this.overview = tile;
        this.applyGeometry(this.mesh, tile, 192, 96);
        const texture = this.makeTexture(tile);
        this.material.albedoColor.setAll(1);
        this.material.albedoTexture = texture;
        this.texture?.dispose();
        this.texture = texture;
        return true;
      })
      .catch(() => {
        // Existing globe remains visible on backpressure/offline/abort.
        this.overviewDirty = true;
        return false;
      })
      .finally(() => {
        clearTimeout(timer);
        controller.signal.removeEventListener('abort', abort);
        if (this.overviewController === controller) this.overviewController = undefined;
        if (this.overviewWork === work) this.overviewWork = undefined;
      });
    this.overviewWork = work;
    return work;
  }

  /** Native world Y from the coarse DEM; null until ready. Not collision authority. */
  heightAt(address: { x: number; z: number }): number | null {
    return this.overview ? sampleFlightGlobeHeight(this.overview, address.x, address.z) : null;
  }

  update(
    state: RocketFlightState,
    e: FlightEnvironment,
    geographicAnchor: { x: number; z: number },
    enabled: boolean,
    altitude: number,
    haze = 0
  ) {
    if (this.disposed) return;
    const backdrop = haze > 0;
    if (backdrop !== this.approach.haze > 0) {
      this.setBackdrop(this.material, backdrop);
      for (const patch of this.patches.values()) this.setBackdrop(patch.material, backdrop);
    }
    this.approach.haze = haze;
    this.frame.setEnabled(enabled);
    this.paused = !enabled;
    const anchor = e.anchor;
    const k = flightMetresPerSceneUnit(e);
    this.frame.position.set(
      (anchor?.x ?? 0) / k,
      ((anchor?.y ?? 0) - flightFrameRadius(e)) / k,
      (anchor?.z ?? 0) / k
    );
    const nextRadius = flightSceneRadius(e);
    if (nextRadius !== this.baseRadius) {
      this.baseRadius = nextRadius;
      this.applyGeometry(this.mesh, this.overview, 192, 96);
      for (const patch of this.patches.values()) this.applyGeometry(patch.mesh, patch.tile, 32, 32);
    }
    if (
      this.frameLongitude !== geographicAnchor.x ||
      this.frameLatitude !== geographicAnchor.z ||
      this.frameWidth !== e.planet.addressWidth ||
      this.frameHeight !== e.planet.addressHeight
    ) {
      this.frameLongitude = geographicAnchor.x;
      this.frameLatitude = geographicAnchor.z;
      this.frameWidth = e.planet.addressWidth;
      this.frameHeight = e.planet.addressHeight;
      const lon = (geographicAnchor.x / e.planet.addressWidth) * Math.PI * 2;
      const lat = Math.PI / 2 - (geographicAnchor.z / e.planet.addressHeight) * Math.PI;
      const sinLon = Math.sin(lon),
        cosLon = Math.cos(lon),
        sinLat = Math.sin(lat),
        cosLat = Math.cos(lat);
      // Transpose of planetVectorToGlobe's east/up/south basis: globe -> local.
      Matrix.FromValuesToRef(
        -sinLon,
        cosLat * cosLon,
        sinLat * cosLon,
        0,
        0,
        sinLat,
        -cosLat,
        0,
        -cosLon,
        -cosLat * sinLon,
        -sinLat * sinLon,
        0,
        0,
        0,
        0,
        1,
        this.rotation
      );
      Quaternion.FromRotationMatrixToRef(this.rotation, this.frameQuaternion);
    }
    const now = performance.now();
    if (enabled && this.overviewDirty && now >= this.nextOverview) this.refreshOverview();
    if (!enabled || !this.adapter || now < this.nextView) return;
    this.nextView = now + 500;
    const address = planetVectorToAddress(
      localPositionToPlanet(state.position, e),
      geographicAnchor,
      e.planet
    );
    this.wanted = flightGlobeRequests(address, altitude, e.planet.radius);
    const required = new Set(this.wanted.map(keyOf));
    for (const [key, controller] of this.pending) if (!required.has(key)) controller.abort();
    this.pump();
  }

  private pump() {
    if (!this.adapter || this.disposed || this.paused) return;
    for (const request of this.wanted) {
      if (this.pending.size >= 2) break;
      const key = keyOf(request);
      if ((this.patches.has(key) && !this.stale.has(key)) || this.pending.has(key)) continue;
      const controller = new AbortController();
      const revision = this.revision;
      this.pending.set(key, controller);
      this.adapter
        .request(request, controller.signal)
        .then((tile) => {
          if (
            this.disposed ||
            controller.signal.aborted ||
            revision !== this.revision ||
            !this.wanted.some((r) => keyOf(r) === key)
          )
            return;
          // Retain old detail until replacement is ready; dispose BEFORE allocating a new GPU patch.
          const previous = this.patches.get(key);
          if (previous) this.retire(key);
          if (this.patches.size >= 9) {
            const wanted = new Set(this.wanted.map(keyOf));
            const victim = [...this.patches.keys()].find((id) => !wanted.has(id));
            if (victim) this.retire(victim);
            else return;
          }
          const mesh = new Mesh(`Pioneer globe detail ${key}`, this.scene);
          mesh.parent = this.frame;
          mesh.isPickable = false;
          mesh.alphaIndex = -1;
          const texture = this.makeTexture(tile),
            material = this.makeMaterial(`Pioneer globe material ${key}`);
          material.albedoTexture = texture;
          // Keep detail in front of its coarse parent without changing physical height data.
          material.zOffset = -1;
          mesh.material = material;
          this.applyGeometry(mesh, tile, 32, 32);
          this.patches.set(key, { mesh, material, texture, tile });
          this.stale.delete(key);
        })
        .catch(() => {
          // Retry only after adapter capacity or the next bounded view tick, never recursively.
        })
        .finally(() => {
          this.pending.delete(key);
        });
    }
  }

  private makeMaterial(name: string) {
    const material = new PBRMaterial(name, this.scene);
    material.metallic = 0;
    material.roughness = 0.95;
    material.environmentIntensity = 0.2;
    material.directIntensity = 1.15;
    this.setBackdrop(material, this.approach.haze > 0);
    if (!this.scene.getEngine().isWebGPU) new FlightRegolithLight(material, this.approach);
    return material;
  }

  private setBackdrop(material: PBRMaterial, enabled: boolean) {
    // Keep depth testing against the ship, but don't write a competing height
    // into the native terrain pass. Explicit alpha order draws the overview,
    // then detail, then the fading chunks. No geometry or datum moves.
    material.fogEnabled = enabled;
    material.disableDepthWrite = enabled;
    material.transparencyMode = enabled
      ? PBRMaterial.PBRMATERIAL_ALPHABLEND
      : PBRMaterial.PBRMATERIAL_OPAQUE;
  }

  private makeTexture(tile: LiveMapTile) {
    const texture = RawTexture.CreateRGBATexture(
      tile.rgba,
      tile.width,
      tile.height,
      this.scene,
      false,
      false,
      Texture.BILINEAR_SAMPLINGMODE
    );
    texture.gammaSpace = true;
    texture.wrapU =
      tile.bounds.width === 18432 ? Texture.WRAP_ADDRESSMODE : Texture.CLAMP_ADDRESSMODE;
    texture.wrapV = Texture.CLAMP_ADDRESSMODE;
    return texture;
  }

  private applyGeometry(mesh: Mesh, tile: LiveMapTile | null, columns: number, rows: number) {
    const buffers = flightGlobeBuffers(tile, this.baseRadius, columns, rows);
    const normals = new Float32Array(buffers.positions.length);
    VertexData.ComputeNormals(buffers.positions, buffers.indices, normals);
    mesh.setVerticesData(VertexBuffer.PositionKind, buffers.positions);
    mesh.setVerticesData(VertexBuffer.NormalKind, normals);
    mesh.setVerticesData(VertexBuffer.UVKind, buffers.uvs);
    mesh.setIndices(buffers.indices);
    mesh.refreshBoundingInfo();
  }

  private retire(key: string) {
    const patch = this.patches.get(key);
    if (!patch) return;
    patch.mesh.dispose();
    patch.material.dispose();
    patch.texture.dispose();
    this.patches.delete(key);
    this.stale.delete(key);
  }

  diagnostics() {
    return { patches: this.patches.size, pending: this.pending.size, overview: !!this.overview };
  }
  restore() {
    this.paused = true;
    this.frame.setEnabled(false);
    for (const controller of this.pending.values()) controller.abort();
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.restore();
    this.overviewController?.abort();
    for (const unsubscribe of this.unsubscribers) unsubscribe();
    for (const key of [...this.patches.keys()]) this.retire(key);
    this.mesh.dispose();
    this.material.dispose();
    this.texture?.dispose();
    this.frame.dispose();
  }
}
