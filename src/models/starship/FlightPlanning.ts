import {
  rocketThrustDirection,
  stepRocketFlight,
  type RocketFlightState,
  type FlightVector,
  type RocketFlightInput,
} from './FlightDynamics';
import {
  localPositionToPlanet,
  flightAltitude,
  atmosphericDensity,
  dot,
  length,
  scale,
  add,
  cross,
  unit,
  type FlightEnvironment,
} from './PlanetFlight';
import {
  STANDARD_GRAVITY,
  FLIGHT_PREDICTION,
  FLIGHT_MANEUVER,
  gravitationalParameter,
  fullThrottleMassFlow,
  vehicleMass,
} from './PlanetFlightConfig';
export interface OrbitalElements {
  periapsisAltitude: number;
  apoapsisAltitude: number | null;
  eccentricity: number;
  periodSeconds: number | null;
  bound: boolean;
  specificEnergy: number;
  periapsisPosition: FlightVector;
  apoapsisPosition: FlightVector | null;
}
/** Osculating VACUUM elements; atmospheric predictions are returned separately. */
export function osculatingOrbit(s: RocketFlightState, e: FlightEnvironment): OrbitalElements {
  const r = localPositionToPlanet(s.position, e),
    mu = gravitationalParameter(e.planet),
    energy = dot(s.velocity, s.velocity) / 2 - mu / length(r),
    h = cross(r, s.velocity),
    eccentricity = Math.sqrt(Math.max(0, 1 + (2 * energy * dot(h, h)) / (mu * mu))),
    peri = dot(h, h) / mu / (1 + eccentricity),
    a = energy < 0 ? -mu / (2 * energy) : null;
  const eccentricVector = add(scale(cross(s.velocity, h), 1 / mu), scale(r, -1 / length(r)));
  const periDirection = length(eccentricVector) > 1e-7 ? unit(eccentricVector) : unit(r);
  return {
    periapsisPosition: scale(periDirection, peri),
    apoapsisPosition: a === null ? null : scale(periDirection, -a * (1 + eccentricity)),
    periapsisAltitude: peri - e.planet.radius,
    apoapsisAltitude: a === null ? null : a * (1 + eccentricity) - e.planet.radius,
    eccentricity,
    periodSeconds: a === null ? null : 2 * Math.PI * Math.sqrt((a * a * a) / mu),
    bound: energy < 0,
    specificEnergy: energy,
  };
}
export interface FlightTelemetry {
  altitude: number;
  radialSpeed: number;
  tangentialSpeed: number;
  speed: number;
  gravity: number;
  density: number;
  mass: number;
  thrustAcceleration: number;
  availableDeltaV: number;
  reserveDeltaV: number;
  landingReserve: LandingReserve;
  vacuum: OrbitalElements;
}
export function remainingDeltaV(fuel: number, e: FlightEnvironment, reserve = 0) {
  return (
    e.vehicle.ispSeconds *
    STANDARD_GRAVITY *
    Math.log(
      vehicleMass(fuel, e.vehicle) /
        vehicleMass(Math.min(Math.max(0, reserve), Math.max(0, fuel)), e.vehicle)
    )
  );
}
export function flightTelemetry(s: RocketFlightState, e: FlightEnvironment): FlightTelemetry {
  const p = localPositionToPlanet(s.position, e),
    r = length(p),
    radial = dot(s.velocity, p) / r,
    speed = length(s.velocity),
    altitude = r - e.planet.radius;
  return {
    altitude,
    radialSpeed: radial,
    tangentialSpeed: Math.sqrt(Math.max(0, speed * speed - radial * radial)),
    speed,
    gravity: gravitationalParameter(e.planet) / (r * r),
    density: atmosphericDensity(altitude, e.planet),
    mass: vehicleMass(s.fuel, e.vehicle),
    thrustAcceleration: e.vehicle.thrustN / vehicleMass(s.fuel, e.vehicle),
    availableDeltaV: remainingDeltaV(s.fuel, e, landingReserve(s, e).fuelFraction),
    reserveDeltaV: remainingDeltaV(Math.min(s.fuel, landingReserve(s, e).fuelFraction), e),
    landingReserve: landingReserve(s, e),
    vacuum: osculatingOrbit(s, e),
  };
}
export interface BurnPlan {
  deltaV: number;
  fuelRequired: number;
  burnSeconds: number;
  fuelAfter: number;
  reserveFraction: number;
  feasible: boolean;
}
/** Ideal impulse estimate. Finite thrust gravity/air losses require the actual prediction. */
export function planBurn(
  s: RocketFlightState,
  dv: number,
  e: FlightEnvironment,
  reserve = landingReserve(s, e).fuelFraction
): BurnPlan {
  const deltaV = Math.max(0, dv),
    propellant =
      vehicleMass(s.fuel, e.vehicle) *
      (1 - Math.exp(-deltaV / (e.vehicle.ispSeconds * STANDARD_GRAVITY))),
    fuelRequired = propellant / e.vehicle.fuelMass,
    fuelAfter = s.fuel - fuelRequired;
  return {
    deltaV,
    fuelRequired,
    burnSeconds: propellant / fullThrottleMassFlow(e.vehicle),
    fuelAfter,
    reserveFraction: reserve,
    feasible: Number.isFinite(dv) && dv >= 0 && fuelAfter >= reserve,
  };
}
export interface TrajectoryPoint {
  time: number;
  position: FlightVector;
  altitude: number;
}
export interface FlightPrediction {
  points: TrajectoryPoint[];
  impact: TrajectoryPoint | null;
  elapsed: number;
  truncated: boolean;
  model: 'atmospheric-coast' | 'powered' | 'maneuver';
  vacuum: OrbitalElements;
}
/** Bounded actual-force prediction. Impact uses the reference sphere, not local obstacle clearance. */
export function predictFlight(
  s: RocketFlightState,
  e: FlightEnvironment,
  o: {
    seconds?: number;
    step?: number;
    sampleEvery?: number;
    powered?: boolean;
    maneuver?: ManeuverPlan;
  } = {}
): FlightPrediction {
  const seconds = Math.max(
      0,
      Math.min(FLIGHT_PREDICTION.maxSeconds, o.seconds ?? FLIGHT_PREDICTION.defaultSeconds)
    ),
    dt = Math.max(0.05, Math.min(1, o.step ?? FLIGHT_PREDICTION.outputStep)),
    sample = Math.max(dt, seconds / (FLIGHT_PREDICTION.maxPoints - 3), o.sampleEvery ?? 0),
    points: TrajectoryPoint[] = [];
  let state = {
      ...s,
      position: { ...s.position },
      velocity: { ...s.velocity },
      throttle: o.powered ? s.throttle : 0,
    },
    time = 0,
    next = 0,
    impact: TrajectoryPoint | null = null;
  const env = { ...e, burnLimit: undefined, integrationStep: FLIGHT_PREDICTION.integrationStep };
  let activeManeuver = o.maneuver;
  while (time <= seconds + 1e-8) {
    const p = { time, position: { ...state.position }, altitude: flightAltitude(state, env) };
    if (time >= next - 1e-8 || time >= seconds) {
      points.push(p);
      next = time + sample;
    }
    if (
      p.altitude <= 0 &&
      (time > 0 || dot(state.velocity, localPositionToPlanet(state.position, env)) < 0)
    ) {
      impact = p;
      break;
    }
    if (time >= seconds) break;
    const h = Math.min(dt, seconds - time);
    if (
      activeManeuver &&
      (maneuverComplete(state, env, activeManeuver) ||
        state.fuel <= landingReserve(state, env).fuelFraction)
    ) {
      activeManeuver = undefined;
      state.throttle = 0;
    }
    state = stepRocketFlight(
      state,
      activeManeuver ? maneuverGuidance(state, env, activeManeuver) : { sas: true },
      h,
      env
    );
    time += h;
  }
  return {
    points,
    impact,
    elapsed: time,
    truncated: !impact && time >= seconds,
    model: o.maneuver ? 'maneuver' : o.powered ? 'powered' : 'atmospheric-coast',
    vacuum: osculatingOrbit(s, env),
  };
}
export function circularizationDeltaV(s: RocketFlightState, e: FlightEnvironment) {
  const t = flightTelemetry(s, e);
  return Math.hypot(
    t.radialSpeed,
    Math.sqrt(gravitationalParameter(e.planet) / (e.planet.radius + t.altitude)) - t.tangentialSpeed
  );
}
export type ManeuverKind = 'orbit' | 'circularize' | 'deorbit';
export interface ManeuverPlan extends BurnPlan {
  kind: ManeuverKind;
  direction: FlightVector;
  targetVelocity: FlightVector;
  targetAltitude: number;
  warning: string | null;
}
export function maneuverPlan(
  s: RocketFlightState,
  e: FlightEnvironment,
  kind: ManeuverKind
): ManeuverPlan {
  const r = localPositionToPlanet(s.position, e),
    radius = length(r),
    up = unit(r),
    radial = dot(s.velocity, up),
    tangent = unit(add(s.velocity, scale(up, -radial))),
    fallback = unit(cross({ x: 1, y: 0, z: 0 }, up)),
    along = length(tangent) > 0.5 ? tangent : fallback,
    mu = gravitationalParameter(e.planet);
  let targetAltitude = flightAltitude(s, e),
    speed = Math.sqrt(mu / radius);
  if (kind === 'deorbit') {
    const peri =
        e.planet.radius +
        Math.min(
          e.planet.atmosphere.top * FLIGHT_MANEUVER.entryPeriapsisFactor,
          Math.max(0, targetAltitude * 0.25)
        ),
      a = (radius + Math.min(peri, radius)) / 2;
    speed = Math.sqrt(Math.max(0, mu * (2 / radius - 1 / a)));
    targetAltitude = peri - e.planet.radius;
  }
  if (kind === 'orbit')
    targetAltitude = Math.max(
      targetAltitude,
      e.planet.atmosphere.top * e.vehicle.orbitAltitudeFactor
    );
  const climbing =
    kind === 'orbit' && targetAltitude > flightAltitude(s, e) + FLIGHT_MANEUVER.altitudeTolerance;
  const targetRadius = e.planet.radius + targetAltitude;
  const ascentSpeed = climbing
    ? Math.sqrt(Math.max(0, 2 * mu * (1 / radius - 1 / targetRadius)))
    : 0;
  const targetVelocity = climbing
      ? add(scale(up, ascentSpeed), scale(along, Math.max(0, dot(s.velocity, along))))
      : scale(along, speed),
    change = add(targetVelocity, scale(s.velocity, -1)),
    deltaV = length(change) + (climbing ? Math.sqrt(mu / targetRadius) : 0),
    budget = planBurn(s, deltaV, e);
  const blocked = kind !== 'orbit' && flightAltitude(s, e) < e.planet.atmosphere.top;
  return {
    ...budget,
    feasible: budget.feasible && !blocked,
    kind,
    direction: unit(change),
    targetVelocity,
    targetAltitude,
    warning: blocked
      ? 'Climb above the atmosphere before an orbital burn.'
      : flightAltitude(s, e) < e.planet.atmosphere.top
        ? 'Ideal impulse estimate; finite-burn and atmospheric losses can prevent completion.'
        : null,
  };
}
/** Finite-thrust velocity matching. The runtime owns completion tolerance, fuel authorization and ascent sequencing. */
export function maneuverGuidance(
  s: RocketFlightState,
  e: FlightEnvironment,
  p: ManeuverPlan
): RocketFlightInput {
  const r = localPositionToPlanet(s.position, e),
    up = unit(r),
    radial = dot(s.velocity, up);
  const along = unit(add(s.velocity, scale(up, -radial)));
  const tangent = length(along) > 0.5 ? along : unit(cross({ x: 1, y: 0, z: 0 }, up));
  const targetRadius = e.planet.radius + p.targetAltitude;
  const climbing =
    p.kind === 'orbit' &&
    flightAltitude(s, e) < p.targetAltitude - FLIGHT_MANEUVER.altitudeTolerance;
  const radialTarget = climbing
    ? Math.sqrt(
        Math.max(0, 2 * gravitationalParameter(e.planet) * (1 / length(r) - 1 / targetRadius))
      )
    : 0;
  const desired =
    p.kind === 'orbit'
      ? add(
          scale(up, radialTarget),
          scale(
            tangent,
            climbing
              ? Math.max(0, dot(s.velocity, tangent))
              : Math.sqrt(gravitationalParameter(e.planet) / length(r))
          )
        )
      : scale(
          tangent,
          p.kind === 'circularize'
            ? Math.sqrt(gravitationalParameter(e.planet) / length(r))
            : Math.sqrt(
                Math.max(
                  0,
                  gravitationalParameter(e.planet) *
                    (2 / length(r) - 2 / (length(r) + Math.min(length(r), targetRadius)))
                )
              )
        );
  const change = add(desired, scale(s.velocity, -1)),
    direction = unit(change),
    horizontal = Math.hypot(direction.x, direction.z),
    angle = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));
  // Vertical thrust has no preferred azimuth. Keep the current heading and
  // damp its rate until there is a meaningful horizontal direction to follow.
  let pitch = Math.atan2(horizontal, direction.y),
    yaw = horizontal > 1e-5 ? Math.atan2(direction.x, direction.z) : s.yaw;
  if (Math.abs(angle(yaw - s.yaw)) > Math.PI / 2) {
    yaw = angle(yaw + Math.PI);
    pitch = -pitch;
  }
  const rates = s.angularVelocity ?? { x: 0, y: 0, z: 0 },
    aligned = dot(rocketThrustDirection(s), direction) > Math.cos(0.15);
  return {
    pitch: Math.max(-1, Math.min(1, angle(pitch - s.pitch) * 2.6 - rates.x * 2.4)),
    yaw: Math.max(-1, Math.min(1, angle(yaw - s.yaw) * 2.6 - rates.y * 2.4)),
    roll: Math.max(-1, Math.min(1, -s.roll * 2.6 - rates.z * 2.4)),
    sas: true,
    throttle: aligned
      ? Math.min(1, length(change) / (e.vehicle.thrustN / vehicleMass(s.fuel, e.vehicle)))
      : 0,
  };
}

export interface LandingReserve {
  fuelFraction: number;
  deltaV: number;
  adequate: boolean;
  model: 'conservative-airless-direct-descent';
}
/** Conservative direct descent: cancel tangential speed then stop an airless fall.
 * A 20% velocity margin and20m/s terminal allowance; no aerodynamic savings promised. */
export function landingReserve(s: RocketFlightState, e: FlightEnvironment): LandingReserve {
  const r = localPositionToPlanet(s.position, e),
    radius = length(r),
    radial = dot(s.velocity, r) / radius,
    tangent = Math.sqrt(Math.max(0, dot(s.velocity, s.velocity) - radial * radial)),
    mu = gravitationalParameter(e.planet),
    impact = Math.sqrt(
      Math.max(
        0,
        radial * radial + 2 * mu * (1 / e.planet.radius - 1 / Math.max(radius, e.planet.radius))
      )
    ),
    deltaV = e.vehicle.reserveVelocityFactor * (tangent + impact) + e.vehicle.reserveTerminalDeltaV;
  const required =
      (e.vehicle.dryMass * (Math.exp(deltaV / (e.vehicle.ispSeconds * STANDARD_GRAVITY)) - 1)) /
      e.vehicle.fuelMass,
    fuelFraction = Math.max(e.vehicle.reserveFraction, required);
  return {
    fuelFraction,
    deltaV,
    adequate: s.fuel >= fuelFraction,
    model: 'conservative-airless-direct-descent',
  };
}

export function maneuverComplete(
  s: RocketFlightState,
  e: FlightEnvironment,
  p: ManeuverPlan
): boolean {
  const t = flightTelemetry(s, e);
  return p.kind === 'deorbit'
    ? t.vacuum.bound &&
        t.vacuum.periapsisAltitude <
          Math.min(
            e.planet.atmosphere.top * FLIGHT_MANEUVER.entryPeriapsisFactor,
            t.altitude * FLIGHT_MANEUVER.entryPeriapsisFactor
          )
    : t.altitude > e.planet.atmosphere.top &&
        t.vacuum.periapsisAltitude > e.planet.atmosphere.top &&
        Math.abs(t.radialSpeed) < FLIGHT_MANEUVER.radialSpeedTolerance &&
        t.vacuum.eccentricity < FLIGHT_MANEUVER.eccentricityTolerance;
}
