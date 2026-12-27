import { expect, it, vi } from 'vitest';
// Supply the qualified R10 active-chart metric adapter at this compatibility boundary.
const { metric } = vi.hoisted(() => ({
  metric: vi.fn(
    (a: { x: number; z: number }, b: { x: number; z: number }, origin: { chart?: string }) => {
      if (origin.chart === 'raster')
        return Math.hypot(((a.x - b.x + 18432 * 1.5) % 18432) - 18432 / 2, a.z - b.z);
      if (origin.chart === 'north') {
        const project = (p: { x: number; z: number }) => ({
          x: p.z * Math.sin((p.x / 18432) * Math.PI * 2),
          z: p.z * Math.cos((p.x / 18432) * Math.PI * 2),
        });
        const p = project(a),
          q = project(b);
        return Math.hypot(p.x - q.x, p.z - q.z);
      }
      return Math.hypot(a.x - b.x, a.z - b.z);
    }
  ),
}));
vi.mock('@/models/machines/Spatial', async (original) => ({
  ...(await original<object>()),
  worldDistance: metric,
}));
import { localStorageSites, storageDistance } from '@/models/machines/MaterialAccess';
const site = (id: string, x: number, z: number, chart?: string) => ({
  id,
  blueprintId: 'storage_depot_01',
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x, y: 0, z },
  geographicChart: chart,
});
it('delegates cap reach to the active metric adapter rather than subtracting raw geographic columns', () => {
  const origin = { x: 0, z: 50, chart: 'north' as const },
    center = { x: 0, y: 0, z: 50 };
  const near = site('across-longitude', 9216, 50, 'north'),
    remote = site('other-pole', 0, 9000, 'south');
  expect(localStorageSites([near, remote], center, origin).map((s) => s.id)).toEqual([
    'across-longitude',
  ]);
  expect(storageDistance(near.globalPosition, center, origin)).toBeCloseTo(100);
  expect(metric).toHaveBeenCalledWith(near.globalPosition, center, origin);
});
it('preserves physically near storage across cap/raster handoff and wrapped raster longitude', () => {
  const cap = { x: 0, z: 1270, chart: 'north' as const };
  expect(
    localStorageSites([site('handoff', 0, 1300, 'raster')], { ...cap, y: 0 }, cap).map((s) => s.id)
  ).toEqual(['handoff']);
  const raster = { x: 10, z: 4600, chart: 'raster' as const };
  expect(
    localStorageSites(
      [site('wrap', 18422, 4600, 'raster'), site('far', 8000, 4600, 'raster')],
      { ...raster, y: 0 },
      raster
    ).map((s) => s.id)
  ).toEqual(['wrap']);
});
