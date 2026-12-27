import { afterEach, expect, it, vi } from 'vitest';
import { marsPatch } from '@/models/terrain/MarsPatch';

function testStorage() {
  const data = new Map<string, Response>();
  const cache = {
    match: async (key: string) => data.get(key)?.clone(),
    put: async (key: string, response: Response) => {
      data.set(key, response);
    },
    delete: async (key: string) => data.delete(key),
    keys: async () => Array.from(data.keys()),
  };
  vi.stubGlobal('caches', { open: async () => cache });
  return { data, cache };
}
const tile = () => new Response(new Uint16Array(128 * 128).fill(32123));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it('uses validated base heights across reload even after offline edits to the runtime copy', async () => {
  const { data } = testStorage();
  const fetch = vi.fn().mockResolvedValueOnce(tile()).mockRejectedValue(Error('offline'));
  vi.stubGlobal('fetch', fetch);
  const a = await marsPatch(31, 27);
  expect(data.has('https://ashmartian.com/mars/patch_27_31.raw')).toBe(true);
  a.fill(0);
  const b = await marsPatch(31, 27);
  expect(b[0]).toBeCloseTo(32123 / 65535);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('retries a real timeout once and retires the oldest tile', async () => {
  vi.useFakeTimers();
  const { data } = testStorage();
  for (let i = 0; i < 64; i++) data.set(String(i), new Response());
  const fetch = vi
    .fn()
    .mockImplementationOnce(
      (_url: string, init: RequestInit) =>
        new Promise((_, reject) =>
          init.signal?.addEventListener('abort', () =>
            reject(new DOMException('slow', 'AbortError'))
          )
        )
    )
    .mockResolvedValueOnce(tile());
  vi.stubGlobal('fetch', fetch);
  const grid = marsPatch(12, 20);
  await vi.advanceTimersByTimeAsync(5001);
  expect((await grid)[83]).toBeCloseTo(32123 / 65535);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(data.size).toBe(64);
  expect(data.has('0')).toBe(false);
  expect(vi.getTimerCount()).toBe(0);
});

it('rejects truncated data, recovers a corrupt entry, and uses valid network data when storage is full', async () => {
  const { data, cache } = testStorage();
  const url = 'https://ashmartian.com/mars/patch_14_8.raw';
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce(new Response(new ArrayBuffer(64)))
      .mockResolvedValueOnce(tile())
  );
  await expect(marsPatch(8, 14)).rejects.toThrow('Invalid Mars patch');
  expect(data.size).toBe(0);
  data.set(url, new Response(new ArrayBuffer(8)));
  cache.put = vi.fn().mockRejectedValue(Error('quota'));
  expect((await marsPatch(8, 14))[0]).toBeCloseTo(32123 / 65535);
});
