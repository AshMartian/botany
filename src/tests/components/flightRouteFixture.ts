import { FLIGHT_ROUTE, type FlightRoutePlan } from '@/models/starship/FlightRoutes';

// Synthetic route for UI ownership and formatting checks, not a physical flight.
export function routeFixture(overrides: Partial<FlightRoutePlan> = {}): FlightRoutePlan {
  return {
    requestedWaypoint: { x: 500, z: 4608 },
    landingTarget: { x: 0, y: 30000, z: 0 },
    planeNormal: { x: 1, y: 0, z: 0 },
    departureRadius: 37200,
    cruiseHeight: 7000,
    orbital: true,
    options: { ...FLIGHT_ROUTE },
    feasible: true,
    abortReason: null,
    prediction: [0, 1, 2].map((time) => ({
      time,
      position: { x: time * 200, y: 7500, z: 0 },
      velocity: { x: 200, y: 0, z: 0 },
      fuel: 1,
      phase: 'coast',
    })),
    burns: [
      { phase: 'deorbit', startSeconds: 400, endSeconds: 415, fuelRequired: 0.015 },
      { phase: 'brake', startSeconds: 490, endSeconds: 510, fuelRequired: 0.12 },
    ],
    travelSeconds: 540,
    firstBurnSeconds: 400,
    deorbitSeconds: 400,
    fuelRequired: 0.235,
    landingReserve: 0.125,
    fuelAfter: 0.15,
    entry: null,
    orbitSeconds: 0,
    captureSeconds: 490,
    model: 'finite-thrust-great-circle',
    ...overrides,
  };
}
