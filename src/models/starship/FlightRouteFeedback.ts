import type { FlightRouteAbort } from './FlightRoutes';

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
