import { Quaternion, Vector3 } from '@babylonjs/core';
import type { FlightVector, RocketFlightState } from './FlightDynamics';
import {
  flightAngularVelocity,
  flightAttitudeQuaternion,
  reframeFlightAttitude,
} from './FlightAttitude';
import { localPositionToPlanet, length, type FlightEnvironment } from './PlanetFlight';
import { gravitationalParameter, vehicleMass } from './PlanetFlightConfig';
import { flightMetresPerSceneUnit } from './FlightSceneFrame';
import {
  evaluateLandingTouchdown,
  LANDING_CONTACT_LIMITS,
  type LandingContactAssessment,
  type LandingContactLimits,
} from './LandingContacts';

/** Contact timing and damping are explicit gameplay solver parameters. Lengths
 * in LandingContacts describe native model geometry; forces here always use N. */
export const FLIGHT_CONTACT = Object.freeze({
  maximumStepSeconds: 0.25,
  contactTolerance: 0.015,
  settledLinearSpeed: 0.3,
  settledAngularSpeed: 0.08,
  impactTiltRadians: 0.35,
  spinDamping: 1.8,
  anchoredSpinDamping: 4,
  hullRestSpinDamping: 15,
  hullRestUp: 0.2,
  maximumSpin: 6,
});

export interface FlightContactOptions {
  dt: number;
  /** Inertial contact spin in world radians/s, distinct from pilot Euler rates. */
  spin: FlightVector;
  anchored?: boolean;
  gravity?: number;
  /** Native geometry and SI force/speed overrides, matching LandingContacts. */
  limits?: Partial<LandingContactLimits>;
}
export type FlightContactResponse = ReturnType<typeof evaluateLandingTouchdown>;
export interface FlightContactStep {
  state: RocketFlightState;
  spin: FlightVector;
  response: FlightContactResponse | null;
  /** All three foot top samples are known; not a claim that all bear load. */
  complete: boolean;
  touching: boolean;
  settled: boolean;
  impact: boolean;
}
const finiteVector = (v: FlightVector) => [v.x, v.y, v.z].every(Number.isFinite);
const clone = (s: RocketFlightState): RocketFlightState => ({
  ...s,
  position: { ...s.position },
  velocity: { ...s.velocity },
  ...(s.angularVelocity ? { angularVelocity: { ...s.angularVelocity } } : {}),
});

/** Convert dimensional geometry once. Slopes, yaw, friction and force caps are
 * dimensionless or SI and must not grow when scene units are compressed. */
export function physicalLandingContacts(
  contacts: LandingContactAssessment,
  metresPerUnit: number
): LandingContactAssessment {
  const point = (p: FlightVector) => ({
    x: p.x * metresPerUnit,
    y: p.y * metresPerUnit,
    z: p.z * metresPerUnit,
  });
  return {
    ...contacts,
    position: point(contacts.position),
    roughness: contacts.roughness * metresPerUnit,
    supportMargin: contacts.supportMargin * metresPerUnit,
    plane: { ...contacts.plane, y: contacts.plane.y * metresPerUnit },
    legs: contacts.legs.map((leg) => ({
      ...leg,
      ...point(leg),
      stroke: leg.stroke * metresPerUnit,
      embed: leg.embed * metresPerUnit,
      attachmentY: leg.attachmentY * metresPerUnit,
    })),
  };
}
function physicalLimits(k: number, overrides: Partial<LandingContactLimits> = {}) {
  const limits = { ...LANDING_CONTACT_LIMITS, ...overrides };
  for (const field of [
    'maxRoughness',
    'minStroke',
    'maxStroke',
    'embedDepth',
    'maxEmbedDepth',
    'footRadius',
    'minSupportMargin',
    'hullClearance',
    'comHeight',
  ] as const)
    limits[field] *= k;
  return limits;
}

/** Apply contact AFTER the free-flight integrator's gravity/thrust step. Only
 * reaction impulses are added: gravity must not be subtracted a second time.
 *
 * Penetration projection repairs collision overlap at this physical footprint;
 * it never moves horizontally or resets velocity, attitude, fuel or controls.
 * Missing foot samples leave the state untouched so the caller can load/divert
 * using its conservative centre/coarse collision without certifying a landing.
 * The caller latches impact and times consecutive settled frames before saving.
 */
export function applyFlightContact(
  source: RocketFlightState,
  environment: FlightEnvironment,
  nativeContacts: LandingContactAssessment,
  options: FlightContactOptions
): FlightContactStep {
  const state = clone(source),
    spin = { x: options.spin.x, y: options.spin.y, z: options.spin.z };
  const result: FlightContactStep = {
    state,
    spin,
    response: null,
    complete: false,
    touching: false,
    settled: false,
    impact: false,
  };
  const k = flightMetresPerSceneUnit(environment);
  const complete =
    k > 0 &&
    Number.isFinite(k) &&
    nativeContacts.reason !== 'unloaded' &&
    nativeContacts.legs.length === 3 &&
    finiteVector(nativeContacts.position) &&
    nativeContacts.legs.every(
      (leg) => finiteVector(leg) && [leg.stroke, leg.embed, leg.attachmentY].every(Number.isFinite)
    );
  if (
    !complete ||
    !finiteVector(state.position) ||
    !finiteVector(state.velocity) ||
    !finiteVector(spin) ||
    ![state.pitch, state.yaw, state.roll, state.fuel, state.throttle, options.dt].every(
      Number.isFinite
    )
  )
    return result;
  result.complete = true;
  const dt = Math.min(FLIGHT_CONTACT.maximumStepSeconds, Math.max(0, options.dt));
  const contacts = physicalLandingContacts(nativeContacts, k);
  if (
    dt === 0 ||
    state.position.y > contacts.position.y + FLIGHT_CONTACT.contactTolerance * k ||
    state.velocity.y > 0
  )
    return result;
  result.touching = true;
  const radius = Math.max(1, length(localPositionToPlanet(state.position, environment)));
  const gravity = options.gravity ?? gravitationalParameter(environment.planet) / (radius * radius);
  if (!Number.isFinite(gravity) || gravity < 0 || gravity >= 1000) return result;
  const mass = vehicleMass(state.fuel, environment.vehicle);
  const limits = physicalLimits(k, options.limits);
  const nose = Vector3.Up().applyRotationQuaternion(flightAttitudeQuaternion(state));
  const response = evaluateLandingTouchdown({
    contacts,
    mass,
    gravity,
    velocity: state.velocity,
    pitch: state.pitch,
    roll: state.roll,
    bodyUp: nose,
    dt,
    anchored: options.anchored,
    limits,
  });
  // The helper bounds total demand; this adapter also bounds EACH leg's load.
  // A COM near an edge must not assign multiple legs' capacity to one pylon.
  const normalForces = response.normalForces.map((leg) => ({
    id: leg.id,
    force: Math.min(limits.maxLegForce, Math.max(0, leg.force)),
  }));
  const force = normalForces.reduce((sum, leg) => sum + leg.force, 0);
  const originalForce = (response.verticalAcceleration + gravity) * mass;
  const anchorForce = Math.max(0, response.frictionForce - limits.friction * originalForce);
  const frictionForce = limits.friction * force + anchorForce;
  const horizontalSpeed = Math.hypot(state.velocity.x, state.velocity.z);
  const lateralDemand = (mass * horizontalSpeed) / Math.max(0.25, dt);
  const lateralExcess = Math.max(0, lateralDemand - frictionForce);
  const com = {
    x: contacts.position.x + nose.x * limits.comHeight,
    z: contacts.position.z + nose.z * limits.comHeight,
  };
  const torque = {
    x:
      normalForces.reduce((sum, leg, i) => sum - (contacts.legs[i].z - com.z) * leg.force, 0) +
      (horizontalSpeed
        ? (state.velocity.z / horizontalSpeed) * lateralExcess * limits.comHeight
        : 0),
    z:
      normalForces.reduce((sum, leg, i) => sum + (contacts.legs[i].x - com.x) * leg.force, 0) -
      (horizontalSpeed
        ? (state.velocity.x / horizontalSpeed) * lateralExcess * limits.comHeight
        : 0),
  };
  const supportRadiusSquared = Math.max(
    ...contacts.legs.map(
      (leg) => (leg.x - contacts.position.x) ** 2 + (leg.z - contacts.position.z) ** 2
    )
  );
  const inertia = Math.max(1, (mass * (limits.comHeight ** 2 + supportRadiusSquared)) / 3);
  if (![force, frictionForce, inertia, torque.x, torque.z].every(Number.isFinite)) {
    result.complete = false;
    result.touching = false;
    return result;
  }
  response.normalForces = normalForces;
  response.frictionForce = frictionForce;
  response.horizontalDeceleration = Math.min(lateralDemand, frictionForce) / mass;
  response.verticalAcceleration = force / mass - gravity;
  response.torque = torque;
  response.angularAccelerationVector = { x: torque.x / inertia, z: torque.z / inertia };
  response.overturnTorque =
    Math.max(0, -response.supportMargin) * mass * gravity + lateralExcess * limits.comHeight;
  response.angularAcceleration = response.overturnTorque / inertia;
  response.toppled ||=
    response.overturnTorque > Math.max(0, response.supportMargin) * mass * gravity;
  response.stable &&= !response.toppled;
  result.response = response;
  state.position.y = Math.max(state.position.y, contacts.position.y);
  // A unilateral inelastic impulse cannot push the body back into the air.
  state.velocity.y += Math.min(-state.velocity.y, (force / mass) * dt);
  const fraction = horizontalSpeed
    ? Math.max(0, 1 - (response.horizontalDeceleration * dt) / horizontalSpeed)
    : 1;
  state.velocity.x *= fraction;
  state.velocity.z *= fraction;
  const damping =
    nose.y <= FLIGHT_CONTACT.hullRestUp
      ? FLIGHT_CONTACT.hullRestSpinDamping
      : options.anchored
        ? FLIGHT_CONTACT.anchoredSpinDamping
        : FLIGHT_CONTACT.spinDamping;
  const decay = Math.exp(-damping * dt);
  spin.x = Math.max(
    -FLIGHT_CONTACT.maximumSpin,
    Math.min(
      FLIGHT_CONTACT.maximumSpin,
      (spin.x + response.angularAccelerationVector.x * dt) * decay
    )
  );
  spin.y *= decay;
  spin.z = Math.max(
    -FLIGHT_CONTACT.maximumSpin,
    Math.min(
      FLIGHT_CONTACT.maximumSpin,
      (spin.z + response.angularAccelerationVector.z * dt) * decay
    )
  );
  const magnitude = length(spin);
  if (magnitude > 1e-10) {
    const axis = new Vector3(spin.x, spin.y, spin.z).scale(1 / magnitude);
    const rotation = Quaternion.RotationAxis(axis, magnitude * dt);
    const attitude = reframeFlightAttitude(state, (v) =>
      new Vector3(v.x, v.y, v.z).applyRotationQuaternion(rotation)
    );
    state.pitch = attitude.pitch;
    state.yaw = attitude.yaw;
    state.roll = attitude.roll;
    // Pilot Euler rates remain owned by the flight integrator. The independent
    // inertial contact spin is returned above and must be retained by the caller.
  }
  result.impact =
    response.toppled ||
    !contacts.safe ||
    response.impactSpeed > limits.maxTouchdownSpeed ||
    nose.y < Math.cos(FLIGHT_CONTACT.impactTiltRadians);
  // Settled describes motion, not safety. A known but over-limit slope can
  // support an emergency stop; only response.stable may certify controlled landing.
  // Euler rates are not independent physical axes at a vertical nose: yaw and
  // axial roll may cancel. Sum actual inertial pilot spin and the returned
  // contact spin, rather than testing either rate array on its own.
  const pilotSpin = flightAngularVelocity(state);
  const angularSpeed = Math.hypot(pilotSpin.x + spin.x, pilotSpin.y + spin.y, pilotSpin.z + spin.z);
  result.settled =
    length(state.velocity) < FLIGHT_CONTACT.settledLinearSpeed &&
    angularSpeed < FLIGHT_CONTACT.settledAngularSpeed;
  return result;
}
