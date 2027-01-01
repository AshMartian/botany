import type { FlightVector } from './FlightDynamics';
import type { PlanetProfile } from './PlanetFlightConfig';
import { flightTerrainRadius, type FlightEnvironment } from './PlanetFlight';

/** Physical inertial metres per native Babylon/save unit.
 * A planet describes new frames; an environment preserves its explicit saved scale.
 * Legacy environments without the field retain the old1:1 mapping. */
export function flightMetresPerSceneUnit(source: PlanetProfile | FlightEnvironment): number {
  if ('planet' in source) return source.metresPerSceneUnit ?? 1;
  return source.sceneMetresPerUnit ?? (2 * Math.PI * source.radius) / source.addressWidth;
}

export function flightPositionToScene(p: FlightVector, e: FlightEnvironment): FlightVector {
  const k = flightMetresPerSceneUnit(e);
  return { x: p.x / k, y: p.y / k, z: p.z / k };
}
export function flightPositionFromScene(p: FlightVector, e: FlightEnvironment): FlightVector {
  const k = flightMetresPerSceneUnit(e);
  return { x: p.x * k, y: p.y * k, z: p.z * k };
}
export function flightPositionToSceneToRef(
  p: FlightVector,
  e: FlightEnvironment,
  out: FlightVector
): FlightVector {
  const k = flightMetresPerSceneUnit(e);
  out.x = p.x / k;
  out.y = p.y / k;
  out.z = p.z / k;
  return out;
}
export const flightVelocityToScene = flightPositionToScene;
export const flightVelocityFromScene = flightPositionFromScene;
export const flightVelocityToSceneToRef = flightPositionToSceneToRef;

/** Radius of native height geometry in Babylon units, matching the inertial datum. */
export function flightSceneRadius(e: FlightEnvironment, nativeHeight = 0): number {
  return flightTerrainRadius(e, nativeHeight) / flightMetresPerSceneUnit(e);
}
