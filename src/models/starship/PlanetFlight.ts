import type { FlightVector, RocketFlightState } from './FlightDynamics';
import {
  gravitationalParameter,
  vehicleMass,
  type PlanetProfile,
  type VehicleProfile,
} from './PlanetFlightConfig';
export const add = (a: FlightVector, b: FlightVector): FlightVector => ({
  x: a.x + b.x,
  y: a.y + b.y,
  z: a.z + b.z,
});
export const scale = (a: FlightVector, s: number): FlightVector => ({
  x: a.x * s,
  y: a.y * s,
  z: a.z * s,
});
export const dot = (a: FlightVector, b: FlightVector) => a.x * b.x + a.y * b.y + a.z * b.z;
export const length = (a: FlightVector) => Math.hypot(a.x, a.y, a.z);
export const cross = (a: FlightVector, b: FlightVector): FlightVector => ({
  x: a.y * b.z - a.z * b.y,
  y: a.z * b.x - a.x * b.z,
  z: a.x * b.y - a.y * b.x,
});
export const unit = (a: FlightVector): FlightVector => scale(a, 1 / Math.max(1e-12, length(a)));
export interface FlightEnvironment {
  planet: PlanetProfile;
  vehicle: VehicleProfile;
  anchor?: FlightVector;
  /** Radius represented by the local anchor. Omitted legacy frames use the old launch datum. */
  frameRadius?: number;
  /** Physical metres per native Babylon unit; absent on legacy airborne saves. */
  metresPerSceneUnit?: number;
  burnLimit?: number;
  integrationStep?: number;
}
export const flightFrameRadius = (e: FlightEnvironment) => e.frameRadius ?? e.planet.radius;
/** Native terrain elevations share world Y; keep that datum fixed through floating-origin changes. */
export const flightTerrainRadius = (e: FlightEnvironment, height: number) =>
  flightFrameRadius(e) - (e.anchor?.y ?? 0) + height * (e.metresPerSceneUnit ?? 1);
/** Planet-centred vector in the launch tangent basis: +X east, +Y radial, +Z south. */
export function localPositionToPlanet(p: FlightVector, e: FlightEnvironment): FlightVector {
  const a = e.anchor ?? { x: 0, y: 0, z: 0 };
  return { x: p.x - a.x, y: p.y - a.y + flightFrameRadius(e), z: p.z - a.z };
}
export function planetPositionToLocal(p: FlightVector, e: FlightEnvironment): FlightVector {
  const a = e.anchor ?? { x: 0, y: 0, z: 0 };
  return { x: p.x + a.x, y: p.y + a.y - flightFrameRadius(e), z: p.z + a.z };
}
export function flightAltitude(s: Pick<RocketFlightState, 'position'>, e: FlightEnvironment) {
  return length(localPositionToPlanet(s.position, e)) - e.planet.radius;
}
/** Explicit save-address mapping. Changing radius changes metres per degree, never save keys.
 * GeographicAnchor is launch atlas address. Planet vectors use the launch tangent basis. */
export function planetVectorToGlobe(
  p: FlightVector,
  anchor: { x: number; z: number },
  planet: PlanetProfile
): FlightVector {
  const lon = (anchor.x / planet.addressWidth) * Math.PI * 2,
    lat = Math.PI / 2 - (anchor.z / planet.addressHeight) * Math.PI;
  const east = { x: -Math.sin(lon), y: 0, z: -Math.cos(lon) },
    up = { x: Math.cos(lat) * Math.cos(lon), y: Math.sin(lat), z: -Math.cos(lat) * Math.sin(lon) },
    south = {
      x: Math.sin(lat) * Math.cos(lon),
      y: -Math.cos(lat),
      z: -Math.sin(lat) * Math.sin(lon),
    };
  return add(add(scale(east, p.x), scale(up, p.y)), scale(south, p.z));
}
export function planetVectorToAddress(
  p: FlightVector,
  anchor: { x: number; z: number },
  planet: PlanetProfile
): { x: number; z: number; altitude: number } {
  const q = planetVectorToGlobe(p, anchor, planet),
    r = length(q),
    lon = ((Math.atan2(-q.z, q.x) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  return {
    x: (lon / (2 * Math.PI)) * planet.addressWidth,
    z:
      (Math.acos(Math.max(-1, Math.min(1, q.y / Math.max(1e-9, r)))) / Math.PI) *
      planet.addressHeight,
    altitude: r - planet.radius,
  };
}
export function atmosphericDensity(h: number, p: PlanetProfile) {
  const a = p.atmosphere;
  if (h >= a.top || a.surfaceDensity <= 0) return 0;
  return (
    a.surfaceDensity *
    Math.exp(-Math.max(0, h) / a.scaleHeight) *
    Math.min(1, Math.max(0, (a.top - h) / Math.max(1, a.scaleHeight)))
  );
}
/** Initial atmosphere is nonrotating and windless. Lift direction is projected body dorsal. */
export function flightAcceleration(
  position: FlightVector,
  velocity: FlightVector,
  fuel: number,
  nose: FlightVector,
  liftUp: FlightVector,
  thrustN: number,
  e: FlightEnvironment
): FlightVector {
  const p = localPositionToPlanet(position, e),
    r = Math.max(1, length(p)),
    m = vehicleMass(fuel, e.vehicle),
    g = scale(p, -gravitationalParameter(e.planet) / (r * r * r));
  const speed = length(velocity),
    air = unit(velocity),
    q = 0.5 * atmosphericDensity(r - e.planet.radius, e.planet) * speed * speed;
  const drag = scale(air, (-q * e.vehicle.referenceArea * e.vehicle.dragCoefficient) / m),
    liftDir = unit(add(liftUp, scale(air, -dot(liftUp, air)))),
    incidence = speed > 0.01 ? Math.sqrt(Math.max(0, 1 - dot(unit(nose), air) ** 2)) : 0;
  return add(
    add(g, scale(nose, thrustN / m)),
    add(
      drag,
      scale(liftDir, (q * e.vehicle.referenceArea * e.vehicle.liftCoefficient * incidence) / m)
    )
  );
}
