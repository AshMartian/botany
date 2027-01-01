import { Vector3 } from '@babylonjs/core';
import type { FlightMapTrajectory } from './FlightTrajectoryLayer';

/** Fit in display units; independent of the selected physical planet radius. */
export function flightTrajectoryView(
  data: FlightMapTrajectory,
  verticalFov: number,
  aspect: number,
  planetRadius: number
) {
  const points = [
    ...data.points,
    ...(data.planned ?? []),
    data.ship,
    ...(data.apoapsis ? [data.apoapsis] : []),
    ...(data.periapsis ? [data.periapsis] : []),
  ]
    .filter((p) => [p.x, p.y, p.z].every(Number.isFinite))
    .map((p) => new Vector3(p.x, p.y, p.z));
  const first = new Vector3(data.ship.x, data.ship.y, data.ship.z);
  let normal = Vector3.Zero(),
    strength = 0;
  for (const point of points) {
    const cross = Vector3.Cross(first, point);
    if (cross.lengthSquared() > strength) {
      normal = cross;
      strength = cross.lengthSquared();
    }
  }
  if (normal.lengthSquared() < 1e-9) normal = Vector3.Cross(first, Vector3.Up());
  if (normal.lengthSquared() < 1e-9) normal = Vector3.Right();
  normal.normalize();
  // Avoid the orbit camera's exact-pole singularity while retaining a nearly face-on plane.
  if (Math.abs(normal.y) > 0.995) normal = new Vector3(0.1, normal.y, 0).normalize();
  const radius = Math.max(planetRadius, ...points.map((p) => p.length()));
  const horizontalFov = 2 * Math.atan(Math.tan(verticalFov / 2) * Math.max(0.1, aspect));
  const distance = (radius * 1.14) / Math.sin(Math.min(verticalFov, horizontalFov) / 2);
  return { position: normal.scale(distance), radius, distance };
}
