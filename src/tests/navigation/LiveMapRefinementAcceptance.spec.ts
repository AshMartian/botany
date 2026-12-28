import { afterEach, expect, it, vi } from 'vitest';
import { MapDwellRefinement, cachedMapRefinementPixels } from '@/models/navigation/SurveyOverview';
afterEach(() => vi.useRealTimers());
it('invalidates old dwell epochs so a rapidly panned-away view never receives its delayed high-resolution callback', () => {
  vi.useFakeTimers(); const calls: { stage: string; pixels: number; epoch: number }[] = [];
  const refinement = new MapDwellRefinement((stage, pixels, epoch) => calls.push({ stage, pixels, epoch }));
  refinement.move('first'); const old = calls[0].epoch;
  vi.advanceTimersByTime(200); refinement.move('second');
  vi.advanceTimersByTime(550);
  expect(calls.filter(row => row.epoch === old).map(row => row.stage)).toEqual(['coarse']);
  expect(calls.filter(row => row.epoch !== old).map(row => row.stage)).toEqual(['coarse', 'native']);
  refinement.cancel(); const count = calls.length; vi.advanceTimersByTime(5000); expect(calls).toHaveLength(count);
});
it('publishes a complete cached fine view immediately while mobile never schedules256-pixel work', () => {
  vi.useFakeTimers(); const desktop = vi.fn(), mobile = vi.fn();
  const d = new MapDwellRefinement(desktop, 256), m = new MapDwellRefinement(mobile, 128);
  d.move('cached', 256); expect(desktop.mock.calls.map(row => row.slice(0, 2))).toEqual([['fine', 256]]);
  m.move('cold'); vi.advanceTimersByTime(2000);
  expect(mobile.mock.calls.map(row => row.slice(0, 2))).toEqual([['coarse', 64], ['native', 128]]);
  expect(desktop).toHaveBeenCalledTimes(1); d.cancel(); m.cancel();
});
it('requires every visible request to be cached before declaring an immediate fine view', () => {
  const requests = [0, 1].map(x => ({ chart: 'raster' as const, x, z: 30, lod: 0 }));
  const partial = { peek: (r: any) => r.pixels === 256 && r.x === 0 ? {} as any : undefined };
  expect(cachedMapRefinementPixels(partial, requests, 256)).toBe(0);
  const nativeComplete = { peek: (r: any) => r.pixels === 128 ? {} as any : undefined };
  expect(cachedMapRefinementPixels(nativeComplete, requests, 256)).toBe(128);
});
