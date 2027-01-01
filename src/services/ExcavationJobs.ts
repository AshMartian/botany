import { ExcavationRefused } from '@/models/terrain/ExcavationErrors';
import type {
  ExcavationJob,
  ExcavationJobReply,
  ExcavationJobValue,
} from '@/models/terrain/ExcavationJob';
export interface ExcavationWorker {
  postMessage(message: unknown): void;
  terminate(): void;
  onmessage: ((event: MessageEvent<ExcavationJobReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
}
export class ExcavationPending extends Error {
  constructor() {
    super('Preparing terrain · excavation and reserves retained.');
  }
}
interface Entry {
  id: number;
  value?: unknown;
  error?: Error;
  failedAt?: number;
  promise: Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer?: ReturnType<typeof setTimeout>;
}
/** One worker, bounded in-flight work and prepared results. Never run WASM on a browser fallback. */
export class ExcavationJobs {
  private worker?: ExcavationWorker;
  private entries = new Map<string, Entry>();
  private serial = 0;
  private disposed = false;
  readonly diagnostics = {
    pendingJobs: 0,
    completed: 0,
    failed: 0,
    cancelled: 0,
    maxElapsedMs: 0,
    lastElapsedMs: 0,
    phases: {} as import('@/models/terrain/TerrainWork').TerrainWorkTimings,
  };
  latest?: Omit<ExcavationJobReply, 'value'>;
  constructor(
    private factory: () => ExcavationWorker = () =>
      new Worker(new URL('../models/terrain/Excavation.worker.ts', import.meta.url), {
        type: 'module',
      })
  ) {}
  private fail(error: Error, cancelled = false) {
    this.diagnostics.pendingJobs = 0;
    this.worker?.terminate();
    this.worker = undefined;
    for (const entry of this.entries.values()) {
      clearTimeout(entry.timer);
      if (entry.value === undefined && !entry.error) {
        if (cancelled) this.diagnostics.cancelled++;
        else this.diagnostics.failed++;
        entry.failedAt = Date.now();
        entry.error = error;
        entry.reject(error);
      }
    }
  }
  // Native grids are structured-cloned once, never JSON-encoded on every pending frame.
  readView(identity: string, snapshot: () => import('@/models/terrain/ExcavationView').ViewJob) {
    const key = 'view:' + identity;
    const entry = this.request(key, snapshot);
    if (entry.error) throw entry.error;
    if (entry.value === undefined) throw new ExcavationPending();
    this.entries.delete(key);
    return entry.value as import('@/models/terrain/ExcavationView').ViewResult;
  }
  private request(key: string, snapshot?: () => ExcavationJob): Entry {
    if (this.disposed) throw new Error('Excavation scene closed.');
    const existing = this.entries.get(key);
    if (
      existing &&
      (!existing.error ||
        existing.error instanceof ExcavationRefused ||
        Date.now() - (existing.failedAt ?? 0) < 5000)
    )
      return existing;
    if (existing) this.entries.delete(key);
    if ([...this.entries.values()].filter((e) => e.value === undefined && !e.error).length >= 4)
      throw new ExcavationPending();
    if (!this.worker) {
      try {
        this.worker = this.factory();
      } catch {
        throw new Error('Terrain worker unavailable · existing terrain retained.');
      }
      const owner = this.worker;
      owner.onmessage = ({ data }: MessageEvent<ExcavationJobReply>) => {
        if (this.worker !== owner) return;
        const entry = [...this.entries.values()].find((e) => e.id === data.id);
        if (!entry || entry.error || entry.value !== undefined) return;
        clearTimeout(entry.timer);
        this.diagnostics.pendingJobs = Math.max(0, this.diagnostics.pendingJobs - 1);
        this.latest = {
          id: data.id,
          error: data.error,
          fatal: data.fatal,
          elapsedMs: data.elapsedMs,
          timings: data.timings,
        };
        if (data.fatal) {
          // Latch this failed geometry, retire the damaged worker and reject
          // queued requests atomically. Other work may retry on a fresh instance.
          entry.failedAt = Date.now();
          entry.error = new ExcavationRefused(
            'Terrain geometry refused · existing terrain retained.'
          );
          this.diagnostics.failed++;
          entry.reject(entry.error);
          this.fail(new Error('Terrain worker restarted · existing terrain retained.'));
          return;
        }
        if (data.elapsedMs !== undefined) {
          this.diagnostics.completed++;
          this.diagnostics.lastElapsedMs = data.elapsedMs;
          this.diagnostics.maxElapsedMs = Math.max(this.diagnostics.maxElapsedMs, data.elapsedMs);
          for (const [phase, value] of Object.entries(data.timings ?? {})) {
            const total = (this.diagnostics.phases[phase] ??= { calls: 0, totalMs: 0, maxMs: 0 });
            total.calls += value.calls;
            total.totalMs += value.totalMs;
            total.maxMs = Math.max(total.maxMs, value.maxMs);
          }
        }
        if (data.error || data.value === undefined) {
          this.diagnostics.failed++;
          entry.failedAt = Date.now();
          entry.error = data.refused
            ? new ExcavationRefused(data.error || 'Terrain work refused.')
            : new Error(data.error || 'Invalid terrain worker result.');
          entry.reject(entry.error);
        } else {
          entry.value = data.value;
          entry.resolve(data.value);
        }
      };
      owner.onerror = () => {
        if (this.worker === owner)
          this.fail(new Error('Terrain worker failed · existing terrain retained.'));
      };
      owner.onmessageerror = () => {
        if (this.worker === owner)
          this.fail(new Error('Terrain worker response unreadable · existing terrain retained.'));
      };
    }
    let resolve!: Entry['resolve'], reject!: Entry['reject'];
    const promise = new Promise<unknown>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    // Automatic machines poll synchronously; an unobserved rejected job must not leak.
    void promise.catch(() => undefined);
    const entry: Entry = { id: ++this.serial, promise, resolve, reject };
    this.entries.set(key, entry);
    this.diagnostics.pendingJobs++;
    while (this.entries.size > 12) {
      const oldest = [...this.entries].find(([, e]) => e.value !== undefined || e.error);
      if (!oldest) break;
      this.entries.delete(oldest[0]);
    }
    const owner = this.worker;
    entry.timer = setTimeout(() => {
      if (this.worker === owner && !entry.error && entry.value === undefined)
        this.fail(new Error('Terrain calculation timed out · existing terrain retained.'));
    }, 30000);
    try {
      // The canonical key also provides a detached, proxy-free immutable snapshot.
      // Pinia payloads cannot be sent directly through structured clone.
      this.worker.postMessage({ id: entry.id, job: snapshot ? snapshot() : JSON.parse(key) });
    } catch {
      this.fail(new Error('Terrain worker request failed · existing terrain retained.'));
    }
    return entry;
  }
  read<J extends ExcavationJob>(job: J, consume = false): ExcavationJobValue<J> {
    const key = JSON.stringify(job);
    const entry = this.request(key);
    if (entry.error) throw entry.error;
    if (entry.value === undefined) throw new ExcavationPending();
    if (consume) this.entries.delete(key);
    return entry.value as ExcavationJobValue<J>;
  }
  async prepare<J extends ExcavationJob>(job: J): Promise<ExcavationJobValue<J>> {
    return (await this.request(JSON.stringify(job)).promise) as ExcavationJobValue<J>;
  }
  dispose() {
    this.disposed = true;
    this.fail(new Error('Excavation scene closed.'), true);
    this.entries.clear();
  }
}
