import { flightAcceleration, cross, scale, add, type FlightEnvironment } from './PlanetFlight';
import { fullThrottleMassFlow, vehicleMass } from './PlanetFlightConfig';
export interface FlightVector {
  x: number;
  y: number;
  z: number;
}
export interface RocketFlightState {
  position: FlightVector;
  velocity: FlightVector;
  /** Nose tilt from launch-frame +Y, heading clockwise from +Z, and axial bank.
   * The fixed launch frame differs from radial up later in an orbit. Radians. */
  pitch: number;
  yaw: number;
  roll: number;
  fuel: number;
  throttle: number;
  /** Pitch, yaw and roll rates in radians/sec. Omitted means initially stationary. */
  angularVelocity?: FlightVector;
  /** Additional inertial spin acquired from finite terrain contact. */
  contactAngularVelocity?: FlightVector;
}
export interface RocketFlightInput {
  pitch?: number;
  yaw?: number;
  roll?: number;
  throttle?: number;
  sas: boolean;
}
export const MARS_FLIGHT_GRAVITY = 3.71;
export const ROCKET_THRUST_ACCELERATION = 18;
export const ROCKET_FUEL_BURN = 0.003;
const bounded = (n: number, min: number, max: number) =>
  Math.max(min, Math.min(max, Number.isFinite(n) ? n : 0));
const angle = (n: number) => Math.atan2(Math.sin(n), Math.cos(n));

/** In the local Mars surface frame, a nose pointing vertically up has pitch=0. */
export function rocketThrustDirection(
  state: Pick<RocketFlightState, 'pitch' | 'yaw'>
): FlightVector {
  return {
    x: Math.sin(state.yaw) * Math.sin(state.pitch),
    y: Math.cos(state.pitch),
    z: Math.cos(state.yaw) * Math.sin(state.pitch),
  };
}

/** Configured flight uses central gravity, mass, lift and drag in the fixed launch frame.
 * Omitting environment retains the legacy constant-gravity exercise for old callers.
 * Sampled terrain contact and landing-site clearance belong to the scene adapter.
 * Small internal steps keep fuel exhaustion and control damping independent of frame rate.
 */
export function stepRocketFlight(
  state: RocketFlightState,
  input: RocketFlightInput,
  dt: number,
  environment?: FlightEnvironment
): RocketFlightState {
  const rates: FlightVector = { x: 0, y: 0, z: 0, ...state.angularVelocity };
  const next: RocketFlightState = {
    ...state,
    position: { ...state.position },
    velocity: { ...state.velocity },
    angularVelocity: rates,
    fuel: bounded(state.fuel, 0, 1),
    throttle: bounded(input.throttle ?? state.throttle, 0, 1),
  };
  let authorization = environment ? Math.max(0, environment.burnLimit ?? next.fuel) : Infinity;
  let remaining = bounded(dt, 0, 1);
  while (remaining > 1e-8) {
    const h = Math.min(
      remaining,
      environment?.integrationStep ? bounded(environment.integrationStep, 1 / 120, 0.25) : 1 / 120
    );
    remaining -= h;
    for (const [axis, field] of [
      ['x', 'pitch'],
      ['y', 'yaw'],
      ['z', 'roll'],
    ] as const) {
      const command = bounded(input[field] ?? 0, -1, 1);
      const damping = input.sas && Math.abs(command) < 0.01 ? 5 : 0.12;
      // Exact integration for a constant command and damping over this substep.
      const decay = Math.exp(-damping * h);
      rates[axis] = bounded(
        rates[axis] * decay + ((command * 0.95) / damping) * (1 - decay),
        -0.9,
        0.9
      );
      next[field] = angle(next[field] + rates[axis] * h);
    }
    const requested =
      next.throttle *
      (environment
        ? fullThrottleMassFlow(environment.vehicle) / environment.vehicle.fuelMass
        : ROCKET_FUEL_BURN) *
      h;
    const delivered =
      requested > 0 ? Math.min(1, next.fuel / requested, authorization / requested) : 0;
    const acceleration = next.throttle * delivered * ROCKET_THRUST_ACCELERATION;
    const thrust = rocketThrustDirection(next);
    if (environment) {
      const burned = requested * delivered;
      const middleFuel = Math.max(0, next.fuel - burned / 2);
      const side = { x: Math.cos(next.yaw), y: 0, z: -Math.sin(next.yaw) };
      const dorsal = cross(side, thrust);
      const liftUp = add(
        scale(dorsal, Math.cos(next.roll)),
        scale(cross(thrust, dorsal), Math.sin(next.roll))
      );
      const force = next.throttle * delivered * environment.vehicle.thrustN;
      const a = flightAcceleration(
        next.position,
        next.velocity,
        middleFuel,
        thrust,
        liftUp,
        force,
        environment
      );
      const position = add(next.position, add(scale(next.velocity, h), scale(a, 0.5 * h * h)));
      const b = flightAcceleration(
        position,
        add(next.velocity, scale(a, h)),
        middleFuel,
        thrust,
        liftUp,
        force,
        environment
      );
      next.position = position;
      next.velocity = add(next.velocity, scale(add(a, b), 0.5 * h));
      next.fuel = Math.max(0, next.fuel - burned);
      authorization = Math.max(0, authorization - burned);
      continue;
    }
    next.fuel = Math.max(0, next.fuel - requested);
    const ax = thrust.x * acceleration;
    const ay = thrust.y * acceleration - MARS_FLIGHT_GRAVITY;
    const az = thrust.z * acceleration;
    next.position.x += next.velocity.x * h + 0.5 * ax * h * h;
    next.position.y += next.velocity.y * h + 0.5 * ay * h * h;
    next.position.z += next.velocity.z * h + 0.5 * az * h * h;
    next.velocity.x += ax * h;
    next.velocity.y += ay * h;
    next.velocity.z += az * h;
  }
  return next;
}

/** Damped local position hold/approach. The adapter selects a safe cruise height,
 * then lowers target.y for descent; this controller never teleports or grants fuel.
 */
export function rocketAutopilot(
  state: RocketFlightState,
  target: FlightVector,
  environment?: FlightEnvironment
): RocketFlightInput {
  const desiredX = bounded(
    (target.x - state.position.x) * 0.045 - state.velocity.x * 0.85,
    -2.2,
    2.2
  );
  const desiredZ = bounded(
    (target.z - state.position.z) * 0.045 - state.velocity.z * 0.85,
    -2.2,
    2.2
  );
  const desiredY = bounded(
    MARS_FLIGHT_GRAVITY + (target.y - state.position.y) * 0.32 - state.velocity.y * 1.25,
    0.3,
    11
  );
  const horizontal = Math.hypot(desiredX, desiredZ);
  let desiredPitch = Math.min(0.65, Math.atan2(horizontal, desiredY));
  let desiredYaw = horizontal > 0.04 ? Math.atan2(desiredX, desiredZ) : state.yaw;
  // The same thrust vector admits a reversed heading and negative nose tilt.
  // Choose the nearby attitude instead of repeatedly yawing 180° when braking.
  if (Math.abs(angle(desiredYaw - state.yaw)) > Math.PI / 2) {
    desiredYaw = angle(desiredYaw + Math.PI);
    desiredPitch = -desiredPitch;
  }
  const rates = state.angularVelocity ?? { x: 0, y: 0, z: 0 };
  return {
    pitch: bounded(angle(desiredPitch - state.pitch) * 2.6 - rates.x * 2.4, -1, 1),
    yaw: bounded(angle(desiredYaw - state.yaw) * 2.6 - rates.y * 2.4, -1, 1),
    roll: bounded(angle(-state.roll) * 2.6 - rates.z * 2.4, -1, 1),
    throttle: bounded(
      Math.hypot(horizontal, desiredY) /
        (environment
          ? environment.vehicle.thrustN / vehicleMass(state.fuel, environment.vehicle)
          : ROCKET_THRUST_ACCELERATION),
      0,
      1
    ),
    sas: true,
  };
}
