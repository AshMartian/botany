import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LiveMapJob, LiveMapSource, LiveMapTile } from '@/models/navigation/LiveMapTypes';
const execution = vi.hoisted(() => ({ runs: [] as { job: LiveMapJob; finish: () => void }[] }));
vi.mock('@/models/navigation/LiveMapExecutor', () => ({
  LiveMapExecutor: class {
    run(job: LiveMapJob, _overview: unknown, signal: AbortSignal) {
      return new Promise<LiveMapTile>((resolve, reject) => {
        const abort = () => reject(new DOMException('cancelled', 'AbortError'));
        signal.addEventListener('abort', abort, { once: true });
        execution.runs.push({
          job,
          finish: () => {
            signal.removeEventListener('abort', abort);
            resolve({
              ...job,
              rgba: new Uint8ClampedArray(job.width * job.height * 4),
              heights: new Float32Array(job.width * job.height),
              coverage: { native: 0, overview: job.width * job.height, missing: 0 },
              waterMode: 'none',
            });
          },
        });
      });
    }
    diagnostics() {
      return {};
    }
    dispose() {
      /* Adapter owns and aborts task controllers. */
    }
  },
}));
import { LiveMapTileAdapter, LiveMapCapacityError } from '@/models/navigation/LiveMapTileAdapter';
const adapters: LiveMapTileAdapter[] = [];
const request = (x: number) => ({ chart: 'raster' as const, x, z: 4, lod: 2, pixels: 64 as const });
function setup(maxQueued = 1) {
  const source: LiveMapSource = {
    overview: async () => null,
    native: async () => null,
    edits: async () => [],
  };
  const adapter = new LiveMapTileAdapter({ source, maxQueued, useWorker: false });
  adapters.push(adapter);
  return { adapter, source };
}
async function running(count: number) {
  await vi.waitFor(() => expect(execution.runs).toHaveLength(count));
}
async function flush() {
  await Promise.resolve();
  await Promise.resolve();
}
beforeEach(() => {
  execution.runs = [];
});
afterEach(() => {
  adapters.splice(0).forEach((adapter) => adapter.dispose());
  vi.restoreAllMocks();
});

it('reports typed temporary saturation and retries after a real queue slot is dequeued', async () => {
  const { adapter } = setup();
  const first = adapter.request(request(0));
  await running(1);
  const queued = adapter.request(request(1));
  const rejected = await adapter.request(request(2)).then(
    () => null,
    (error) => error
  );
  expect(rejected?.name).toBe('LiveMapCapacityError');
  expect(rejected).toBeInstanceOf(LiveMapCapacityError);
  expect(adapter.diagnostics()).toMatchObject({ active: 1, queued: 1, maxQueued: 1 });
  let retry: Promise<LiveMapTile> | undefined;
  const available = vi.fn(() => {
    retry = adapter.request(request(2));
  });
  const unsubscribe = adapter.onCapacityAvailable(available);
  execution.runs[0].finish();
  await first;
  await running(2);
  expect(available).toHaveBeenCalledOnce();
  unsubscribe();
  expect(adapter.diagnostics()).toMatchObject({ active: 1, queued: 1 });
  execution.runs[1].finish();
  await queued;
  await running(3);
  execution.runs[2].finish();
  expect((await retry)?.x).toBe(2);
});

it('notifies when the last waiter aborts queued work but not when one deduplicated waiter leaves', async () => {
  const { adapter } = setup();
  const first = adapter.request(request(0));
  await running(1);
  const a = new AbortController(),
    b = new AbortController();
  const queuedA = adapter.request(request(1), a.signal).catch((error) => error);
  const queuedB = adapter.request(request(1), b.signal).catch((error) => error);
  await expect(adapter.request(request(2))).rejects.toMatchObject({ name: 'LiveMapCapacityError' });
  const available = vi.fn();
  adapter.onCapacityAvailable(available);
  a.abort();
  await flush();
  expect((await queuedA).name).toBe('AbortError');
  expect(available).not.toHaveBeenCalled();
  expect(adapter.diagnostics().queued).toBe(1);
  b.abort();
  await flush();
  expect((await queuedB).name).toBe('AbortError');
  expect(available).toHaveBeenCalledOnce();
  expect(adapter.diagnostics().queued).toBe(0);
  execution.runs[0].finish();
  await first;
});

it('coalesces multiple queued cancellations, supports unsubscribe and clears callbacks on dispose', async () => {
  const { adapter } = setup(2);
  const first = adapter.request(request(0)).catch((error) => error);
  await running(1);
  const a = new AbortController(),
    b = new AbortController();
  const queuedA = adapter.request(request(1), a.signal).catch((error) => error);
  const queuedB = adapter.request(request(2), b.signal).catch((error) => error);
  const available = vi.fn(),
    detached = vi.fn();
  adapter.onCapacityAvailable(available);
  adapter.onCapacityAvailable(detached)();
  a.abort();
  b.abort();
  await flush();
  expect(available).toHaveBeenCalledOnce();
  expect(detached).not.toHaveBeenCalled();
  expect((await queuedA).name).toBe('AbortError');
  expect((await queuedB).name).toBe('AbortError');
  const c = new AbortController();
  const last = adapter.request(request(3), c.signal).catch((error) => error);
  c.abort();
  adapter.dispose();
  await flush();
  expect(available).toHaveBeenCalledOnce();
  expect((await last).name).toBe('AbortError');
  expect((await first).name).toBe('AbortError');
});

it('notifies when invalidation removes queued work and retains the active unrelated request', async () => {
  const { adapter } = setup();
  const first = adapter.request(request(0));
  await running(1);
  const queued = adapter.request(request(3)).catch((error) => error);
  const available = vi.fn();
  adapter.onCapacityAvailable(available);
  adapter.invalidate('raster', { x: 3 * 512 + 100, z: 4 * 512 + 100, width: 1, height: 1 });
  await flush();
  expect((await queued).name).toBe('AbortError');
  expect(available).toHaveBeenCalledOnce();
  expect(adapter.diagnostics()).toMatchObject({ active: 1, queued: 0 });
  execution.runs[0].finish();
  await first;
});

it('rejects after source sync aborts the consumer instead of enrolling an already aborted waiter', async () => {
  const { adapter, source } = setup();
  const controller = new AbortController();
  source.sync = () => controller.abort();
  const outcome = adapter.request(request(0), controller.signal).catch((error) => error);
  await expect(outcome).resolves.toMatchObject({ name: 'AbortError' });
  expect(adapter.diagnostics()).toMatchObject({
    active: 0,
    queued: 0,
    pending: 0,
    requestEpoch: 0,
  });
  expect(execution.runs).toEqual([]);
});

it('rejects after source sync disposes the adapter instead of starting work in a dead executor', async () => {
  const { adapter, source } = setup();
  source.sync = () => adapter.dispose();
  await expect(adapter.request(request(0))).rejects.toMatchObject({ name: 'AbortError' });
  expect(adapter.diagnostics()).toMatchObject({
    disposed: true,
    active: 0,
    queued: 0,
    pending: 0,
    requestEpoch: 0,
  });
  expect(execution.runs).toEqual([]);
});

it('does not advertise a freed slot that was refilled before notification', async () => {
  const { adapter } = setup();
  const first = adapter.request(request(0));
  await running(1);
  const controller = new AbortController();
  const cancelled = adapter.request(request(1), controller.signal).catch((error) => error);
  const available = vi.fn();
  adapter.onCapacityAvailable(available);
  controller.abort();
  const replacement = adapter.request(request(2));
  await flush();
  expect((await cancelled).name).toBe('AbortError');
  expect(available).not.toHaveBeenCalled();
  expect(adapter.diagnostics().queued).toBe(1);
  execution.runs[0].finish();
  await first;
  await running(2);
  expect(available).toHaveBeenCalledOnce();
  execution.runs[1].finish();
  await replacement;
});

it('does not return cached data after source sync aborts its requesting consumer', async () => {
  const { adapter, source } = setup();
  const first = adapter.request(request(0));
  await running(1);
  execution.runs[0].finish();
  await first;
  const controller = new AbortController();
  source.sync = () => controller.abort();
  await expect(adapter.request(request(0), controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  expect(adapter.diagnostics()).toMatchObject({
    active: 0,
    pending: 0,
    cacheHits: 0,
    requestEpoch: 1,
  });
  expect(execution.runs).toHaveLength(1);
});
