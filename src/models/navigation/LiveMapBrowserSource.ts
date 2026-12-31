import { watch } from 'vue';
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh';
import type { Scene } from '@babylonjs/core/scene';
import { openDB } from 'idb';
import { sharedActive } from '@/services/shared/WorldScope';
import { gameSaves } from '@/services/GameSaves';
import { terrainSchema } from '@/services/GameSaves';
import { useTerrainStore, type TerrainChunkData } from '@/stores/terrainStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { getMapRuntimeFrame } from './MapRuntimeFrame';
import { projectTerrain, type TerrainChart } from '@/models/terrain/PlanetTopology';
import type {
  LiveMapEditPatch,
  LiveMapNativeTile,
  LiveMapOverview,
  LiveMapRect,
  LiveMapSource,
} from './LiveMapTypes';
import { liveMapAbort } from './LiveMapRaster';
import { snapshotExcavationSurface } from './LiveMapExcavationSnapshot';
import { nativeSurfaceMask } from './LiveMapSurfaceCoverage';

// This reader supports pre- and post-migration records. The worker owns
// store creation and upgrades, and a map cursor never blocks a new version.
async function openTerrainReader() {
  const db = await openDB(terrainSchema.name, undefined, {
    blocking() {
      db.close();
    },
  });
  return db;
}

function address(key: string): { chart: TerrainChart; x: number; z: number } | null {
  const cap = /^cap-aeqd-v1:(north|south):(-?\d+)_(-?\d+)$/.exec(key),
    raster = /^(-?\d+)_(-?\d+)$/.exec(key);
  return cap
    ? { chart: cap[1] as TerrainChart, x: +cap[2], z: +cap[3] }
    : raster
      ? { chart: 'raster', x: +raster[1], z: +raster[2] }
      : null;
}
function compact(key: string, chunk: TerrainChunkData, remaining: number): LiveMapEditPatch | null {
  const point = address(key);
  if (!point || chunk.width < 2 || chunk.width !== chunk.height) return null;
  const baseGrid =
    chunk.baseGrid instanceof Float32Array &&
    chunk.baseGrid.length === chunk.width ** 2 &&
    chunk.baseGrid.every(Number.isFinite)
      ? chunk.baseGrid
      : undefined;
  if (
    (chunk.vertexData.length + (chunk.splatOverrides?.length ?? 0)) * 24 +
      128 +
      (baseGrid?.byteLength ?? 0) >
    remaining
  )
    throw new Error('Saved map edit index exceeds presentation budget');
  const vertices = chunk.vertexData
    .filter(
      (v) =>
        Number.isFinite(v.height) &&
        Number.isInteger(v.x) &&
        Number.isInteger(v.y) &&
        v.x >= 0 &&
        v.y >= 0 &&
        v.x < chunk.width &&
        v.y < chunk.height
    )
    .map((v) => ({ x: v.x, z: v.y, height: v.height! }));
  const splats = (chunk.splatOverrides ?? [])
    .filter(
      (s) =>
        Number.isInteger(s.idx) &&
        s.idx >= 0 &&
        s.idx < 4096 &&
        Number.isFinite(s.r) &&
        Number.isFinite(s.g)
    )
    .map((s) => ({ idx: s.idx, r: s.r, g: s.g }));
  return vertices.length || splats.length || baseGrid
    ? { ...point, resolution: chunk.width, vertices, splats, baseGrid: baseGrid?.slice() }
    : null;
}

interface VisualSnapshot {
  width: number;
  height: number;
  vertices: Float64Array;
  splats: Float64Array;
  baseGrid?: Float32Array;
}
interface VisualHint {
  stamp: string;
  width: number;
  height: number;
  vertices: TerrainChunkData['vertexData'];
  splats: TerrainChunkData['splatOverrides'];
  baseGrid: TerrainChunkData['baseGrid'];
  visual: boolean;
}
const visualVertex = (v: TerrainChunkData['vertexData'][number], width: number) =>
  Number.isFinite(v.height) &&
  Number.isInteger(v.x) &&
  Number.isInteger(v.y) &&
  v.x >= 0 &&
  v.y >= 0 &&
  v.x < width &&
  v.y < width;
const visualSplat = (v: NonNullable<TerrainChunkData['splatOverrides']>[number]) =>
  Number.isInteger(v.idx) &&
  v.idx >= 0 &&
  v.idx < 4096 &&
  Number.isFinite(v.r) &&
  Number.isFinite(v.g);
function visualShape(chunk: TerrainChunkData) {
  const valid = chunk.width >= 2 && chunk.width === chunk.height;
  let vertices = 0,
    splats = 0;
  if (valid) {
    for (const v of chunk.vertexData) if (visualVertex(v, chunk.width)) vertices++;
    for (const v of chunk.splatOverrides ?? []) if (visualSplat(v)) splats++;
  }
  const baseGrid =
    valid &&
    chunk.baseGrid instanceof Float32Array &&
    chunk.baseGrid.length === chunk.width ** 2 &&
    chunk.baseGrid.every(Number.isFinite)
      ? chunk.baseGrid
      : undefined;
  return { vertices, splats, baseGrid, visual: !!(vertices || splats || baseGrid) };
}

function sameVisual(
  chunk: TerrainChunkData,
  shape: ReturnType<typeof visualShape>,
  old: VisualSnapshot | null
): boolean {
  if (!shape.visual) return old === null;
  if (
    !old ||
    old.width !== chunk.width ||
    old.height !== chunk.height ||
    old.vertices.length !== shape.vertices * 3 ||
    old.splats.length !== shape.splats * 3 ||
    !!old.baseGrid !== !!shape.baseGrid
  )
    return false;
  let i = 0;
  for (const v of chunk.vertexData)
    if (visualVertex(v, chunk.width)) {
      if (
        !Object.is(old.vertices[i++], v.x) ||
        !Object.is(old.vertices[i++], v.y) ||
        !Object.is(old.vertices[i++], v.height)
      )
        return false;
    }
  i = 0;
  for (const v of chunk.splatOverrides ?? [])
    if (visualSplat(v)) {
      if (
        !Object.is(old.splats[i++], v.idx) ||
        !Object.is(old.splats[i++], v.r) ||
        !Object.is(old.splats[i++], v.g)
      )
        return false;
    }
  if (shape.baseGrid && old.baseGrid)
    for (let j = 0; j < shape.baseGrid.length; j++)
      if (!Object.is(old.baseGrid[j], shape.baseGrid[j])) return false;
  return true;
}
function copyVisual(
  chunk: TerrainChunkData,
  shape: ReturnType<typeof visualShape>
): VisualSnapshot | null {
  if (!shape.visual) return null;
  const vertices = new Float64Array(shape.vertices * 3),
    splats = new Float64Array(shape.splats * 3);
  let i = 0;
  for (const v of chunk.vertexData)
    if (visualVertex(v, chunk.width)) {
      vertices[i++] = v.x;
      vertices[i++] = v.y;
      vertices[i++] = v.height as number;
    }
  i = 0;
  for (const v of chunk.splatOverrides ?? [])
    if (visualSplat(v)) {
      splats[i++] = v.idx;
      splats[i++] = v.r;
      splats[i++] = v.g;
    }
  return {
    width: chunk.width,
    height: chunk.height,
    vertices,
    splats,
    baseGrid: shape.baseGrid?.slice(),
  };
}

/** Read-only adapter: no terrain generation, save writes, grants, or excavation mutation. */
export class LiveMapBrowserSource implements LiveMapSource {
  private terrain = useTerrainStore();
  private listeners = new Set<(chart: TerrainChart, rect: LiveMapRect) => void>();
  private hints = new WeakMap<TerrainChunkData, VisualHint>();
  private snapshots = new Map<string, { value: VisualSnapshot | null; bytes: number }>();
  private snapshotBytes = 0;
  private snapshotFallbacks = 0;
  private readonly maxSnapshotBytes: number;
  private loaded = new Map<
    string,
    { mesh: unknown; revision: number; faces: unknown; indices: unknown; cavities: string }
  >();
  private cavityScene: Scene | null = null;
  private cavityList: AbstractMesh[] = [];
  private cavityListSource: readonly AbstractMesh[] | null = null;
  private cavityRegistryLength = -1;
  private cavityListDirty = true;
  private cavityNotifications = false;
  private cavityObservers: (() => void)[] = [];
  private cavitySyncQueued = false;
  private unwatch: () => void;
  private unaction: () => void;
  private unwatchPolar: () => void;
  private inventory = useInventoryStore();
  private disposed = false;
  constructor(options: { maxSnapshotBytes?: number } = {}) {
    this.maxSnapshotBytes = options.maxSnapshotBytes ?? 8 * 1024 * 1024;
    if (!Number.isSafeInteger(this.maxSnapshotBytes) || this.maxSnapshotBytes < 0)
      throw Error('Invalid map snapshot budget');
    // The inventory publishes changed cells after commit. Deep-watching the
    // ledger would enumerate every historical cell on each production tick.
    this.unwatchPolar = watch(
      () => this.inventory.polarRevision,
      () => {
        const keys = this.inventory.polarChanges;
        if (!keys) {
          for (const listener of this.listeners) {
            listener('raster', { x: 0, z: 0, width: 18432, height: 9216 });
            for (const chart of ['north', 'south'] as const)
              listener(chart, { x: -9216, z: -9216, width: 18432, height: 18432 });
          }
          return;
        }
        for (const key of keys) {
          const match = /^polar-v1:(?:water_ice|frozen_co2):(\d+):(\d+)$/.exec(key);
          if (!match) continue;
          const col = +match[1],
            row = +match[2],
            pole = row === 0 || row === 575;
          const geo = { x: pole ? 0 : col * 16, z: row * 16, width: pole ? 18432 : 16, height: 16 };
          for (const listener of this.listeners) listener('raster', geo);
          const chart = row < 288 ? 'north' : 'south';
          const points = pole
            ? [
                { x: -16, z: -16 },
                { x: 16, z: 16 },
              ]
            : [
                projectTerrain({ x: geo.x, z: geo.z }, chart),
                projectTerrain({ x: geo.x + 16, z: geo.z }, chart),
                projectTerrain({ x: geo.x, z: geo.z + 16 }, chart),
                projectTerrain({ x: geo.x + 16, z: geo.z + 16 }, chart),
              ];
          const x = Math.min(...points.map((p) => p.x)),
            z = Math.min(...points.map((p) => p.z));
          const rect = {
            x,
            z,
            width: Math.max(...points.map((p) => p.x)) - x,
            height: Math.max(...points.map((p) => p.z)) - z,
          };
          for (const listener of this.listeners) listener(chart, rect);
        }
      },
      { flush: 'sync' }
    );
    this.unwatch = watch(
      () => this.terrain.lastUpdated,
      () => this.sync(),
      { flush: 'post' }
    );
    this.unaction = this.terrain.$onAction(({ name, args, after }) => {
      if (
        !['updateVertexData', 'updateVerticesBatch', 'updateSplatBatch', 'clearChunkData'].includes(
          name
        )
      )
        return;
      const p = address(String(args[0]));
      if (!p) return;
      const key = String(args[0]),
        before = this.terrain.chunks[key];
      // Compare even when two real visual writes share one timestamp. Metadata
      // actions can complete without claiming a visual change.
      after(() => {
        if (this.disposed) return;
        if (name === 'clearChunkData' && !before && !this.snapshots.has(key))
          this.changed(p.chart, p.x, p.z);
        else this.syncChunk(key, true, before);
      });
    }, true);
    this.sync();
  }
  runtime() {
    const { nativeCaps, interpolation } = getMapRuntimeFrame();
    return { nativeCaps, interpolation };
  }
  subscribe(listener: (chart: TerrainChart, rect: LiveMapRect) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  private changed(chart: TerrainChart, x: number, z: number): void {
    for (const listener of this.listeners)
      listener(chart, { x: x * 128, z: z * 128, width: 128, height: 128 });
  }
  invalidationDiagnostics() {
    return {
      snapshotBytes: this.snapshotBytes,
      maxSnapshotBytes: this.maxSnapshotBytes,
      snapshotEntries: this.snapshots.size,
      snapshotFallbacks: this.snapshotFallbacks,
    };
  }
  private forgetSnapshot(key: string) {
    const old = this.snapshots.get(key);
    if (old) this.snapshotBytes -= old.bytes;
    this.snapshots.delete(key);
  }
  private syncChunk(key: string, force = false, removed?: TerrainChunkData): void {
    if (this.disposed) return;
    const chunk = this.terrain.chunks[key],
      p = address(key),
      cached = this.snapshots.get(key);
    if (!p) return;
    if (!chunk) {
      const visual = cached
        ? cached.value !== null
        : removed
          ? (this.hints.get(removed)?.visual ?? true)
          : false;
      this.forgetSnapshot(key);
      if (visual) this.changed(p.chart, p.x, p.z);
      return;
    }
    const hint = this.hints.get(chunk);
    if (
      !force &&
      hint &&
      hint.stamp === chunk.updatedAt &&
      hint.width === chunk.width &&
      hint.height === chunk.height &&
      hint.vertices === chunk.vertexData &&
      hint.splats === chunk.splatOverrides &&
      hint.baseGrid === chunk.baseGrid
    )
      return;
    const shape = visualShape(chunk);
    const equal = cached ? sameVisual(chunk, shape, cached.value) : !shape.visual && !hint?.visual;
    this.hints.set(chunk, {
      stamp: chunk.updatedAt,
      width: chunk.width,
      height: chunk.height,
      vertices: chunk.vertexData,
      splats: chunk.splatOverrides,
      baseGrid: chunk.baseGrid,
      visual: shape.visual,
    });
    if (equal) return;
    // Bytes include exact numeric buffers and a conservative fixed/key bookkeeping
    // allowance. Weak hints cannot retain obsolete authority chunks or copied grids.
    const bytes =
      128 +
      key.length * 2 +
      (shape.vertices + shape.splats) * 24 +
      (shape.baseGrid?.byteLength ?? 0);
    this.forgetSnapshot(key);
    const currentChart = getMapRuntimeFrame().chart;
    const loadedKeys = new Set(
      [...(window.terrainManager?.loadedChunks.keys() ?? [])].map((k) =>
        currentChart === 'raster' ? k : `cap-aeqd-v1:${currentChart}:${k}`
      )
    );
    if (bytes <= this.maxSnapshotBytes)
      for (const candidate of this.snapshots.keys()) {
        if (this.snapshotBytes + bytes <= this.maxSnapshotBytes) break;
        if (!loadedKeys.has(candidate)) this.forgetSnapshot(candidate);
      }
    if (this.snapshotBytes + bytes <= this.maxSnapshotBytes) {
      this.snapshots.set(key, { value: copyVisual(chunk, shape), bytes });
      this.snapshotBytes += bytes;
    } else this.snapshotFallbacks++;
    // Publish after hints/cache updates so synchronous request reentry sees the new revision.
    this.changed(p.chart, p.x, p.z);
  }
  private queueCavitySync(): void {
    if (this.disposed || this.cavitySyncQueued) return;
    this.cavitySyncQueued = true;
    // Inspect after the synchronous CSG refresh has installed metadata, removed
    // old meshes and updated the native face map. One cut emits one sync.
    queueMicrotask(() => {
      this.cavitySyncQueued = false;
      if (!this.disposed) this.sync();
    });
  }
  private observeCavityScene(scene: Scene | null): void {
    if (scene === this.cavityScene) return;
    this.cavityObservers.splice(0).forEach((detach) => detach());
    this.cavityScene = scene;
    this.cavityList = [];
    this.cavityListSource = null;
    this.cavityRegistryLength = -1;
    this.cavityListDirty = true;
    this.cavityNotifications = false;
    if (!scene) return;
    const changed = (mesh: AbstractMesh) => {
      // The add event runs inside Mesh's constructor, before excavation metadata
      // is assigned. The service's stable mesh name identifies that early event.
      if (
        this.disposed ||
        (!mesh.metadata?.volumetricTerrain && !mesh.name?.startsWith('volumetric-terrain:'))
      )
        return;
      this.cavityListDirty = true;
      this.queueCavitySync();
    };
    const added = scene.onNewMeshAddedObservable?.add?.(changed);
    const removed = scene.onMeshRemovedObservable?.add?.(changed);
    const rendered = scene.onAfterRenderObservable?.add?.(() => {
      if (this.disposed || this.cavitySyncQueued) return;
      // A shader-warming replacement can become ready without creating another
      // mesh. Check only the already tracked native ownership pointers; no scene
      // search, geometry readback or cavity-list rebuild occurs per frame.
      for (const entry of this.loaded.values()) {
        const metadata = (entry.mesh as AbstractMesh | null)?.metadata;
        if (
          metadata?.volumeFaceMap !== entry.faces ||
          metadata?.volumeSourceIndices !== entry.indices
        ) {
          this.queueCavitySync();
          break;
        }
      }
    });
    if (rendered) this.cavityObservers.push(() => scene.onAfterRenderObservable.remove(rendered));
    if (added) this.cavityObservers.push(() => scene.onNewMeshAddedObservable.remove(added));
    if (removed) this.cavityObservers.push(() => scene.onMeshRemovedObservable.remove(removed));
    this.cavityNotifications = !!added && !!removed;
  }
  private cavityMeshes(): AbstractMesh[] {
    const chunks = window.terrainManager?.loadedChunks;
    const first = chunks?.values().next().value?.getMesh();
    const scene = first?.getScene?.() ?? null;
    // Bind even before the first cut: a stationary map must notice its first
    // excavation without waiting for another map request or player movement.
    this.observeCavityScene(scene);
    if (
      !chunks ||
      !scene ||
      ![...chunks.values()].some(
        (chunk) =>
          chunk.getMesh()?.metadata?.volumeSourceIndices || chunk.getMesh()?.metadata?.volumeFaceMap
      )
    )
      return [];
    const registry = scene.metadata?.excavationSurfaces;
    const registered = Array.isArray(registry);
    // The terrain service's small index avoids a scene-wide scan when available.
    // Legacy scenes scan once, then mesh lifecycle events invalidate the cache.
    const candidates = (registered ? registry : scene.meshes) as AbstractMesh[];
    if (
      !this.cavityNotifications ||
      candidates !== this.cavityListSource ||
      (registered && candidates.length !== this.cavityRegistryLength)
    )
      this.cavityListDirty = true;
    if (this.cavityListDirty) {
      this.cavityList = candidates.filter(
        (mesh) => mesh.metadata?.volumetricTerrain && !mesh.isDisposed()
      );
      this.cavityListSource = candidates;
      this.cavityRegistryLength = registered ? candidates.length : -1;
      this.cavityListDirty = false;
    }
    return this.cavityList;
  }
  sync(): void {
    if (this.disposed) return;
    const chart = getMapRuntimeFrame().chart,
      present = new Set<string>();
    // Loaded records get first claim on the bounded exact cache, independent of
    // save-object insertion order. Stable unretained hints avoid per-request thrash.
    const priority = new Set(
      [...(window.terrainManager?.loadedChunks.keys() ?? [])].map((k) =>
        chart === 'raster' ? k : `cap-aeqd-v1:${chart}:${k}`
      )
    );
    for (const key of priority) if (this.terrain.chunks[key]) this.syncChunk(key);
    for (const key of Object.keys(this.terrain.chunks)) if (!priority.has(key)) this.syncChunk(key);
    for (const key of this.snapshots.keys()) if (!this.terrain.chunks[key]) this.syncChunk(key);
    const cavities = this.cavityMeshes();
    const frame = getMapRuntimeFrame();
    for (const [key, chunk] of window.terrainManager?.loadedChunks ?? []) {
      const id = `${chart}:${key}`,
        mesh = chunk.getMesh(),
        revision = mesh?.metadata?.terrainNormalRevision ?? 0,
        faces = mesh?.metadata?.volumeFaceMap,
        indices = mesh?.metadata?.volumeSourceIndices;
      const [cx, cz] = key.split('_').map(Number);
      const cavityStamp =
        faces || indices
          ? cavities
              .filter((cavity) => {
                const p = frame.engineToNative(cavity.position);
                return (
                  p.x <= (cx + 1) * 128 &&
                  p.x + cavity.metadata.volumeWidth >= cx * 128 &&
                  p.z <= (cz + 1) * 128 &&
                  p.z + cavity.metadata.volumeDepth >= cz * 128
                );
              })
              .map((cavity) => cavity.uniqueId)
              .join(',')
          : '';
      present.add(id);
      const old = this.loaded.get(id);
      if (
        !old ||
        old.mesh !== mesh ||
        old.revision !== revision ||
        old.faces !== faces ||
        old.indices !== indices ||
        old.cavities !== cavityStamp
      ) {
        const [x, z] = key.split('_').map(Number);
        this.loaded.set(id, { mesh, revision, faces, indices, cavities: cavityStamp });
        this.changed(chart, x, z);
      }
    }
    for (const key of this.loaded.keys())
      if (!present.has(key)) {
        this.loaded.delete(key);
        const [c, x, z] = key.split(/:|_/);
        this.changed(c as TerrainChart, +x, +z);
      }
  }
  polarSpent(maxBytes: number): Readonly<Record<string, number>> {
    const snapshot: Record<string, number> = {};
    let bytes = 0;
    for (const key in this.inventory.polarSpent) {
      const value = this.inventory.polarSpent[key];
      bytes += key.length * 2 + 16;
      if (bytes > maxBytes) throw new Error('Polar map snapshot exceeds presentation budget');
      if (Number.isFinite(value) && value >= 0) snapshot[key] = value;
    }
    return snapshot;
  }
  async overview(signal: AbortSignal): Promise<LiveMapOverview | null> {
    if (signal.aborted) throw liveMapAbort();
    return new Promise((resolve, reject) => {
      const image = new Image();
      let finished = false;
      const finish = (result: LiveMapOverview | null, error?: Error) => {
        if (finished) return;
        finished = true;
        clearTimeout(timeout);
        signal.removeEventListener('abort', abort);
        image.onload = image.onerror = null;
        image.src = '';
        if (error) reject(error);
        else resolve(result);
      };
      const abort = () => finish(null, liveMapAbort());
      const timeout = setTimeout(() => finish(null), 8000);
      signal.addEventListener('abort', abort, { once: true });
      image.onload = () => {
        try {
          // Preserve original packed bytes and exact 1152x576 sampling, never rescale the DEM.
          if (image.naturalWidth !== 1152 || image.naturalHeight !== 576) return finish(null);
          const canvas = document.createElement('canvas');
          canvas.width = 1152;
          canvas.height = 576;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          if (!context) return finish(null);
          context.drawImage(image, 0, 0);
          finish({ width: 1152, height: 576, rgba: context.getImageData(0, 0, 1152, 576).data });
        } catch {
          finish(null);
        }
      };
      image.onerror = () => finish(null);
      image.src = '/resources/images/mars/mars-height-overview.png';
    });
  }
  async native(
    chart: TerrainChart,
    x: number,
    z: number,
    signal: AbortSignal
  ): Promise<LiveMapNativeTile | null> {
    if (signal.aborted) throw liveMapAbort();
    if (chart === getMapRuntimeFrame().chart) {
      const chunk = window.terrainManager?.loadedChunks.get(`${x}_${z}`),
        positions = chunk?.getMutablePositions();
      const metadata = chunk?.getMesh()?.metadata;
      if (
        chunk &&
        chunk.isFullyReady() &&
        (positions || metadata?.volumeFaceMap || metadata?.volumeSourceIndices)
      ) {
        const surfaceMask = positions
          ? nativeSurfaceMask(
              chunk.getResolution(),
              metadata?.volumeSourceIndices,
              metadata?.volumeFaceMap,
              chunk.getMesh()?.getTotalIndices?.()
            )
          : new Uint8Array((chunk.getResolution() - 1) ** 2);
        const excavationTriangles = surfaceMask
          ? await snapshotExcavationSurface(
              this.cavityMeshes(),
              x,
              z,
              getMapRuntimeFrame().engineToNative,
              signal
            )
          : undefined;
        return {
          chart,
          x,
          z,
          resolution: chunk.getResolution(),
          positions: positions?.slice(),
          surfaceMask,
          excavationTriangles,
          source: 'live',
        };
      }
    }
    if (chart !== 'raster') return null;
    if (z < 0 || z >= 72) return null;
    const saved = await this.terrain.loadPersistedChunk(`${((x % 144) + 144) % 144}_${z}`);
    if (signal.aborted) throw liveMapAbort();
    if (
      saved?.baseGrid instanceof Float32Array &&
      saved.baseGrid.length === saved.width ** 2 &&
      saved.width === saved.height &&
      saved.baseGrid.every(Number.isFinite)
    )
      return {
        chart,
        x,
        z,
        resolution: saved.width,
        baseGrid: saved.baseGrid.slice(),
        source: 'saved',
      };
    const controller = new AbortController(),
      abort = () => controller.abort();
    const timeout = setTimeout(abort, 3500);
    signal.addEventListener('abort', abort, { once: true });
    try {
      const wrapped = ((x % 144) + 144) % 144;
      const response = await fetch(`https://ashmartian.com/mars/patch_${z}_${wrapped}.raw`, {
        signal: controller.signal,
      });
      if (!response.ok) return null;
      const raw = await response.arrayBuffer();
      if (signal.aborted) throw liveMapAbort();
      // Existing gameplay contract is a 128x128 unsigned LE grid.
      return raw.byteLength === 32768 ? { chart, x, z, resolution: 128, raw, source: 'raw' } : null;
    } catch (error) {
      if (signal.aborted) throw liveMapAbort();
      return null;
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
    }
  }
  async edits(
    signal: AbortSignal,
    query?: { chart: TerrainChart; bounds: LiveMapRect; geographic: boolean; maxBytes: number }
  ): Promise<readonly LiveMapEditPatch[]> {
    if (signal.aborted) throw liveMapAbort();
    const records = new Map<string, LiveMapEditPatch>();
    const maxBytes = query?.maxBytes ?? 8 * 1024 * 1024;
    let bytes = 0;
    const matches = (key: string) => {
      const p = address(key);
      if (!p || !query) return !!p;
      const a = query.bounds,
        b = { x: p.x * 128, z: p.z * 128, width: 128, height: 128 };
      const overlap = (offset: number) =>
        a.x <= b.x + b.width + offset &&
        a.x + a.width >= b.x + offset &&
        a.z <= b.z + b.height &&
        a.z + a.height >= b.z;
      // Geographic cap queries conservatively retain cap records; their native indexing is never mistaken for a raster key.
      if (query.geographic) {
        if (p.chart === 'raster') return overlap(0) || overlap(-18432) || overlap(18432);
        const z0 = Math.max(a.z, p.chart === 'north' ? 0 : 7936),
          z1 = Math.min(a.z + a.height, p.chart === 'north' ? 1280 : 9216);
        if (z1 < z0) return false;
        const xs = [a.x, a.x + a.width];
        for (let k = Math.ceil(a.x / 4608); k * 4608 <= a.x + a.width; k++) xs.push(k * 4608);
        const points = xs.flatMap((x) => [
          projectTerrain({ x, z: z0 }, p.chart),
          projectTerrain({ x, z: z1 }, p.chart),
        ]);
        const minX = Math.min(...points.map((q) => q.x)),
          maxX = Math.max(...points.map((q) => q.x)),
          minZ = Math.min(...points.map((q) => q.z)),
          maxZ = Math.max(...points.map((q) => q.z));
        return minX <= b.x + 128 && maxX >= b.x && minZ <= b.z + 128 && maxZ >= b.z;
      }
      return p.chart === query.chart && overlap(0);
    };
    const append = (key: string, chunk: TerrainChunkData) => {
      const old = records.get(key);
      if (old)
        bytes -=
          (old.vertices.length + old.splats.length) * 24 + 128 + (old.baseGrid?.byteLength ?? 0);
      const patch = compact(key, chunk, maxBytes - bytes);
      if (patch) {
        records.set(key, patch);
        bytes +=
          (patch.vertices.length + patch.splats.length) * 24 +
          128 +
          (patch.baseGrid?.byteLength ?? 0);
      } else records.delete(key);
    };
    // A readonly cursor restores edits omitted from the in-memory atlas summary (including height-only patches).
    if (sharedActive()) {
      const store = gameSaves().database(terrainSchema).objectStore('terrain-chunks');
      for (const key of await store.getAllKeys()) {
        if (signal.aborted) throw liveMapAbort();
        if (typeof key !== 'string' || !matches(key) || this.terrain.chunks[key]) continue;
        const chunk = await store.get<TerrainChunkData>(key);
        if (chunk) append(key, chunk);
      }
    } else {
      const db = await openTerrainReader();
      try {
        if (db.objectStoreNames.contains('terrain-chunks')) {
          const store = db.transaction('terrain-chunks', 'readonly').store;
          if (
            query &&
            !query.geographic &&
            query.bounds.width <= 256 &&
            query.bounds.height <= 256
          ) {
            const a = query.bounds;
            for (let z = Math.floor(a.z / 128); z < Math.ceil((a.z + a.height) / 128); z++)
              for (let x = Math.floor(a.x / 128); x < Math.ceil((a.x + a.width) / 128); x++) {
                const key =
                  query.chart === 'raster'
                    ? `${((x % 144) + 144) % 144}_${z}`
                    : `cap-aeqd-v1:${query.chart}:${x}_${z}`;
                const chunk = this.terrain.chunks[key] ?? (await store.get(key));
                if (chunk) append(key, chunk);
              }
          } else {
            let cursor = await store.openKeyCursor();
            while (cursor) {
              if (signal.aborted) throw liveMapAbort();
              const key = String(cursor.key);
              // Keys are cheap; only materialize spatially relevant authority records, one at a time.
              if (matches(key))
                append(key, this.terrain.chunks[key] ?? (await store.get(cursor.key)));
              cursor = await cursor.continue();
            }
          }
        }
      } finally {
        db.close();
      }
    }
    // Live in-memory edits win over older durable records while the existing save finishes.
    for (const [key, chunk] of Object.entries(this.terrain.chunks)) {
      if (matches(key)) append(key, chunk);
    }
    return [...records.values()];
  }
  async *editBatches(
    signal: AbortSignal,
    options: { maxBytes: number }
  ): AsyncIterable<readonly LiveMapEditPatch[]> {
    let batch: LiveMapEditPatch[] = [],
      bytes = 0;
    const consume = (key: string, chunk: TerrainChunkData): LiveMapEditPatch | null =>
      compact(key, chunk, options.maxBytes);
    // In-memory authority wins. No Set of all world records and no all-world array is constructed.
    for (const key in this.terrain.chunks) {
      if (signal.aborted) throw liveMapAbort();
      const patch = consume(key, this.terrain.chunks[key]);
      if (!patch) continue;
      const size =
        (patch.vertices.length + patch.splats.length) * 24 +
        128 +
        (patch.baseGrid?.byteLength ?? 0);
      if (bytes + size > options.maxBytes && batch.length) {
        yield batch;
        batch = [];
        bytes = 0;
      }
      batch.push(patch);
      bytes += size;
    }
    if (batch.length) {
      yield batch;
      batch = [];
      bytes = 0;
    }
    if (sharedActive()) {
      const store = gameSaves().database(terrainSchema).objectStore('terrain-chunks');
      for (const key of await store.getAllKeys()) {
        if (signal.aborted) throw liveMapAbort();
        if (typeof key !== 'string' || this.terrain.chunks[key]) continue;
        const chunk = await store.get<TerrainChunkData>(key);
        const patch = chunk && consume(key, chunk);
        if (patch) yield [patch];
      }
      return;
    }
    const db = await openTerrainReader();
    try {
      if (!db.objectStoreNames.contains('terrain-chunks')) return;
      // Each batch uses a fresh readonly transaction. Yielding a batch never holds an IDB transaction open.
      let last: IDBValidKey | undefined;
      for (;;) {
        if (signal.aborted) throw liveMapAbort();
        const store = db.transaction('terrain-chunks', 'readonly').store;
        let cursor = await store.openKeyCursor(
          last === undefined ? undefined : IDBKeyRange.lowerBound(last, true)
        );
        let exhausted = true;
        while (cursor) {
          if (signal.aborted) throw liveMapAbort();
          const key = String(cursor.key);
          last = cursor.key;
          if (!this.terrain.chunks[key]) {
            const chunk = await store.get(cursor.key),
              patch = chunk ? consume(key, chunk) : null;
            if (patch) {
              const size =
                (patch.vertices.length + patch.splats.length) * 24 +
                128 +
                (patch.baseGrid?.byteLength ?? 0);
              if (bytes + size > options.maxBytes && batch.length) {
                // Restart this key in the next transaction, keeping only one complete input record transiently.
                last = undefined;
                const prior = await store.openKeyCursor(
                  IDBKeyRange.upperBound(cursor.key, true),
                  'prev'
                );
                last = prior?.key;
                exhausted = false;
                break;
              }
              batch.push(patch);
              bytes += size;
            }
          }
          cursor = await cursor.continue();
        }
        if (batch.length) {
          yield batch;
          batch = [];
          bytes = 0;
        }
        if (exhausted) break;
      }
    } finally {
      db.close();
    }
  }
  dispose(): void {
    this.disposed = true;
    this.unwatch();
    this.unaction();
    this.unwatchPolar();
    this.listeners.clear();
    this.snapshots.clear();
    this.snapshotBytes = 0;
    this.loaded.clear();
    this.observeCavityScene(null);
    this.hints = new WeakMap();
  }
}
