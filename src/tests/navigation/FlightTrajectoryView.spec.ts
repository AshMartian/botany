import { expect, test } from 'vitest';
import { Vector3 } from '@babylonjs/core';
import { flightTrajectoryView } from '@/models/navigation/FlightTrajectoryView';

test.each([0.5, 1.5, 2.5])(
  'opens a full orbit face-on within the viewport at aspect %s',
  (aspect) => {
    const points = Array.from({ length: 129 }, (_, i) => ({
      x: 3.2 * Math.cos((i * Math.PI) / 64),
      y: 0,
      z: 3.2 * Math.sin((i * Math.PI) / 64),
    }));
    const view = flightTrajectoryView({ points, ship: points[0] }, 0.8, aspect, 2.5);
    const direction = view.position.normalizeToNew();
    expect(Math.abs(direction.y)).toBeGreaterThan(0.98);
    const horizontalHalfFov = Math.atan(Math.tan(0.4) * aspect);
    const halfFov = Math.min(0.4, horizontalHalfFov);
    for (const p of points) {
      const v = new Vector3(p.x, p.y, p.z);
      const depth = view.distance - Vector3.Dot(v, direction);
      const perpendicular = v.subtract(direction.scale(Vector3.Dot(v, direction))).length();
      expect(perpendicular / (depth * Math.tan(halfFov))).toBeLessThan(1);
    }
  }
);
test('keeps a radial ascent visible from the side and expands to include escape forecasts', () => {
  const data = {
    points: [
      { x: 0, y: 3, z: 0 },
      { x: 0, y: 60, z: 0 },
    ],
    ship: { x: 0, y: 3, z: 0 },
  };
  const view = flightTrajectoryView(data, 0.8, 1.5, 2.5);
  expect(view.position.y).toBeCloseTo(0);
  expect(view.radius).toBe(60);
  expect(view.distance).toBeGreaterThan(60);
  expect(Number.isFinite(view.distance)).toBe(true);
});
