import { describe, expect, it, vi } from 'vitest';
import { SurveyMarkerCache } from '@/models/terrain/SurveyMarkerCache';
import { survey } from '@/models/machines/Irrigation';

describe('survey terrain cache', () => {
  it('bounds upgraded surveys to 25 points and reuses ground during camera-only frames', () => {
    const cache = new SurveyMarkerCache();
    const ground = vi.fn(() => ({ y: 7 }));
    const foot = { x: 0, z: 0 },
      origin = { x: 1024, z: 128 };
    expect(cache.refresh(foot, 2, origin, 0, ground, {})).toBe(true);
    expect(cache.points).toHaveLength(25);
    expect(ground).toHaveBeenCalledTimes(25);
    for (let now = 16; now < 250; now += 16)
      expect(cache.refresh(foot, 2, origin, now, ground, {})).toBe(false);
    expect(ground).toHaveBeenCalledTimes(25);
    expect(cache.refresh(foot, 2, origin, 250, ground, {})).toBe(false);
    expect(ground).toHaveBeenCalledTimes(50);
    // Unexpected range values cannot create an unbounded DOM/sampling loop.
    cache.refresh(foot, 1000, origin, 500, ground, {});
    expect(cache.points).toHaveLength(25);
  });

  it('updates stocks, edited ground and newly streamed cells on the next slow refresh', () => {
    const cache = new SurveyMarkerCache();
    const foot = { x: 0, z: 0 },
      origin = { x: 0, z: 0 };
    const ground = vi.fn<(x: number, z: number) => { y: number } | null>(() => null);
    cache.refresh(foot, 1, origin, 0, ground, {});
    expect(cache.points.every((point) => point.y === null)).toBe(true);
    ground.mockReturnValue({ y: 9 });
    const lens = survey(foot);
    expect(cache.refresh(foot, 1, origin, 250, ground, { [lens.key]: lens.capacity })).toBe(true);
    expect(cache.points.find((point) => point.key === lens.key)?.left).toBe(0);
    expect(cache.points.every((point) => point.y === 9)).toBe(true);
    ground.mockReturnValue({ y: 3 });
    expect(cache.refresh(foot, 1, origin, 500, ground, { [lens.key]: lens.capacity })).toBe(false);
    expect(cache.points.every((point) => point.y === 3)).toBe(true);
  });

  it('invalidates immediately across cell, upgrade and world-origin changes', () => {
    const cache = new SurveyMarkerCache();
    const ground = vi.fn(() => ({ y: 1 }));
    cache.refresh({ x: 0, z: 0 }, 1, { x: 0, z: 0 }, 0, ground, {});
    expect(cache.refresh({ x: 12, z: 0 }, 1, { x: 0, z: 0 }, 1, ground, {})).toBe(true);
    expect(cache.points.some((point) => point.key === '2,0')).toBe(true);
    expect(cache.points.some((point) => point.key === '-1,0')).toBe(false);
    cache.refresh({ x: 12, z: 0 }, 2, { x: 0, z: 0 }, 2, ground, {});
    expect(cache.points).toHaveLength(25);
    ground.mockReturnValue({ y: 100 });
    cache.refresh({ x: 12, z: 0 }, 2, { x: 128, z: 0 }, 3, ground, {});
    expect(cache.points.every((point) => point.y === 100)).toBe(true);
    cache.clear();
    expect(cache.points).toHaveLength(0);
    expect(cache.refresh({ x: 12, z: 0 }, 1, { x: 128, z: 0 }, 4, ground, {})).toBe(true);
    expect(cache.points).toHaveLength(9);
  });
});

it('Seismic adds only the four outer cardinal cells and invalidates on removal', () => {
  const cache = new SurveyMarkerCache();
  const center = { x: 0, z: 0 };
  for (const [radius, total] of [
    [1, 13],
    [2, 29],
  ]) {
    const refresh = (enabled: boolean) =>
      cache.refresh(center, radius, center, 0, () => ({ y: 0 }), {}, undefined, enabled);
    expect(refresh(true)).toBe(true);
    expect(cache.points).toHaveLength(total);
    expect(cache.points.some((p) => p.key === radius + 1 + ',0')).toBe(true);
    expect(cache.points.some((p) => p.key === radius + 1 + ',1')).toBe(false);
    expect(refresh(false)).toBe(true);
    expect(cache.points).toHaveLength(total - 4);
  }
});
