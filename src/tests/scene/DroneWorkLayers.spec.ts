import { expect, it, vi } from 'vitest';
import { registerPoint } from '@/models/terrain/GeologyRegistration';
import type { QuarryPlan } from '@/models/terrain/QuarryPlan';
import { orderMarkers, projectedPoints, quarryGeometry } from '@/services/DroneWorkGeometry';

const base = { x: 0, y: 7, z: 0 };
const quarry: QuarryPlan = {
  version: 1,
  id: 'quarry',
  frame: 'raster',
  registration: registerPoint('quarry', base, 'raster', base.y),
  base,
  surfaceY: base.y,
  yaw: 0,
  stageDepth: 6,
  opening: [
    { x: -8, z: 4 },
    { x: 8, z: 4 },
    { x: 5, z: 19 },
    { x: -6, z: 24 },
  ],
};

it('outlines only the authored opening, preserving its shape and offscreen edges', () => {
  const { opening, route } = quarryGeometry(quarry);
  expect(route).toEqual([]);
  const project = ({ x, z }: { x: number; z: number }) => ({ x, y: z });
  expect(projectedPoints(opening, project)).toBe('-8,4 8,4 5,19 -6,24');
  expect(projectedPoints(opening, (p) => (p.x === 5 ? undefined : project(p)))).toBe('');
});

it('traces the saved mine at the surface, avoiding repeated overdraw at depth', () => {
  const spiral = (depth: number) =>
    quarryGeometry({ ...quarry, mine: { version: 1, pattern: 'spiral', depth } }).route;
  expect(spiral(120)).toEqual(spiral(30));
  expect(spiral(120).length).toBeLessThan(36);
  expect(spiral(120).every((point) => point.y === base.y)).toBe(true);
  const ramp = quarryGeometry({ ...quarry, mine: { version: 1, pattern: 'ramp', depth: 12 } });
  expect(ramp.route).toEqual([base, { ...base, z: 41.5 }]);
});

it('respects live queue priority across hidden, colliding and offscreen orders', () => {
  const anchors = { site: 80, belt: 85, pipe: 180, dock: 590 };
  const queue = ['site', 'belt', 'dock', 'pipe'] as const;
  const project = (id: keyof typeof anchors) => ({ x: anchors[id], y: 90 });
  const marks = orderMarkers(queue, 600, 500, project);
  expect(marks.map((m) => [m.item, m.rank])).toEqual([
    ['site', 1],
    ['pipe', 4],
  ]);
  expect(orderMarkers(['belt', 'site'] as const, 600, 500, project)[0].item).toBe('belt');
  expect(orderMarkers(queue, 600, 500, () => undefined)).toEqual([]);
});

it.each([
  [390, 4],
  [1024, 8],
])('stops projecting once the %ipx view is full', (width, limit) => {
  const queue = Array.from({ length: 200 }, (_, i) => i);
  const project = vi.fn((i: number) => ({ x: 50 + 50 * i, y: 140 }));
  expect(orderMarkers(queue, width, 500, project)).toHaveLength(limit);
  expect(project).toHaveBeenCalledTimes(limit);
});
