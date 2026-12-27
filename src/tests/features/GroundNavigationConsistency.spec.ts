import { describe, expect, it } from 'vitest';
import { planGroundRoute, type GroundEnvironment } from '@/models/machines/GroundNavigation';
import { advanceGroundMotion, type GroundMotion } from '@/models/machines/HaulJob';

describe('planner and physical movement terrain consistency', () => {
  it('never returns a ready edge whose first powered step is rejected on unchanged ground', () => {
    const environment: GroundEnvironment = {
      obstacles: [],
      // A short steep quarry lip can lie between a long edge's redistributed samples.
      sample: (point) => Math.max(0, 0.19 - Math.abs(point.x - 2) * 1.9),
    };
    const start = { x: 0, y: 0, z: 0 },
      end = { x: 10.3, y: 0, z: 0 };
    const route = planGroundRoute(start, end, environment);
    if (route.status !== 'ready') {
      console.info(
        'GROUND_ROUTE_CONSISTENCY',
        JSON.stringify({ planned: route.status, reason: route.reason, moved: false })
      );
      return;
    }
    const motion: GroundMotion = {
      position: { ...start },
      heading: 0,
      odometer: 0,
      path: route.points,
      waypoint: 1,
    };
    const result = advanceGroundMotion(motion, 1, environment);
    console.info(
      'GROUND_ROUTE_CONSISTENCY',
      JSON.stringify({
        planned: route.status,
        points: route.points,
        advance: result,
        odometer: motion.odometer,
      })
    );
    expect(result).not.toBe('blocked');
  });

  it('rejects short steep lips at different long-edge sampling phases without relaxing the grade limit', () => {
    for (const length of [10.1, 10.3, 11.7])
      for (const center of [1.9, 2, 2.05]) {
        const environment: GroundEnvironment = {
          obstacles: [],
          sample: (point) => Math.max(0, 0.19 - Math.abs(point.x - center) * 1.9),
        };
        const route = planGroundRoute({ x: 0, y: 0, z: 0 }, { x: length, y: 0, z: 0 }, environment);
        if (route.status !== 'ready') continue;
        const motion: GroundMotion = {
          position: { x: 0, y: 0, z: 0 },
          heading: 0,
          odometer: 0,
          path: route.points,
          waypoint: 1,
        };
        for (let i = 0; i < 10 && motion.waypoint < motion.path.length; i++) {
          const result = advanceGroundMotion(motion, 1, environment);
          expect(
            result,
            `length=${length}, lip=${center}, tick=${i}, x=${motion.position.x}`
          ).not.toBe('blocked');
        }
      }
  });

  it('keeps gentle planes traversable with bounded terrain queries and unchanged physical movement', () => {
    let samples = 0;
    const environment: GroundEnvironment = {
      obstacles: [],
      sample: (point) => {
        samples++;
        return point.x * 0.1;
      },
    };
    const start = performance.now();
    const route = planGroundRoute({ x: 0, y: 0, z: 0 }, { x: 10.3, y: 1.03, z: 0 }, environment);
    expect(route.status).toBe('ready');
    const planningSamples = samples;
    expect(planningSamples).toBeLessThanOrEqual(100);
    const motion: GroundMotion = {
      position: route.points[0],
      heading: 0,
      odometer: 0,
      path: route.points,
      waypoint: 1,
    };
    for (let i = 0; i < 12 && motion.waypoint < motion.path.length; i++)
      expect(advanceGroundMotion(motion, 1, environment)).not.toBe('blocked');
    expect(motion.position.x).toBeCloseTo(10.3, 8);
    expect(motion.position.y).toBeCloseTo(1.03, 8);
    expect(motion.odometer).toBeCloseTo(10.3, 8);
    console.info(
      'GROUND_ROUTE_QUERY_METRICS',
      JSON.stringify({
        planningSamples,
        totalSamples: samples,
        elapsedMs: performance.now() - start,
        distance: motion.odometer,
      })
    );
  });

  it('finds and physically follows a safe detour around a finite steep lip', () => {
    const environment: GroundEnvironment = {
      obstacles: [],
      sample: (point) =>
        Math.max(0, 0.19 - Math.abs(point.x - 2) * 1.9) * Math.max(0, 1 - Math.abs(point.z) * 10),
    };
    const route = planGroundRoute({ x: 0, y: 0, z: 0 }, { x: 10.3, y: 0, z: 0 }, environment);
    expect(route.status).toBe('ready');
    expect(route.points.some((point) => Math.abs(point.z) > 0.5)).toBe(true);
    const motion: GroundMotion = {
      position: { ...route.points[0] },
      heading: 0,
      odometer: 0,
      path: route.points,
      waypoint: 1,
    };
    for (let i = 0; i < 15 && motion.waypoint < motion.path.length; i++)
      expect(advanceGroundMotion(motion, 1, environment)).not.toBe('blocked');
    expect(motion.position.x).toBeCloseTo(10.3, 8);
    expect(motion.position.z).toBeCloseTo(0, 8);
    expect(motion.odometer).toBeGreaterThan(10.3);
    console.info(
      'GROUND_ROUTE_DETOUR',
      JSON.stringify({ points: route.points, distance: motion.odometer })
    );
  });
});
