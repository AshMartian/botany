import {
  chartAt,
  normalizeGeographic,
  projectTerrain,
  PLANET_WIDTH,
  PLANET_HEIGHT,
  type TerrainChart,
} from '@/models/terrain/PlanetTopology';
import { LiveMapBrowserSource } from './LiveMapBrowserSource';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import { LiveMapExecutor } from './LiveMapExecutor';
import { liveMapAbort } from './LiveMapRaster';
import type {
  LiveMapChange,
  LiveMapEditPatch,
  LiveMapJob,
  LiveMapNativeTile,
  LiveMapOverview,
  LiveMapOverviewRequest,
  LiveMapRect,
  LiveMapRequest,
  LiveMapSource,
  LiveMapTile,
} from './LiveMapTypes';
export type {
  LiveMapTile,
  LiveMapRequest,
  LiveMapOverviewRequest,
  LiveMapSource,
  LiveMapChange,
  LiveMapRect,
} from './LiveMapTypes';

/** Temporary backpressure, not a missing or permanently failed terrain tile. */
export class LiveMapCapacityError extends Error {
  constructor() {
    super('Procedural map queue is full');
    this.name = 'LiveMapCapacityError';
  }
}

export interface LiveMapAdapterOptions {
  source?: LiveMapSource;
  maxBytes?: number;
  maxSourceBytes?: number;
  maxQueued?: number;
  maxNativeTiles?: number;
  useWorker?: boolean;
  yieldControl?: () => Promise<void>;
}
type Descriptor = Omit<LiveMapJob, 'native' | 'edits' | 'revision'>;
type Waiter = {
  resolve: (tile: LiveMapTile) => void;
  reject: (error: Error) => void;
  clear: () => void;
};
type Pending = {
  descriptor: Descriptor;
  controller: AbortController;
  waiters: Set<Waiter>;
  invalidated: boolean;
};
type CacheEntry = { tile: LiveMapTile; descriptor: Descriptor; bytes: number };
const intersects = (a: LiveMapRect, b: LiveMapRect) =>
  a.x <= b.x + b.width && a.x + a.width >= b.x && a.z <= b.z + b.height && a.z + a.height >= b.z;
const limit = (n: number | undefined, fallback: number, minimum: number, maximum: number) =>
  n === undefined
    ? fallback
    : Number.isFinite(n) && n >= minimum && n <= maximum
      ? Math.floor(n)
      : (() => {
          throw new RangeError('Invalid map budget');
        })();
const sourceKey = (chart: TerrainChart, x: number, z: number) =>
  `${chart}:${chart === 'raster' ? ((x % 144) + 144) % 144 : x}:${z}`;

/** Shared presentation cache. Authority remains in the existing terrain/paint/cavity stores. */
export class LiveMapTileAdapter {
  private readonly source: LiveMapSource;
  private readonly executor: LiveMapExecutor;
  private readonly maxBytes: number;
  private readonly maxSourceBytes: number;
  private readonly maxQueued: number;
  private readonly maxNativeTiles: number;
  private cache = new Map<string, CacheEntry>();
  private nativeCache = new Map<string, { tile: LiveMapNativeTile | null; bytes: number }>();
  private cacheBytes = 0;
  private sourceBytes = 0;
  private overviewData: LiveMapOverview | null = null;
  private overviewLoaded = false;
  private editCache = new Map<string, { edits: readonly LiveMapEditPatch[]; bytes: number }>();
  private editEpoch = 0;
  private editBytes = 0;
  private readonly maxEditEntries = 32;
  private overviewBytes = 0;
  private pending = new Map<string, Pending>();
  private queue: Pending[] = [];
  private active: Pending | null = null;
  private listeners = new Set<(change: LiveMapChange) => void>();
  private capacityListeners = new Set<() => void>();
  private capacityNotificationQueued = false;
  private revision = 0;
  private disposed = false;
  private unsubscribe: (() => void) | undefined;
  private rendered = 0;
  private hits = 0;
  private nativeLoads = 0;
  private nativeJobBytes = 0;
  private peakNativeBaseJobBytes = 0;
  private peakNativeJobBytes = 0;
  private geometryBudgetSkips = 0;
  private requestEpoch = 0;
  private batchBytes = 0;
  private peakBatchBytes = 0;
  private globalDirty = new Map<string, { chart: TerrainChart; x: number; z: number }>();
  private globalKey: string | null = null;
  private polarBytes = 0;
  constructor(options: LiveMapAdapterOptions = {}) {
    this.maxBytes = limit(options.maxBytes, 16 * 1024 * 1024, 1024, 256 * 1024 * 1024);
    this.maxSourceBytes = limit(options.maxSourceBytes, 8 * 1024 * 1024, 1024, 128 * 1024 * 1024);
    this.maxQueued = limit(options.maxQueued, 24, 1, 128);
    this.maxNativeTiles = limit(options.maxNativeTiles, 16, 1, 25);
    this.source = options.source ?? new LiveMapBrowserSource();
    this.executor = new LiveMapExecutor(options.useWorker ?? true, options.yieldControl);
    this.unsubscribe = this.source.subscribe?.((chart, rect) => this.invalidate(chart, rect));
  }
  request(request: LiveMapRequest, signal?: AbortSignal): Promise<LiveMapTile> {
    const { chart, lod, seaLevel } = request;
    if (chart !== 'raster' && this.source.runtime?.().nativeCaps === false)
      return Promise.reject(new RangeError('Native cap terrain is unavailable in this runtime'));
    if (
      !['raster', 'north', 'south'].includes(chart) ||
      !Number.isInteger(lod) ||
      lod < (chart === 'raster' ? -4 : 0) ||
      lod > 8 ||
      !Number.isSafeInteger(request.x) ||
      !Number.isSafeInteger(request.z) ||
      (seaLevel !== undefined && !Number.isFinite(seaLevel))
    )
      return Promise.reject(new RangeError('Invalid map tile request'));
    const pixels = request.pixels ?? 128;
    if (![64, 128, 256].includes(pixels))
      return Promise.reject(new RangeError('Invalid map pixel size'));
    const size = 128 * 2 ** lod;
    const columns = PLANET_WIDTH / size,
      x =
        chart === 'raster' && Number.isInteger(columns)
          ? ((request.x % columns) + columns) % columns
          : request.x;
    const originX = x * size,
      originZ = request.z * size;
    if (![originX, originZ, originX + size, originZ + size].every(Number.isSafeInteger))
      return Promise.reject(new RangeError('Unsafe map tile bounds'));
    const descriptor: Descriptor = {
      key: `${chart}:${lod}:${x}:${request.z}:${pixels}:${request.paint !== false ? 1 : 0}:${seaLevel ?? 'dry'}`,
      chart,
      x,
      z: request.z,
      lod,
      width: pixels,
      height: pixels,
      bounds: { x: originX, z: originZ, width: size, height: size },
      paint: request.paint !== false,
      seaLevel,
      geographic: chart === 'raster',
    };
    return this.enqueue(descriptor, signal);
  }
  peek(request: LiveMapRequest): LiveMapTile | undefined {
    if (
      !['raster', 'north', 'south'].includes(request.chart) ||
      !Number.isInteger(request.lod) ||
      request.lod < (request.chart === 'raster' ? -4 : 0) ||
      request.lod > 8 ||
      !Number.isSafeInteger(request.x) ||
      !Number.isSafeInteger(request.z)
    )
      return undefined;
    this.source.sync?.();
    const size = 128 * 2 ** request.lod,
      columns = PLANET_WIDTH / size;
    const x =
      request.chart === 'raster' && Number.isInteger(columns)
        ? ((request.x % columns) + columns) % columns
        : request.x;
    if (
      ![x * size, request.z * size, (x + 1) * size, (request.z + 1) * size].every(
        Number.isSafeInteger
      )
    )
      return undefined;
    return this.cache.get(
      `${request.chart}:${request.lod}:${x}:${request.z}:${request.pixels ?? 128}:${request.paint !== false ? 1 : 0}:${request.seaLevel ?? 'dry'}`
    )?.tile;
  }
  overview(request: LiveMapOverviewRequest = {}, signal?: AbortSignal): Promise<LiveMapTile> {
    const width = request.width ?? 1152,
      height = request.height ?? 576;
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width < 16 ||
      height < 8 ||
      width > 1152 ||
      height > 576 ||
      (request.seaLevel !== undefined && !Number.isFinite(request.seaLevel))
    )
      return Promise.reject(new RangeError('Invalid overview request'));
    return this.enqueue(
      {
        key: `overview:${width}:${height}:${request.paint !== false ? 1 : 0}:${request.seaLevel ?? 'dry'}`,
        chart: 'raster',
        x: 0,
        z: 0,
        lod: 8,
        width,
        height,
        bounds: { x: 0, z: 0, width: PLANET_WIDTH, height: PLANET_HEIGHT },
        paint: request.paint !== false,
        seaLevel: request.seaLevel,
        geographic: true,
      },
      signal
    );
  }
  private enqueue(descriptor: Descriptor, signal?: AbortSignal): Promise<LiveMapTile> {
    if (this.disposed || signal?.aborted) return Promise.reject(liveMapAbort());
    this.source.sync?.();
    // Sync can synchronously invalidate a consumer, abort its signal or dispose
    // the shared adapter. Never enroll an already-aborted waiter or return cache.
    if (this.disposed || signal?.aborted) return Promise.reject(liveMapAbort());
    this.requestEpoch++;
    const cached = this.cache.get(descriptor.key);
    if (cached) {
      this.cache.delete(descriptor.key);
      this.cache.set(descriptor.key, cached);
      this.hits++;
      return Promise.resolve(cached.tile);
    }
    let pending = this.pending.get(descriptor.key);
    if (!pending) {
      if (this.queue.length >= this.maxQueued) return Promise.reject(new LiveMapCapacityError());
      pending = {
        descriptor,
        controller: new AbortController(),
        waiters: new Set(),
        invalidated: false,
      };
      this.pending.set(descriptor.key, pending);
      this.queue.push(pending);
    }
    const task = pending;
    const result = new Promise<LiveMapTile>((resolve, reject) => {
      const abort = () => {
        task.waiters.delete(waiter);
        signal?.removeEventListener('abort', abort);
        reject(liveMapAbort());
        if (!task.waiters.size) {
          task.controller.abort();
          this.pending.delete(task.descriptor.key);
          const queuedBefore = this.queue.length;
          this.queue = this.queue.filter((p) => p !== task);
          if (this.queue.length < queuedBefore) this.capacityFreed();
        }
      };
      const waiter = { resolve, reject, clear: () => signal?.removeEventListener('abort', abort) };
      task.waiters.add(waiter);
      signal?.addEventListener('abort', abort, { once: true });
    });
    void this.pump();
    return result;
  }
  private async pump(): Promise<void> {
    if (this.active || this.disposed) return;
    const task = this.queue.shift();
    if (!task) return;
    this.active = task;
    this.capacityFreed();
    try {
      const signal = task.controller.signal;
      if (!this.overviewLoaded) {
        const overview = await this.source.overview(signal);
        if (signal.aborted) throw liveMapAbort();
        this.overviewData = overview;
        this.overviewLoaded = true;
        this.overviewBytes =
          (overview?.rgba?.byteLength ?? 0) + (overview?.values?.byteLength ?? 0);
      }
      let tile: LiveMapTile;
      const polarSpent = this.source.polarSpent?.(this.maxSourceBytes);
      const runtime = this.source.runtime?.();
      this.polarBytes = 0;
      for (const key in polarSpent) this.polarBytes += key.length * 2 + 16;
      let completedGlobal = false;
      if (task.descriptor.key.startsWith('overview:') && this.source.editBatches) {
        const maxBatch = Math.min(768 * 1024, this.maxSourceBytes);
        const reuse =
          this.globalKey === task.descriptor.key &&
          this.executor.canReuseOverview(task.descriptor.key);
        const dirty = [...this.globalDirty.values()];
        const batches = async function* (this: LiveMapTileAdapter) {
          const incremental = async function* (this: LiveMapTileAdapter) {
            for (const point of dirty) {
              const patches = await this.source.edits(signal, {
                chart: point.chart,
                bounds: { x: point.x * 128, z: point.z * 128, width: 128, height: 128 },
                geographic: false,
                maxBytes: maxBatch,
              });
              yield [
                patches.find(
                  (patch) =>
                    patch.chart === point.chart && patch.x === point.x && patch.z === point.z
                ) ?? { ...point, resolution: 128, vertices: [], splats: [] },
              ];
            }
          };
          for await (const batch of reuse
            ? incremental.call(this)
            : this.source.editBatches!(signal, { maxBytes: maxBatch })) {
            if (signal.aborted || task.invalidated) throw liveMapAbort();
            const bytes = batch.reduce(
              (sum, patch) =>
                sum +
                (patch.vertices.length + patch.splats.length) * 24 +
                128 +
                (patch.baseGrid?.byteLength ?? 0),
              0
            );
            if (bytes > maxBatch)
              throw new Error('Saved map edit batch exceeds presentation budget');
            this.batchBytes = bytes;
            this.peakBatchBytes = Math.max(this.peakBatchBytes, bytes);
            yield batch;
            this.batchBytes = 0;
          }
        };
        tile = await this.executor.streamOverview(
          {
            ...task.descriptor,
            native: [],
            edits: [],
            polarSpent,
            ...runtime,
            revision: this.revision,
          },
          this.overviewData,
          batches.call(this),
          signal,
          reuse
        );
        completedGlobal = true;
      } else {
        const editKey = `${task.descriptor.chart}:${task.descriptor.bounds.x}:${task.descriptor.bounds.z}:${task.descriptor.bounds.width}:${task.descriptor.bounds.height}`;
        let editEntry = this.editCache.get(editKey);
        if (!editEntry) {
          const edits = await this.source.edits(signal, {
            chart: task.descriptor.chart,
            bounds: task.descriptor.bounds,
            geographic: task.descriptor.geographic,
            maxBytes: this.maxSourceBytes,
          });
          if (signal.aborted || task.invalidated) throw liveMapAbort();
          // Compact sparse edit inputs are bounded separately; reject an oversized job rather than silently dropping saved edits.
          const bytes = edits.reduce(
            (sum, patch) =>
              sum +
              patch.vertices.length * 24 +
              patch.splats.length * 24 +
              128 +
              (patch.baseGrid?.byteLength ?? 0),
            0
          );
          if (bytes > this.maxSourceBytes)
            throw new Error('Saved map edit index exceeds presentation budget');
          editEntry = { edits, bytes };
          this.editCache.set(editKey, editEntry);
          this.editBytes += bytes;
          while (
            (this.editBytes > this.maxSourceBytes || this.editCache.size > this.maxEditEntries) &&
            this.editCache.size
          ) {
            const [key, entry] = this.editCache.entries().next().value!;
            this.editCache.delete(key);
            this.editBytes -= entry.bytes;
          }
        } else {
          this.editCache.delete(editKey);
          this.editCache.set(editKey, editEntry);
        }
        const edits = editEntry.edits;
        const native: LiveMapNativeTile[] = [];
        for (const target of this.nativeTargets(task.descriptor)) {
          if (signal.aborted) throw liveMapAbort();
          const key = sourceKey(target.chart, target.x, target.z);
          let entry = this.nativeCache.get(key);
          if (!entry) {
            this.nativeLoads++;
            const tile = await this.source.native(target.chart, target.x, target.z, signal);
            if (signal.aborted) throw liveMapAbort();
            entry = {
              tile,
              bytes:
                (tile?.positions?.byteLength ?? 0) +
                (tile?.raw?.byteLength ?? 0) +
                (tile?.baseGrid?.byteLength ?? 0) +
                (tile?.surfaceMask?.byteLength ?? 0) +
                (tile?.excavationTriangles?.byteLength ?? 0) +
                128,
            };
            this.nativeCache.set(key, entry);
            this.sourceBytes += entry.bytes;
            this.trimSources();
          } else {
            this.nativeCache.delete(key);
            this.nativeCache.set(key, entry);
          }
          if (entry.tile) native.push(entry.tile);
        }
        // Cache eviction cannot free snapshots retained by this job. Reserve both
        // payload and worst-case spatial-index storage before cloning to the worker.
        const payloadBytes = (t: LiveMapNativeTile) =>
          (t.positions?.byteLength ?? 0) +
          (t.raw?.byteLength ?? 0) +
          (t.baseGrid?.byteLength ?? 0) +
          (t.surfaceMask?.byteLength ?? 0) +
          128;
        let jobBytes = native.reduce((sum, t) => sum + payloadBytes(t), 0);
        this.peakNativeBaseJobBytes = Math.max(this.peakNativeBaseJobBytes, jobBytes);
        let geometryBytes = 0;
        for (let i = 0; i < native.length; i++) {
          const triangles = native[i].excavationTriangles;
          if (!triangles) continue;
          const count = triangles.length / 9;
          const reserve =
            triangles.byteLength + (8193 + count + Math.min(262144, count * 4096)) * 4;
          if (geometryBytes + reserve > this.maxSourceBytes) {
            native[i] = { ...native[i], excavationTriangles: undefined };
            this.geometryBudgetSkips++;
          } else {
            geometryBytes += reserve;
            jobBytes += reserve;
          }
        }
        this.nativeJobBytes = jobBytes;
        this.peakNativeJobBytes = Math.max(this.peakNativeJobBytes, jobBytes);
        if (task.invalidated || signal.aborted) throw liveMapAbort();
        tile = await this.executor.run(
          { ...task.descriptor, native, edits, polarSpent, ...runtime, revision: this.revision },
          this.overviewData,
          signal
        );
      }
      if (task.invalidated || signal.aborted || this.disposed) throw liveMapAbort();
      if (completedGlobal) {
        this.globalKey = task.descriptor.key;
        this.globalDirty.clear();
      }
      const bytes =
        tile.rgba.byteLength + tile.heights.byteLength + (tile.unavailable?.byteLength ?? 0);
      if (bytes <= this.maxBytes) {
        this.cache.set(tile.key, { tile, bytes, descriptor: task.descriptor });
        this.cacheBytes += bytes;
        while (this.cacheBytes > this.maxBytes) {
          const [key, first] = this.cache.entries().next().value!;
          this.cache.delete(key);
          this.cacheBytes -= first.bytes;
        }
      }
      this.rendered++;
      for (const waiter of task.waiters) {
        waiter.clear();
        waiter.resolve(tile);
      }
    } catch (error) {
      for (const waiter of task.waiters) {
        waiter.clear();
        waiter.reject(error instanceof Error ? error : new Error(String(error)));
      }
    } finally {
      this.batchBytes = 0;
      task.waiters.clear();
      if (this.pending.get(task.descriptor.key) === task) this.pending.delete(task.descriptor.key);
      this.active = null;
      void this.pump();
    }
  }
  private trimSources(): void {
    while (this.sourceBytes > this.maxSourceBytes && this.nativeCache.size) {
      const [key, first] = this.nativeCache.entries().next().value!;
      this.nativeCache.delete(key);
      this.sourceBytes -= first.bytes;
    }
  }
  private nativeTargets(descriptor: Descriptor): { chart: TerrainChart; x: number; z: number }[] {
    if (descriptor.lod > 1) return [];
    const targets = new Map<string, { chart: TerrainChart; x: number; z: number }>();
    // Centre first, then a bounded 5x5 cover catches nonlinear polar chart changes.
    const offsets = [0.5, 0.001, 0.999, 0.25, 0.75];
    for (const oz of offsets)
      for (const ox of offsets) {
        let chart = descriptor.chart,
          p = {
            x: descriptor.bounds.x + descriptor.bounds.width * ox,
            z: descriptor.bounds.z + descriptor.bounds.height * oz,
          };
        if (descriptor.geographic) {
          const geographic = normalizeGeographic(p);
          chart = this.source.runtime?.().nativeCaps === false ? 'raster' : chartAt(geographic);
          p = projectTerrain(geographic, chart);
        }
        const x = Math.floor(p.x / 128),
          z = Math.floor(p.z / 128),
          key = sourceKey(chart, x, z);
        if (targets.size < this.maxNativeTiles) targets.set(key, { chart, x, z });
      }
    return [...targets.values()];
  }
  invalidate(chart: TerrainChart, rect: LiveMapRect): void {
    if (
      !['raster', 'north', 'south'].includes(chart) ||
      ![rect.x, rect.z, rect.width, rect.height].every(Number.isFinite) ||
      rect.width < 0 ||
      rect.height < 0
    )
      throw new RangeError('Invalid map dirty rectangle');
    if (this.disposed) return;
    this.revision++;
    this.editEpoch++;
    this.editCache.clear();
    this.editBytes = 0;
    if (this.globalKey) {
      const x0 = Math.floor(rect.x / 128),
        z0 = Math.floor(rect.z / 128),
        x1 = Math.floor((rect.x + rect.width) / 128),
        z1 = Math.floor((rect.z + rect.height) / 128);
      if ((x1 - x0 + 1) * (z1 - z0 + 1) > 256) {
        this.globalKey = null;
        this.globalDirty.clear();
      } else
        for (let z = z0; z <= z1; z++)
          for (let x = x0; x <= x1; x++) {
            const point = { chart, x: chart === 'raster' ? ((x % 144) + 144) % 144 : x, z };
            this.globalDirty.set(sourceKey(point.chart, point.x, point.z), point);
            if (this.globalDirty.size > 256) {
              this.globalKey = null;
              this.globalDirty.clear();
              break;
            }
          }
    }
    const halo = { x: rect.x - 2, z: rect.z - 2, width: rect.width + 4, height: rect.height + 4 };
    const affected = (d: Descriptor) =>
      d.geographic
        ? chart !== 'raster' ||
          intersects(d.bounds, halo) ||
          intersects({ ...d.bounds, x: d.bounds.x - PLANET_WIDTH }, halo) ||
          intersects({ ...d.bounds, x: d.bounds.x + PLANET_WIDTH }, halo)
        : d.chart === chart && intersects(d.bounds, halo);
    for (const [key, entry] of this.cache)
      if (affected(entry.descriptor)) {
        this.cache.delete(key);
        this.cacheBytes -= entry.bytes;
      }
    for (const [key, entry] of this.nativeCache) {
      const [c, x, z] = key.split(':');
      const bounds = { x: +x * 128, z: +z * 128, width: 128, height: 128 };
      if (
        c === chart &&
        (intersects(bounds, halo) ||
          (chart === 'raster' &&
            (intersects({ ...bounds, x: bounds.x - PLANET_WIDTH }, halo) ||
              intersects({ ...bounds, x: bounds.x + PLANET_WIDTH }, halo))))
      ) {
        this.nativeCache.delete(key);
        this.sourceBytes -= entry.bytes;
      }
    }
    const queuedBefore = this.queue.length;
    for (const [key, pending] of this.pending)
      if (affected(pending.descriptor)) {
        pending.invalidated = true;
        pending.controller.abort();
        this.pending.delete(key);
        for (const waiter of pending.waiters) {
          waiter.clear();
          waiter.reject(liveMapAbort());
        }
        pending.waiters.clear();
        this.queue = this.queue.filter((task) => task !== pending);
      }
    if (this.queue.length < queuedBefore) this.capacityFreed();
    for (const listener of this.listeners)
      listener({ chart, rect: { ...rect }, revision: this.revision });
  }
  /** One coalesced notification after real queued work frees capacity. No polling
   * or completion retry loop; consumers retry only their temporary capacity waits.
   */
  private capacityFreed(): void {
    if (this.disposed || this.capacityNotificationQueued || !this.capacityListeners.size) return;
    this.capacityNotificationQueued = true;
    queueMicrotask(() => {
      this.capacityNotificationQueued = false;
      if (this.disposed || this.queue.length >= this.maxQueued) return;
      for (const listener of [...this.capacityListeners]) {
        if (this.disposed || this.queue.length >= this.maxQueued) break;
        if (!this.capacityListeners.has(listener)) continue;
        try {
          listener();
        } catch (error) {
          // A consumer callback must not reject unrelated render work or prevent
          // other waiting consumers from hearing about the newly available slot.
          console.error('Map capacity listener failed', error);
        }
      }
    });
  }
  onCapacityAvailable(listener: () => void): () => void {
    if (this.disposed) return () => undefined;
    this.capacityListeners.add(listener);
    return () => {
      this.capacityListeners.delete(listener);
    };
  }
  subscribe(listener: (change: LiveMapChange) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  diagnostics() {
    return {
      revision: this.revision,
      requestEpoch: this.requestEpoch,
      residentBytes: this.cacheBytes,
      cachedBytes: this.cacheBytes,
      sourceBytes: this.sourceBytes,
      overviewBytes: this.overviewBytes,
      editBytes: this.editBytes,
      editEntries: this.editCache.size,
      maxEditEntries: this.maxEditEntries,
      polarBytes: this.polarBytes,
      batchBytes: this.batchBytes,
      peakBatchBytes: this.peakBatchBytes,
      maxBatchBytes: Math.min(768 * 1024, this.maxSourceBytes),
      maxBytes: this.maxBytes,
      maxSourceBytes: this.maxSourceBytes,
      maxQueued: this.maxQueued,
      maxNativeTiles: this.maxNativeTiles,
      cacheEntries: this.cache.size,
      sourceEntries: this.nativeCache.size,
      queued: this.queue.length,
      active: this.active ? 1 : 0,
      pending: this.pending.size,
      rendered: this.rendered,
      cacheHits: this.hits,
      nativeLoads: this.nativeLoads,
      nativeJobBytes: this.nativeJobBytes,
      peakNativeJobBytes: this.peakNativeJobBytes,
      maxNativeJobBytes: this.peakNativeBaseJobBytes + this.maxSourceBytes,
      maxExcavationJobBytes: this.maxSourceBytes,
      geometryBudgetSkips: this.geometryBudgetSkips,
      disposed: this.disposed,
      ...this.source.invalidationDiagnostics?.(),
      ...this.executor.diagnostics(),
    };
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.unsubscribe?.();
    for (const task of this.pending.values()) {
      task.controller.abort();
      for (const w of task.waiters) {
        w.clear();
        w.reject(liveMapAbort());
      }
      task.waiters.clear();
    }
    this.pending.clear();
    this.queue = [];
    this.cache.clear();
    this.nativeCache.clear();
    this.cacheBytes = this.sourceBytes = 0;
    this.editCache.clear();
    this.editBytes = 0;
    this.overviewData = null;
    this.overviewBytes = 0;
    this.listeners.clear();
    this.capacityListeners.clear();
    this.executor.dispose();
    this.source.dispose?.();
  }
}
let shared: LiveMapTileAdapter | null = null;
let sharedCleanup: (() => void) | null = null;
export function resetLiveMapTileAdapter(): void {
  sharedCleanup?.();
  sharedCleanup = null;
  shared?.dispose();
  shared = null;
}
export function getLiveMapTileAdapter(): LiveMapTileAdapter {
  if (shared?.diagnostics().disposed) resetLiveMapTileAdapter();
  if (!shared) {
    const low = useAppStore().isMobile || usePerformanceStore().quality === 'low';
    shared = new LiveMapTileAdapter({
      maxBytes: (low ? 8 : 24) * 1024 * 1024,
      maxSourceBytes: (low ? 4 : 8) * 1024 * 1024,
    });
    const instance = shared,
      scene = globalThis.scene;
    if (scene) {
      const observer = scene.onDisposeObservable.addOnce(() => {
        if (shared === instance) resetLiveMapTileAdapter();
        else instance.dispose();
      });
      sharedCleanup = () => scene.onDisposeObservable.remove(observer);
    }
  }
  return shared;
}
