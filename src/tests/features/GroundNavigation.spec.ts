import { expect, it } from 'vitest';
import {
  planDockRoute,
  planGroundRoute,
  segmentClear,
  ROVER_DRIVE,
  type GroundEnvironment,
} from '@/models/machines/GroundNavigation';
const flat: GroundEnvironment = { sample: () => 0, obstacles: [] };
it('plans around a structure using clearance for the whole vehicle', () => {
  const environment: GroundEnvironment = {
    ...flat,
    obstacles: [{ id: 'habitat', x: 0, z: 0, radius: 3 }],
  };
  const route = planGroundRoute({ x: -12, y: 0, z: 0 }, { x: 12, y: 0, z: 0 }, environment);
  expect(route.status).toBe('ready');
  expect(route.points.some((p) => Math.abs(p.z) > 4.8)).toBe(true);
  for (let i = 1; i < route.points.length; i++)
    expect(segmentClear(route.points[i - 1], route.points[i], environment)).toBe(true);
});
it('stops at a dock outside the storage footprint rather than driving through it', () => {
  const environment: GroundEnvironment = {
    ...flat,
    obstacles: [{ id: 'store', x: 0, z: 0, radius: 2.2 }],
  };
  const route = planDockRoute({ x: -12, y: 0, z: 0 }, { x: 0, z: 0, radius: 2.2 }, environment);
  expect(route.status).toBe('ready');
  const end = route.points[route.points.length - 1];
  expect(Math.hypot(end.x, end.z)).toBeGreaterThanOrEqual(2.2 + ROVER_DRIVE.radius);
  expect(end.x).toBeLessThan(0);
});
it('rejects unloaded ground and slopes beyond the vehicle grade limit', () => {
  expect(
    planGroundRoute({ x: 0, y: 0, z: 0 }, { x: 8, y: 0, z: 0 }, { ...flat, sample: () => null })
      .status
  ).toBe('unloaded');
  expect(
    planGroundRoute({ x: 0, y: 0, z: 0 }, { x: 8, y: 8, z: 0 }, { ...flat, sample: (p) => p.x })
      .status
  ).toBe('blocked');
});
it('checks the complete segment so a narrow wall cannot be skipped in one powered tick', () => {
  expect(
    segmentClear(
      { x: -4, z: 0 },
      { x: 4, z: 0 },
      { ...flat, obstacles: [{ id: 'wall', x: 0, z: 0, radius: 0.1 }] }
    )
  ).toBe(false);
});

it('reuses terrain and clearance queries with the walking agent profile', () => {
  const from = { x: -4, z: 0 },
    to = { x: 4, z: 0 };
  const environment: GroundEnvironment = {
    sample: (p) => p.x * 0.6,
    obstacles: [{ id: 'edge', x: 0, z: 1.5, radius: 0.5 }],
  };
  expect(segmentClear(from, to, environment)).toBe(false);
  expect(
    segmentClear(from, to, {
      ...environment,
      profile: { radius: 0.35, clearance: 0.1, speed: 2, maxGrade: 1 },
    })
  ).toBe(true);
});

it('fits wheel contacts to a sloped plane and hides a body if a wheel is unloaded', async () => {
  const { groundPose } = await import('@/models/machines/GroundNavigation');
  const pose = groundPose({ x: 0, y: 99, z: 0 }, 0, (p) => 10 + 0.1 * p.x + 0.2 * p.z);
  expect(pose?.y).toBeCloseTo(10);
  expect(pose?.pitch).toBeCloseTo(-Math.atan(0.2));
  expect(pose?.roll).toBeCloseTo(Math.atan(0.1));
  expect(groundPose({ x: 0, y: 0, z: 0 }, 0, (p) => (p.x > 0 ? null : 10))).toBeNull();
});
