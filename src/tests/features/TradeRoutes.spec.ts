import { expect, it } from 'vitest';
import { padDistance, servesDepot } from '@/models/machines/TradeRoutes';
import type { ProductionSite } from '@/models/machines/Production';
import type { Point2 } from '@/models/machines/Spatial';
const observers: Point2[] = [
  { x: 0, z: 64, chart: 'north' },
  { x: 9216, z: 4608, chart: 'raster' },
  { x: 0, z: 9152, chart: 'south' },
];
const site = (id: string, x: number, z: number): ProductionSite => ({
  id,
  blueprintId: id === 'pad' ? 'landing_pad_01' : 'storage_depot_01',
  position: { x: 0, y: 0, z: 0 },
  globalPosition: { x, y: 0, z },
});
it.each([64, 9152])(
  'retains the same finite pad/depot ground leg at polar row %s from every observer chart',
  (z) => {
    const pad = site('pad', 0, z),
      depot = site('depot', 900, z);
    const distances = observers.map((origin) => padDistance(pad, depot, origin));
    expect(distances[0]).toBeGreaterThan(19);
    expect(distances[0]).toBeLessThan(20);
    for (const [i, origin] of observers.entries()) {
      expect(distances[i]).toBeCloseTo(distances[0], 10);
      expect(servesDepot(pad, depot, origin)).toBe(true);
      expect(servesDepot(pad, site('remote', 9000, z), origin)).toBe(false);
    }
  }
);
it('keeps raster longitude-seam neighbours together and retains the no-chart legacy metric', () => {
  const pad = site('pad', 0, 4608),
    depot = site('depot', 18422, 4608);
  for (const origin of observers) expect(padDistance(pad, depot, origin)).toBe(10);
  expect(padDistance(pad, depot, { x: 0, z: 0 })).toBe(18422);
});
