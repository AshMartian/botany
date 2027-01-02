import { chartAt } from '@/models/terrain/PlanetTopology';
import {
  localPositionToPlanet,
  planetVectorToAddress,
  type FlightEnvironment,
} from '@/models/starship/PlanetFlight';
import type { RocketFlightState } from '@/models/starship/FlightDynamics';
import type { PeerPose } from './SharedActions';

/** The hidden pilot body uses an inertial tangent frame, not a terrain address. */
export function sharedPlayerPose(
  ground: PeerPose['pose'],
  ship: {
    piloting: boolean;
    flight: RocketFlightState | null;
    flightEnvironment: FlightEnvironment | null;
    flightGeographicAnchor: { x: number; z: number } | null;
  }
): PeerPose['pose'] {
  const { flight, flightEnvironment: environment, flightGeographicAnchor: anchor } = ship;
  if (!ship.piloting || !flight || !environment || !anchor) return ground;
  const address = planetVectorToAddress(
    localPositionToPlanet(flight.position, environment),
    anchor,
    environment.planet
  );
  return {
    x: address.x,
    z: address.z,
    // Far orbital actors cannot render in a ground view; keep their telemetry
    // within the presence envelope without changing flight physics or saves.
    y: Math.max(-100000, Math.min(100000, (environment.anchor?.y ?? ground.y) + address.altitude)),
    yaw: ground.yaw,
    chart: chartAt(address),
  };
}
