import { afterEach, expect, it, vi } from 'vitest';
import { acquire } from '@/services/saves/mutex';
import { ExclusiveTestLocks } from './exclusiveTestLocks';

function gate() {
  let release!: () => void;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('holds a named lock until its callback settles and returns the callback result', async () => {
  const locks = new ExclusiveTestLocks();
  const held = gate();
  const events: string[] = [];
  const first = locks.request('colony', async (lock) => {
    expect(lock).toEqual({ name: 'colony', mode: 'exclusive' });
    expect(Object.isFrozen(lock)).toBe(true);
    events.push('first');
    await held.promise;
    events.push('released');
    return 12;
  });
  const second = locks.request('colony', () => {
    events.push('second');
    return 24;
  });
  await Promise.resolve();
  expect(events).toEqual(['first']);
  held.release();
  expect(await first).toBe(12);
  expect(await second).toBe(24);
  expect(events).toEqual(['first', 'released', 'second']);
});

it('grants three contenders in FIFO order, retaining ownership through asynchronous work', async () => {
  const locks = new ExclusiveTestLocks();
  const firstGate = gate();
  const secondGate = gate();
  const secondStarted = gate();
  const events: number[] = [];
  const first = locks.request('same', async () => {
    events.push(1);
    await firstGate.promise;
  });
  const second = locks.request('same', async () => {
    events.push(2);
    secondStarted.release();
    await secondGate.promise;
  });
  const third = locks.request('same', () => events.push(3));
  await Promise.resolve();
  expect(events).toEqual([1]);
  firstGate.release();
  await secondStarted.promise;
  expect(events).toEqual([1, 2]);
  secondGate.release();
  await Promise.all([first, second, third]);
  expect(events).toEqual([1, 2, 3]);
});

it('allows unrelated names to complete while another name is held', async () => {
  const locks = new ExclusiveTestLocks();
  const held = gate();
  const first = locks.request('held', () => held.promise);
  expect(await locks.request('independent', () => 'done')).toBe('done');
  held.release();
  await first;
});

it.each(['throw', 'reject'] as const)(
  'forwards a callback %s and releases its queued successor',
  async (kind) => {
    const locks = new ExclusiveTestLocks();
    const fault = new Error(kind);
    const held = gate();
    const failed = locks.request('same', () => {
      if (kind === 'throw') throw fault;
      return held.promise.then(() => {
        throw fault;
      });
    });
    const rejection = expect(failed).rejects.toBe(fault);
    const next = vi.fn(() => 'recovered');
    const successor = locks.request('same', next);
    await Promise.resolve();
    expect(next).not.toHaveBeenCalled();
    held.release();
    await rejection;
    expect(await successor).toBe('recovered');
    expect(next).toHaveBeenCalledOnce();
    expect(await locks.request('same', () => 'new owner')).toBe('new owner');
  }
);

it.each([
  ['shared', { mode: 'shared' }],
  ['ifAvailable', { ifAvailable: true }],
  ['steal', { steal: true }],
  ['signal', { signal: new AbortController().signal }],
  ['explicit exclusive options', { mode: 'exclusive' }],
])('rejects the unsupported %s overload without invoking its callback', async (_name, options) => {
  const locks = new ExclusiveTestLocks();
  const callback = vi.fn();
  await expect(Reflect.apply(locks.request, locks, ['same', options, callback])).rejects.toThrow(
    'supports only request(name, callback)'
  );
  expect(callback).not.toHaveBeenCalled();
  expect(await locks.request('same', () => 'valid')).toBe('valid');
});

it('rejects invalid arguments and additional arguments', async () => {
  const locks = new ExclusiveTestLocks();
  for (const args of [[12, () => undefined], ['same'], ['same', null], ['same', () => 1, {}]]) {
    await expect(Reflect.apply(locks.request, locks, args)).rejects.toBeInstanceOf(TypeError);
  }
});

it('uses the actual save acquire/release path without opening fallback mutex databases', async () => {
  const locks = new ExclusiveTestLocks();
  vi.stubGlobal('navigator', { locks });
  const open = vi.spyOn(indexedDB, 'open');
  const lost = vi.fn();
  const releaseFirst = await acquire('colony', lost);
  let enteredSecond = false;
  const second = acquire('colony', lost).then((release) => {
    enteredSecond = true;
    return release;
  });
  await Promise.resolve();
  expect(enteredSecond).toBe(false);
  const releaseOther = await acquire('other colony', lost);
  await releaseOther();
  expect(enteredSecond).toBe(false);
  await releaseFirst();
  const releaseSecond = await second;
  expect(enteredSecond).toBe(true);
  await releaseSecond();
  expect(lost).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});
