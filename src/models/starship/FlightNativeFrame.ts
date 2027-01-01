import { Quaternion, Vector3 } from '@babylonjs/core';
import { localPosition, worldPosition } from '@/models/machines/Spatial';
import { frameHeadingDelta, type PlanetPoint } from '@/models/terrain/PlanetTopology';
import WorldManager from '@/models/terrain/WorldManager';
import { flightAttitudeQuaternion, reframeFlightAttitude } from './FlightAttitude';
import { applyFlightContact, type FlightContactOptions } from './FlightContactStep';
import type { FlightVector, RocketFlightState } from './FlightDynamics';
import {
  flightMetresPerSceneUnit,
  flightPositionFromScene,
  flightPositionToScene,
} from './FlightSceneFrame';
import type { LandingContactAssessment } from './LandingContacts';
import {
  add,
  dot,
  flightTerrainRadius,
  length,
  localPositionToPlanet,
  planetPositionToLocal,
  planetVectorToAddress,
  planetVectorToGlobe,
  scale,
  unit,
  type FlightEnvironment,
} from './PlanetFlight';
import { PIONEER_SURFACE_FLIGHT as SURFACE } from './PlanetFlightConfig';

export const NATIVE_FLIGHT_FADE = { terrainFadeStart: 80, terrainFadeRange: 120 };
type Origin = ReturnType<typeof WorldManager.getSpatialOrigin>;
const vector = (v: FlightVector) => new Vector3(v.x, v.y, v.z);

/** Inverse of planetVectorToGlobe. The inertial frame always has east/up/south
 * axes, including when a nearby native chunk uses a polar chart. */
function vectorInFrame(v: FlightVector, address: PlanetPoint, e: FlightEnvironment) {
  const basis = (axis: FlightVector) => planetVectorToGlobe(axis, address, e.planet);
  return {
    x: dot(v, basis({ x: 1, y: 0, z: 0 })),
    y: dot(v, basis({ x: 0, y: 1, z: 0 })),
    z: dot(v, basis({ x: 0, y: 0, z: 1 })),
  };
}

export function geographicPlanetPoint(point: FlightVector, e: FlightEnvironment, geo: PlanetPoint) {
  const radius = flightTerrainRadius(e, point.y);
  return vectorInFrame(planetVectorToGlobe({ x: 0, y: radius, z: 0 }, point, e.planet), geo, e);
}

export function nativeToFlightPosition(
  point: FlightVector,
  e: FlightEnvironment,
  geo: PlanetPoint,
  origin = WorldManager.getSpatialOrigin()
) {
  const address = worldPosition({ position: point }, origin);
  return planetPositionToLocal(geographicPlanetPoint(address, e, geo), e);
}

/** Position follows the native chart exactly. Velocities, torques and body axes
 * use an orthonormal basis at the subpoint, never the chart's distorted metric. */
export function nativeFlightFrame(
  position: FlightVector,
  e: FlightEnvironment,
  geo: PlanetPoint,
  origin: Origin = WorldManager.getSpatialOrigin()
) {
  const radial = localPositionToPlanet(position, e),
    address = planetVectorToAddress(radial, geo, e.planet),
    height = (length(radial) - flightTerrainRadius(e, 0)) / flightMetresPerSceneUnit(e),
    point = localPosition({ x: address.x, y: height, z: address.z }, origin),
    centre = localPosition({ x: geo.x, y: 0, z: geo.z }, origin),
    theta = frameHeadingDelta('raster', origin.chart, address),
    c = Math.cos(theta),
    s = Math.sin(theta);
  const rotate = (v: FlightVector, sine: number) => ({
    x: c * v.x + sine * v.z,
    y: v.y,
    z: c * v.z - sine * v.x,
  });
  const toNative = (v: FlightVector) =>
    rotate(vectorInFrame(planetVectorToGlobe(v, geo, e.planet), address, e), s);
  const toFlight = (v: FlightVector) =>
    vectorInFrame(planetVectorToGlobe(rotate(v, -s), address, e.planet), geo, e);
  return {
    radial,
    address,
    chart: origin.chart,
    point,
    toNative,
    toFlight,
    patchDistance: Math.hypot(point.x - centre.x, point.z - centre.z),
  };
}
type NativeFrame = ReturnType<typeof nativeFlightFrame>;

export function nativeScenePosition(
  position: FlightVector,
  e: FlightEnvironment,
  geo: PlanetPoint,
  origin = WorldManager.getSpatialOrigin()
): FlightVector {
  return nativeFlightFrame(position, e, geo, origin).point;
}

/** Passive tangent change. Its anchor may be anywhere in the visible chart.
 * This never commits terrain or changes the robot's position. */
export function reframeFlight(
  state: RocketFlightState,
  e: FlightEnvironment,
  geo: PlanetPoint,
  address: PlanetPoint,
  sceneAnchor: FlightVector
) {
  const anchor = flightPositionFromScene(sceneAnchor, e);
  const environment = { ...e, anchor, frameRadius: flightTerrainRadius(e, 0) + anchor.y };
  const rotate = (v: FlightVector) =>
    vectorInFrame(planetVectorToGlobe(v, geo, e.planet), address, e);
  const transformPosition = (v: FlightVector) =>
    planetPositionToLocal(rotate(localPositionToPlanet(v, e)), environment);
  const next = {
    ...state,
    ...reframeFlightAttitude(state, rotate),
    position: transformPosition(state.position),
    velocity: rotate(state.velocity),
    contactAngularVelocity: rotate(state.contactAngularVelocity ?? Vector3.ZeroReadOnly),
  };
  return { state: next, environment, rotate, transformPosition };
}

/** Dorsal heading remains continuous through vertical and signed-pitch changes
 * where Euler yaw and bank may each reverse by half a turn. */
export function dorsalHeading(rotation: Quaternion, frame?: NativeFrame) {
  const axis = Vector3.Forward().applyRotationQuaternion(rotation);
  const dorsal = frame ? frame.toNative(axis) : axis;
  return Math.atan2(dorsal.x, dorsal.z);
}

/** Run the existing finite-leg solver in the radial frame, in SI units.
 * Only actual contact can change inertial state. Penetration correction is
 * normal to the subpoint, so the solver cannot pull the ship toward a pad. */
export function applyNativeFlightContact(
  state: RocketFlightState,
  e: FlightEnvironment,
  frame: NativeFrame,
  contacts: LandingContactAssessment,
  options: FlightContactOptions
) {
  const position = flightPositionFromScene(frame.point, e);
  const local = {
    ...state,
    ...reframeFlightAttitude(state, frame.toNative),
    position,
    velocity: frame.toNative(state.velocity),
  };
  const result = applyFlightContact(
    local,
    {
      ...e,
      anchor: { x: position.x, y: 0, z: position.z },
      frameRadius: flightTerrainRadius(e, 0),
    },
    contacts,
    { ...options, spin: frame.toNative(options.spin) }
  );
  if (!result.touching) return { ...result, state, spin: options.spin };
  const corrected = result.state;
  const spin = frame.toFlight(result.spin);
  return {
    ...result,
    spin,
    state: {
      ...state,
      // Keep the signed-pitch control representation when a pure translational
      // impulse left the body untouched. Equivalent Euler angles can differ by π.
      ...(length(result.spin) > 1e-10 ? reframeFlightAttitude(corrected, frame.toFlight) : {}),
      position: add(state.position, scale(unit(frame.radial), corrected.position.y - position.y)),
      velocity: frame.toFlight(corrected.velocity),
      contactAngularVelocity: spin,
    },
  };
}

function patchWeight(distance: number) {
  return Math.min(
    1,
    Math.max(
      0,
      (SURFACE.fineRadiusScene - distance) /
        (SURFACE.fineRadiusScene - SURFACE.stagingRelevanceScene)
    )
  );
}

/** One ship-derived blend for body, focus point, up and local marker. The
 * horizontal gate excludes distant addresses (even on the opposite radial). */
export function flightNativeWeight(frame: NativeFrame, ground: number) {
  const { terrainFadeStart, terrainFadeRange } = NATIVE_FLIGHT_FADE;
  const fade = Math.min(
    1,
    Math.max(0, (frame.point.y - ground - terrainFadeStart) / terrainFadeRange)
  );
  return (1 - fade) * patchWeight(frame.patchDistance);
}

/** Chase follows the wing line. Unlike the dorsal axis it does not reverse
 * as the nose passes through horizontal. Near a knife-edge bank the line
 * projects to a point, so keep the last side until it is well defined again. */
function chaseHeading(rotation: Quaternion, previous?: number) {
  const right = Vector3.Right().applyRotationQuaternion(rotation);
  if (Math.hypot(right.x, right.z) < 0.05) return previous ?? dorsalHeading(rotation);
  const angle = Math.atan2(-right.z, right.x);
  if (previous === undefined || Math.cos(angle - previous) >= 0) return angle;
  // Pick the nearer end of the same line after crossing a vertical wing.
  return Math.atan2(right.z, -right.x);
}

export function flightScenePose(
  state: RocketFlightState,
  e: FlightEnvironment,
  frame: NativeFrame,
  weight: number,
  previousHeading?: number
) {
  const far = flightAttitudeQuaternion(state);
  const near = flightAttitudeQuaternion(reframeFlightAttitude(state, frame.toNative));
  const rotation = weight === 0 ? far : Quaternion.Slerp(far, near, weight);
  // Cancel the body attitude for lighting and sky rays. The camera keeps its
  // own interpolation between radial up and the terrain's vertical axis.
  const sceneToSky = near.multiply(rotation.conjugate()).normalize();
  const heading = chaseHeading(rotation, previousHeading);
  return {
    position: Vector3.Lerp(
      vector(flightPositionToScene(state.position, e)),
      vector(frame.point),
      weight
    ),
    rotation,
    heading,
    nose: Vector3.Up().applyRotationQuaternion(rotation),
    sceneToSky,
    up: Vector3.Lerp(vector(frame.radial).normalize(), Vector3.UpReadOnly, weight).normalize(),
  };
}

export function flightSceneMarker(
  target: FlightVector,
  e: FlightEnvironment,
  geo: PlanetPoint,
  frame: NativeFrame,
  weight: number,
  lift: number
) {
  const radial = geographicPlanetPoint(target, e, geo);
  const far = flightPositionToScene(planetPositionToLocal(radial, e), e);
  const near = localPosition(target, WorldManager.getSpatialOrigin());
  const blend = weight * patchWeight(Math.hypot(near.x - frame.point.x, near.z - frame.point.z));
  const up = Vector3.Lerp(vector(radial).normalize(), Vector3.UpReadOnly, blend).normalize();
  const position = Vector3.Lerp(vector(far), vector(near), blend);
  up.scaleAndAddToRef(lift, position);
  return { position, up };
}
