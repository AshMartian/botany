import { terrainStyleDiagnostics } from '@/models/terrain/TerrainSurfaceStyle';
import { liveMapAbort, renderLiveMap } from './LiveMapRaster';
import {
  applyLiveMapOverviewBatch,
  beginLiveMapOverview,
  type LiveMapOverviewAccumulator,
} from './LiveMapOverviewAccumulator';
import type { LiveMapEditPatch, LiveMapJob, LiveMapOverview, LiveMapTile } from './LiveMapTypes';

/** Exactly one job or global transaction. No SAB/OffscreenCanvas/WebGPU dependency. */
export class LiveMapExecutor {
  private worker: Worker | null = null;
  private workerStyle: ReturnType<typeof terrainStyleDiagnostics> | null = null;
  private workerOverview: LiveMapOverview | null | undefined;
  private ordinal = 0;
  private path: 'idle' | 'worker' | 'fallback' = 'idle';
  private workerJobs = 0;
  private fallbackJobs = 0;
  private streamBatches = 0;
  private streamTransactions = 0;
  private busy = false;
  private disposed = false;
  private retained: LiveMapOverviewAccumulator | null = null;
  private retainedKey: string | null = null;
  private accumulatorBytes = 0;
  private peakAccumulatorBytes = 0;
  private active = new Map<
    number,
    { resolve: (value: any) => void; reject: (error: Error) => void; clear: () => void }
  >();
  constructor(
    private readonly useWorker = true,
    private readonly yieldControl?: () => Promise<void>
  ) {}
  private resetWorker(): void {
    this.worker?.terminate();
    this.worker = null;
    this.workerStyle = null;
    this.workerOverview = undefined;
    this.retainedKey = this.retained ? this.retained.job.key : null;
    if (!this.retained) this.accumulatorBytes = 0;
  }
  canReuseOverview(key: string): boolean {
    return this.retainedKey === key;
  }
  private ensureWorker(overview: LiveMapOverview | null): boolean {
    if (!this.useWorker || typeof Worker === 'undefined') return false;
    try {
      if (!this.worker) {
        this.worker = new Worker(new URL('./LiveMap.worker.ts', import.meta.url), {
          type: 'module',
        });
        const currentWorker = this.worker;
        this.worker.onmessage = (event) => {
          if (this.worker !== currentWorker) return;
          if (event.data.style) this.workerStyle = event.data.style;
          if (event.data.kind === 'style-memory') return;
          const task = this.active.get(event.data.id);
          if (!task) return;
          task.clear();
          this.active.delete(event.data.id);
          if (event.data.error) {
            const error = new Error(event.data.error.message);
            error.name = event.data.error.name;
            task.reject(error);
          } else task.resolve(event.data.tile ?? event.data.ack);
        };
        this.worker.onerror = () => {
          for (const task of this.active.values()) {
            task.clear();
            task.reject(new Error('Procedural map worker failed'));
          }
          this.active.clear();
          this.resetWorker();
        };
      }
      if (this.workerOverview !== overview) {
        this.worker.postMessage({ kind: 'overview', overview });
        this.workerOverview = overview;
      }
      return true;
    } catch {
      this.resetWorker();
      return false;
    }
  }
  private ask(message: object, signal: AbortSignal): Promise<any> {
    if (this.disposed || signal.aborted) return Promise.reject(liveMapAbort());
    const id = ++this.ordinal;
    return new Promise((resolve, reject) => {
      const abort = () => {
        signal.removeEventListener('abort', abort);
        this.active.delete(id);
        // No queued worker buffers survive repeated viewport cancellation.
        this.resetWorker();
        reject(liveMapAbort());
      };
      signal.addEventListener('abort', abort, { once: true });
      this.active.set(id, {
        resolve,
        reject,
        clear: () => signal.removeEventListener('abort', abort),
      });
      try {
        this.worker!.postMessage({ ...message, id });
      } catch (error) {
        this.active.delete(id);
        signal.removeEventListener('abort', abort);
        reject(error);
      }
    });
  }
  private start(): void {
    if (this.disposed) throw liveMapAbort();
    if (this.busy) throw new Error('Map executor already active');
    this.busy = true;
  }
  async run(
    job: LiveMapJob,
    overview: LiveMapOverview | null,
    signal: AbortSignal
  ): Promise<LiveMapTile> {
    this.start();
    try {
      if (signal.aborted) throw liveMapAbort();
      if (this.ensureWorker(overview)) {
        this.path = 'worker';
        this.workerJobs++;
        try {
          return await this.ask({ kind: 'render', job }, signal);
        } catch (error) {
          if (this.disposed || signal.aborted || (error as Error).name === 'AbortError')
            throw liveMapAbort();
          this.resetWorker();
        }
      }
      this.path = 'fallback';
      this.fallbackJobs++;
      return await renderLiveMap(
        job,
        overview,
        this.yieldControl,
        () => signal.aborted || this.disposed
      );
    } finally {
      this.busy = false;
    }
  }
  async streamOverview(
    job: LiveMapJob,
    overview: LiveMapOverview | null,
    batches: AsyncIterable<readonly LiveMapEditPatch[]>,
    signal: AbortSignal,
    reuse = false
  ): Promise<LiveMapTile> {
    this.start();
    this.streamTransactions++;
    try {
      if (signal.aborted) throw liveMapAbort();
      let worker = this.ensureWorker(overview);
      if (worker) {
        this.path = 'worker';
        this.workerJobs++;
        try {
          await this.ask({ kind: 'stream-start', job, reuse }, signal);
        } catch (error) {
          if (this.disposed || signal.aborted || (error as Error).name === 'AbortError')
            throw liveMapAbort();
          this.resetWorker();
          worker = false;
        }
      }
      const cancelled = () => signal.aborted || this.disposed;
      if (!worker) {
        if (reuse && this.retained?.job.key !== job.key)
          throw new Error('Retained map bake unavailable; retry');
        this.path = 'fallback';
        this.fallbackJobs++;
      }
      const accumulator = worker
        ? null
        : reuse && this.retained?.job.key === job.key
          ? this.retained
          : await beginLiveMapOverview(job, overview, this.yieldControl, cancelled);
      if (accumulator) {
        accumulator.job = job;
        accumulator.tile.revision = job.revision;
      }
      this.accumulatorBytes = job.width * job.height * 17;
      this.peakAccumulatorBytes = Math.max(this.peakAccumulatorBytes, this.accumulatorBytes);
      for await (const batch of batches) {
        if (cancelled()) throw liveMapAbort();
        if (worker) await this.ask({ kind: 'stream-batch', patches: batch }, signal);
        else
          await applyLiveMapOverviewBatch(
            accumulator!,
            batch,
            overview,
            this.yieldControl,
            cancelled
          );
        this.streamBatches++;
      }
      if (cancelled()) throw liveMapAbort();
      const tile = worker
        ? await this.ask({ kind: 'stream-finish' }, signal)
        : {
            ...accumulator!.tile,
            rgba: accumulator!.tile.rgba.slice(),
            heights: accumulator!.tile.heights.slice(),
            unavailable: accumulator!.tile.unavailable?.slice(),
          };
      this.retained = accumulator;
      this.retainedKey = job.key;
      return tile;
    } catch (error) {
      this.retained = null;
      this.retainedKey = null;
      this.resetWorker();
      throw error;
    } finally {
      this.busy = false;
    }
  }
  diagnostics() {
    const local = terrainStyleDiagnostics(),
      remote = this.workerStyle;
    return {
      styleCacheBytes: local.styleCacheBytes + (remote?.styleCacheBytes ?? 0),
      styleCacheMaxBytes: local.styleCacheMaxBytes * (this.worker ? 2 : 1),
      styleScratchBytes: local.styleScratchBytes + (remote?.styleScratchBytes ?? 0),
      styleScratchMaxBytes: local.styleScratchMaxBytes * (this.worker ? 2 : 1),
      styleGenerating: local.styleGenerating || !!remote?.styleGenerating,
      styleGenerations: local.styleGenerations + (remote?.styleGenerations ?? 0),
      workerPath: this.path,
      workerAvailable: !!this.worker,
      workerJobs: this.workerJobs,
      fallbackJobs: this.fallbackJobs,
      streamTransactions: this.streamTransactions,
      streamBatches: this.streamBatches,
      accumulatorBytes: this.accumulatorBytes,
      peakAccumulatorBytes: this.peakAccumulatorBytes,
    };
  }
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const task of this.active.values()) {
      task.clear();
      task.reject(liveMapAbort());
    }
    this.active.clear();
    this.retained = null;
    this.retainedKey = null;
    this.resetWorker();
  }
}
