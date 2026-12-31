import { beforeEach, expect, test, vi } from 'vitest';
const adapter = vi.hoisted(() => ({ listener: null as (() => void) | null, overview: vi.fn() }));
beforeEach(() => {
  adapter.listener = null;
  adapter.overview.mockReset();
  adapter.overview.mockRejectedValue(new Error('No overview source in seam-only test'));
});
vi.mock('@/models/navigation/LiveMapTileAdapter', () => ({
  getLiveMapTileAdapter: () => ({
    subscribe: (listener: () => void) => {
      adapter.listener = listener;
      return () => {
        adapter.listener = null;
      };
    },
    overview: (...args: unknown[]) => adapter.overview(...args),
  }),
}));
import { SurveyOverview } from '@/models/navigation/SurveyOverview';

test('polar fallback bounds repeated world images while preserving the longitude seam', () => {
  const overview = new SurveyOverview(() => undefined);
  Object.assign(overview, { color: document.createElement('canvas') });
  const drawImage = vi.fn();
  const context = { drawImage } as unknown as CanvasRenderingContext2D;
  overview.draw(context, {
    center: { x: 0, z: 0.003 },
    span: 100,
    latitudeScale: 1e-6,
    width: 400,
    height: 300,
    water: false,
    level: 0,
  });
  expect(drawImage.mock.calls.length).toBeLessThanOrEqual(3);
  drawImage.mockClear();
  overview.draw(context, {
    center: { x: 0, z: 4608 },
    span: 128,
    latitudeScale: 1,
    width: 400,
    height: 300,
    water: false,
    level: 0,
  });
  expect(drawImage).toHaveBeenCalledTimes(2);
  expect(drawImage.mock.calls[0][1]).toBeLessThan(0);
  expect(drawImage.mock.calls[1][1]).toBe(200);
  overview.dispose();
});

test('unused surface overview ignores source invalidation until its first explicit load', async () => {
  vi.useFakeTimers();
  const overview = new SurveyOverview(() => undefined);
  try {
    adapter.listener?.();
    adapter.listener?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(adapter.overview).not.toHaveBeenCalled();
    expect(overview.getDiagnostics()).toMatchObject({ pending: false, error: '', canvasCount: 0 });
    await overview.load({ paint: false });
    expect(adapter.overview).toHaveBeenCalledOnce();
    expect(adapter.overview).toHaveBeenCalledWith(
      { width: 1152, height: 576, paint: false },
      expect.any(AbortSignal)
    );
  } finally {
    overview.dispose();
    vi.useRealTimers();
  }
});

test('started overviews retain coalesced dirty refresh and do not retry a permanent failure on their own', async () => {
  vi.useFakeTimers();
  const overview = new SurveyOverview(() => undefined);
  try {
    await overview.load({ paint: false, seaLevel: 12 });
    await overview.load({ paint: false, seaLevel: 12 });
    expect(adapter.overview).toHaveBeenCalledOnce();
    adapter.listener?.();
    adapter.listener?.();
    adapter.listener?.();
    await vi.advanceTimersByTimeAsync(119);
    expect(adapter.overview).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(adapter.overview).toHaveBeenCalledTimes(2);
    expect(adapter.overview).toHaveBeenLastCalledWith(
      { width: 1152, height: 576, paint: false },
      expect.any(AbortSignal)
    );
    await vi.advanceTimersByTimeAsync(1000);
    expect(adapter.overview).toHaveBeenCalledTimes(2);
    const lateNotification = adapter.listener;
    overview.dispose();
    lateNotification?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(adapter.overview).toHaveBeenCalledTimes(2);
  } finally {
    overview.dispose();
    vi.useRealTimers();
  }
});

test('invalid or disposed explicit loads do not activate source-driven overview work', async () => {
  vi.useFakeTimers();
  const overview = new SurveyOverview(() => undefined);
  try {
    await overview.load({ seaLevel: NaN });
    expect(adapter.overview).toHaveBeenCalledOnce();
    adapter.listener?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(adapter.overview).toHaveBeenCalledOnce();
    const lateNotification = adapter.listener;
    overview.dispose();
    await overview.load({ paint: true });
    lateNotification?.();
    await vi.advanceTimersByTimeAsync(1000);
    expect(adapter.overview).toHaveBeenCalledOnce();
  } finally {
    overview.dispose();
    vi.useRealTimers();
  }
});

test('updates flood pixels immediately through rapid choices while a dry source refresh is pending', async () => {
  vi.useFakeTimers();
  const putImageData = vi.fn();
  const drawImage = vi.fn();
  const ctx = {
    createImageData: (width: number, height: number) => ({
      data: new Uint8ClampedArray(width * height * 4),
    }),
    putImageData,
    drawImage,
    globalAlpha: 1,
  } as unknown as CanvasRenderingContext2D;
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx);
  const heights = new Float32Array(16 * 8).fill(300);
  heights[0] = 100;
  heights[2] = NaN;
  const tile = {
    width: 16,
    height: 8,
    heights,
    rgba: new Uint8ClampedArray(16 * 8 * 4).fill(200),
    coverage: { native: 0, overview: 128, missing: 0 },
    revision: 1,
    waterMode: 'none',
  };
  adapter.overview.mockResolvedValueOnce(tile);
  const overview = new SurveyOverview(() => undefined);
  const options = {
    center: { x: 9216, z: 4608 },
    span: 18432,
    latitudeScale: 1,
    width: 16,
    height: 8,
    water: true,
    level: 512,
    patches: false,
  };
  const mask = () => putImageData.mock.lastCall?.[0].data as Uint8ClampedArray;
  try {
    await overview.load({ paint: false, seaLevel: 256 });
    expect(adapter.overview.mock.lastCall?.[0]).not.toHaveProperty('seaLevel');
    overview.draw(ctx, options);
    expect([...mask().slice(0, 8)]).toEqual([35, 148, 207, 166, 35, 148, 207, 166]);
    expect(mask()[11]).toBe(0); // Missing elevation is never reported as water.
    overview.draw(ctx, { ...options, level: 0 });
    expect([...mask().slice(0, 8)]).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
    overview.draw(ctx, { ...options, level: 200 });
    expect(mask()[3]).toBe(166);
    expect(mask()[7]).toBe(0);
    expect(adapter.overview).toHaveBeenCalledOnce();

    let finish!: (value: typeof tile) => void;
    adapter.overview.mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    adapter.listener?.();
    await vi.advanceTimersByTimeAsync(120);
    expect(overview.getDiagnostics().pending).toBe(true);
    for (const level of [512, 0, 512, 0]) overview.draw(ctx, { ...options, level });
    expect(mask()[3]).toBe(0);
    expect(mask()[7]).toBe(0);
    expect(adapter.overview).toHaveBeenCalledTimes(2);
    finish({ ...tile, revision: 2 });
    await Promise.resolve();
    await Promise.resolve();
    overview.draw(ctx, { ...options, level: 0 });
    expect(mask()[3]).toBe(0);
    expect(mask()[7]).toBe(0);
    drawImage.mockClear();
    overview.draw(ctx, { ...options, water: false });
    expect(
      drawImage.mock.calls.every(([source]) => source !== Reflect.get(overview, 'waterMask'))
    ).toBe(true);
    expect(overview.getDiagnostics().waterMode).toBe('none');
    expect(overview.getDiagnostics().retainedRGBAHeightBytes).toBe(heights.byteLength);
  } finally {
    overview.dispose();
    canvas.mockRestore();
    vi.useRealTimers();
  }
  expect(overview.getDiagnostics().retainedRGBAHeightBytes).toBe(0);
});
