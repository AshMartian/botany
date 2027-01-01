import { rocketThrustDirection, type RocketFlightState } from './FlightDynamics';
import {
  cross,
  dot,
  length,
  localPositionToPlanet,
  planetVectorToGlobe,
  unit,
  type FlightEnvironment,
} from './PlanetFlight';

export const FLIGHT_HEADING_HORIZONTAL_EPSILON = 0.001;

/** Compass heading at the current sub-ship point, rather than at launch. */
export function flightHeading(
  s: RocketFlightState,
  e: FlightEnvironment,
  anchor: { x: number; z: number }
) {
  const globe = (v: { x: number; y: number; z: number }) =>
    planetVectorToGlobe(v, anchor, e.planet);
  const up = unit(globe(localPositionToPlanet(s.position, e)));
  let east = cross({ x: 0, y: 1, z: 0 }, up);
  if (length(east) < 1e-7) east = globe({ x: 1, y: 0, z: 0 });
  east = unit(east);
  const north = unit(cross(up, east));
  let nose = globe(rocketThrustDirection(s));
  if (Math.hypot(dot(nose, east), dot(nose, north)) <= FLIGHT_HEADING_HORIZONTAL_EPSILON)
    nose = globe({ x: Math.sin(s.yaw), y: 0, z: Math.cos(s.yaw) });
  return ((Math.atan2(dot(nose, east), dot(nose, north)) * 180) / Math.PI + 360) % 360;
}
