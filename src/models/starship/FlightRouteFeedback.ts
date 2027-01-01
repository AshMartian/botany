import type { MapPoint } from '../navigation/AtlasCoordinates';
import type { RocketFlightState } from './FlightDynamics';
import type { FlightRouteAbort, FlightRoutePhase, FlightRoutePlan } from './FlightRoutes';

export function flightRoutePhaseLabel(
  phase: FlightRoutePhase,
  route: Pick<FlightRoutePlan, 'orbital'> | null
): string {
  return phase === 'deorbit' && route?.orbital === false ? 'Approach' : phase;
}

/** Compare the departure sample at HUD precision without rerunning the route solver. */
export function flightQuoteIsCurrent(
  route: FlightRoutePlan | null,
  departure: MapPoint | null,
  flight: RocketFlightState | null,
  anchor: MapPoint | null
): boolean {
  const start = route?.prediction[0];
  if (!start || start.time !== 0 || !flight) return false;
  const { position: p, velocity: v } = flight;
  return (
    departure?.x === anchor?.x &&
    departure?.z === anchor?.z &&
    Math.hypot(p.x - start.position.x, p.y - start.position.y, p.z - start.position.z) < 1 &&
    Math.hypot(v.x - start.velocity.x, v.y - start.velocity.y, v.z - start.velocity.z) < 0.1 &&
    Math.abs(flight.fuel - start.fuel) < 0.001
  );
}

/** The atlas preview and a rejected flight command must give the same remedy. */
export function flightRouteBlocker(reason?: FlightRouteAbort | null): string {
  switch (reason) {
    case 'insufficient-fuel':
      return 'Insufficient fuel for waypoint and landing reserve. Refuel or choose a closer site.';
    case 'plane-change':
      return 'Waypoint outside this orbital plane. Align manually or choose another site.';
    case 'surface-intersection':
      return 'Waypoint route crosses terrain. Climb and retry or choose another site.';
    case 'prediction-timeout':
      return 'No complete safe flight to waypoint found. Choose a closer site.';
    default:
      return 'Waypoint landing ground unverified. Choose another site.';
  }
}
