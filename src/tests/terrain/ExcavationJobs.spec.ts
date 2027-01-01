import { ExcavationRefused } from '@/models/terrain/ExcavationErrors';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { reactive } from 'vue';
import {
  ExcavationJobs,
  ExcavationPending,
  type ExcavationWorker,
} from '@/services/ExcavationJobs';
import { newExcavation } from '@/models/terrain/ExcavationState';
import type { ExcavationJob } from '@/models/terrain/ExcavationJob';
class FakeWorker implements ExcavationWorker {
  onmessage: ExcavationWorker['onmessage'] = null;
  onerror: ExcavationWorker['onerror'] = null;
  onmessageerror: ExcavationWorker['onmessageerror'] = null;
  posts: { id: number; job: ExcavationJob }[] = [];
  terminate = vi.fn();
  postMessage(message: { id: number; job: ExcavationJob }) {
    this.posts.push(structuredClone(message));
  }
  reply(index = 0, value: unknown = newExcavation()) {
    this.onmessage?.({ data: { id: this.posts[index].id, value } } as MessageEvent);
  }
}
const job = (id = 'first'): Extract<ExcavationJob, { kind: 'support' }> => ({
  kind: 'support',
  state: newExcavation(),
  seeds: [],
  id,
});
afterEach(() => vi.useRealTimers());
describe('worker-owned terrain preparation', () => {
  it('posts a detached nested reactive snapshot and never computes or publishes on the caller', async () => {
    const worker = new FakeWorker(),
      jobs = new ExcavationJobs(() => worker),
      input = reactive(job());
    const result = jobs.prepare(input);
    expect(worker.posts).toHaveLength(1);
    if (input.kind === 'support') input.state.removedVolume = 9;
    expect((worker.posts[0].job as any).state.removedVolume).toBe(0);
    let accepted = false;
    void result.then(() => (accepted = true));
    await Promise.resolve();
    expect(accepted).toBe(false);
    worker.reply();
    expect(await result).toEqual(newExcavation());
    jobs.dispose();
  });
  it('deduplicates pending inputs and refuses a different source revision, support or chart result', () => {
    const worker = new FakeWorker(),
      jobs = new ExcavationJobs(() => worker),
      input = job();
    expect(() => jobs.read(input)).toThrow(ExcavationPending);
    expect(() => jobs.read(job())).toThrow(ExcavationPending);
    expect(worker.posts).toHaveLength(1);
    worker.reply();
    const newer = job();
    (newer as any).state.manualRemainder = 0.375;
    expect(() => jobs.read(newer)).toThrow(ExcavationPending);
    expect(worker.posts).toHaveLength(2);
    jobs.dispose();
  });
  it('consumes a prepared result once so a rejected save cannot reuse a mutated award', () => {
    const worker = new FakeWorker(),
      jobs = new ExcavationJobs(() => worker),
      input = job();
    expect(() => jobs.read(input)).toThrow(ExcavationPending);
    worker.reply();
    jobs.read(input, true).manualRemainder = 0.9;
    expect(() => jobs.read(input, true)).toThrow(ExcavationPending);
    expect(worker.posts).toHaveLength(2);
    worker.reply(1);
    expect(jobs.read(input, true).manualRemainder).toBe(0);
    jobs.dispose();
  });
  it('serializes a consumed prepared history once and evicts that exact canonical key', () => {
    const worker = new FakeWorker(),
      jobs = new ExcavationJobs(() => worker),
      snapshot = job();
    const encode = vi.fn(() => snapshot),
      input = Object.assign({ ...snapshot }, { toJSON: encode });
    expect(() => jobs.read(input)).toThrow(ExcavationPending);
    worker.reply();
    encode.mockClear();
    expect(jobs.read(input, true)).toEqual(newExcavation());
    expect(encode).toHaveBeenCalledTimes(1);
    expect(() => jobs.read(input)).toThrow(ExcavationPending);
    expect(worker.posts).toHaveLength(2);
    jobs.dispose();
  });
  it.each(['error', 'timeout', 'messageerror'] as const)(
    'retains state and retries the exact payload after %s',
    async (kind) => {
      vi.useFakeTimers();
      const workers: FakeWorker[] = [];
      const jobs = new ExcavationJobs(() => {
        const w = new FakeWorker();
        workers.push(w);
        return w;
      });
      const input = job(),
        pending = jobs.prepare(input);
      if (kind === 'timeout') vi.advanceTimersByTime(30000);
      else if (kind === 'error') workers[0].onerror?.({} as ErrorEvent);
      else workers[0].onmessageerror?.({} as MessageEvent);
      await expect(pending).rejects.toThrow(/retained/);
      expect(workers[0].terminate).toHaveBeenCalledOnce();
      expect((input as any).state).toEqual(newExcavation());
      vi.advanceTimersByTime(5001);
      const retry = jobs.prepare(input);
      expect(workers).toHaveLength(2);
      workers[1].reply();
      expect(await retry).toEqual(newExcavation());
      jobs.dispose();
    }
  );
  it('bounds the active queue and ignores out-of-order / unknown replies', () => {
    const worker = new FakeWorker(),
      jobs = new ExcavationJobs(() => worker);
    for (let i = 0; i < 8; i++) expect(() => jobs.read(job(String(i)))).toThrow(ExcavationPending);
    expect(worker.posts).toHaveLength(4);
    worker.reply(2);
    expect(jobs.read(job('2'))).toEqual(newExcavation());
    expect(() => jobs.read(job('new'))).toThrow(ExcavationPending);
    expect(worker.posts).toHaveLength(5);
    jobs.dispose();
  });
  it('terminates pending work on scene disposal and refuses late results', async () => {
    const worker = new FakeWorker(),
      jobs = new ExcavationJobs(() => worker),
      input = job();
    const result = jobs.prepare(input);
    jobs.dispose();
    worker.reply();
    await expect(result).rejects.toThrow(/closed/);
    expect(() => jobs.read(input)).toThrow(/closed/);
  });
});

it('snapshots typed grids once per view and never publishes a late result for a new origin', () => {
  const worker = new FakeWorker(),
    jobs = new ExcavationJobs(() => worker);
  const positions = new Float32Array([0, 11, 0]);
  const snapshot = vi.fn(() => ({
    kind: 'view' as const,
    sectors: [],
    masks: [],
    grids: [{ origin: { x: 0, y: 0, z: 0 }, resolution: 2, size: 1, positions }],
  }));
  const poll = (key: string) => jobs.readView(key, snapshot);
  expect(() => poll('before')).toThrow(ExcavationPending);
  positions[1] = 27;
  expect(() => poll('before')).toThrow(ExcavationPending);
  expect(snapshot).toHaveBeenCalledTimes(1);
  const sent = worker.posts[0].job;
  if (sent.kind !== 'view') throw new Error('expected a view job');
  expect(ArrayBuffer.isView(sent.grids[0].positions)).toBe(true);
  expect(Array.from(sent.grids[0].positions)).toEqual([0, 11, 0]);
  expect(() => poll('after')).toThrow(ExcavationPending);
  worker.reply(0, { parts: { stale: true } });
  expect(() => poll('after')).toThrow(ExcavationPending);
  worker.reply(1, { parts: { current: true } });
  expect(poll('after').parts).toEqual({ current: true });
  expect(snapshot).toHaveBeenCalledTimes(2);
  jobs.dispose();
});

it('retains a deterministic worker refusal until its geometry input changes', () => {
  vi.useFakeTimers();
  const worker = new FakeWorker(),
    jobs = new ExcavationJobs(() => worker),
    input = job();
  expect(() => jobs.read(input)).toThrow(ExcavationPending);
  worker.onmessage?.({
    data: { id: worker.posts[0].id, error: 'Backfill unavailable here', refused: true },
  } as MessageEvent);
  for (let i = 0; i < 3; i++) {
    vi.advanceTimersByTime(6000);
    expect(() => jobs.read(input)).toThrow(ExcavationRefused);
  }
  expect(worker.posts).toHaveLength(1);
  const changed = job();
  changed.state.removedVolume = 1;
  expect(() => jobs.read(changed)).toThrow(ExcavationPending);
  expect(worker.posts).toHaveLength(2);
  jobs.dispose();
});

it('retires a trapped WASM worker without retrying the failed input or accepting queued terrain', async () => {
  vi.useFakeTimers();
  const workers: FakeWorker[] = [];
  const jobs = new ExcavationJobs(() => {
    const w = new FakeWorker();
    workers.push(w);
    return w;
  });
  const input = job('trap'),
    queued = job('queued');
  const first = jobs.prepare(input),
    second = jobs.prepare(queued);
  const refusedFirst = expect(first).rejects.toThrow(ExcavationRefused);
  const refusedSecond = expect(second).rejects.toThrow('Terrain worker restarted');
  workers[0].onmessage?.({
    data: { id: workers[0].posts[0].id, error: 'memory access out of bounds', fatal: true },
  } as MessageEvent);
  await refusedFirst;
  await refusedSecond;
  expect(workers[0].terminate).toHaveBeenCalledTimes(1);
  expect(jobs.diagnostics.pendingJobs).toBe(0);
  expect(() => jobs.read(input)).toThrow(ExcavationRefused);
  expect(workers).toHaveLength(1);
  vi.advanceTimersByTime(5001);
  const next = jobs.prepare(queued);
  expect(workers).toHaveLength(2);
  workers[0].reply(0); // Late callbacks from retired work cannot affect the new owner.
  workers[0].onerror?.({} as ErrorEvent);
  workers[0].onmessageerror?.({} as MessageEvent);
  expect(workers[1].terminate).not.toHaveBeenCalled();
  expect(jobs.diagnostics.pendingJobs).toBe(1);
  workers[1].reply(0);
  expect(await next).toEqual(newExcavation());
  expect(jobs.latest?.fatal).not.toBe(true);
  jobs.dispose();
});
