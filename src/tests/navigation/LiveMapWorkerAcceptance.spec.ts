import { afterEach, expect, it, vi } from 'vitest';
import { LiveMapExecutor } from '@/models/navigation/LiveMapExecutor';
import type { LiveMapJob } from '@/models/navigation/LiveMapTypes';

afterEach(() => { vi.unstubAllGlobals(); });
const flush = async () => { for (let i = 0; i < 24; i++) await Promise.resolve(); };
const job: LiveMapJob = { key: 'worker-fixture', chart: 'raster', x: 0, z: 32, lod: 0,
  width: 64, height: 64, bounds: { x: 0, z: 4096, width: 128, height: 128 }, revision: 0,
  geographic: true, paint: true, native: [], edits: [] };

it('settles every owned promise when cancellation terminates a worker, including accidental concurrent callers', async () => {
  const instances: FakeWorker[] = [];
  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    terminated = false;
    constructor() { instances.push(this); }
    postMessage() { /* Replies are deliberately withheld to expose orphaned promises. */ }
    terminate() { this.terminated = true; }
  }
  vi.stubGlobal('Worker', FakeWorker);
  const executor = new LiveMapExecutor(true), firstAbort = new AbortController();
  let secondState = 'pending';
  const first = executor.run(job, null, firstAbort.signal).catch((error) => error);
  const second = executor.run({ ...job, key: 'worker-fixture-2' }, null, new AbortController().signal)
    .then(() => { secondState = 'resolved'; }, () => { secondState = 'rejected'; });
  try {
    firstAbort.abort();
    expect(await first).toMatchObject({ name: 'AbortError' });
    await flush();
    expect(secondState, 'Reject a concurrent call up front or reject every task on worker termination; never orphan it').toBe('rejected');
    expect(instances.every((worker) => worker.terminated)).toBe(true);
  } finally { executor.dispose(); await second; }
});

it('disposal rejects a worker job, removes its abort listener and ignores a late reply', async () => {
  let worker: any;
  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    messages: any[] = [];
    terminated = false;
    constructor() { worker = this; }
    postMessage(message: unknown) { this.messages.push(message); }
    terminate() { this.terminated = true; }
  }
  vi.stubGlobal('Worker', FakeWorker);
  const executor = new LiveMapExecutor(true), controller = new AbortController();
  const remove = vi.spyOn(controller.signal, 'removeEventListener');
  const pending = executor.run(job, null, controller.signal).catch((error) => error);
  executor.dispose();
  expect(await pending).toMatchObject({ name: 'AbortError' });
  expect(worker.terminated).toBe(true);
  expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
  const id = worker.messages.find((message: any) => message.kind === 'render').id;
  worker.onmessage?.({ data: { id, tile: { revision: 999 } } });
  controller.abort();
  expect(executor.diagnostics().workerAvailable).toBe(false);
});
