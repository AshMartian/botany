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
      { width: 1152, height: 576, paint: false, seaLevel: 12 },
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
