import {
  rocketThrustDirection,
  stepRocketFlight,
  type FlightVector,
  type RocketFlightInput,
  type RocketFlightState,
} from './FlightDynamics';
import {
  add,
  cross,
  dot,
  length,
  localPositionToPlanet,
  scale,
  unit,
  type FlightEnvironment,
} from './PlanetFlight';
import { gravitationalParameter, vehicleMass } from './PlanetFlightConfig';
import { landingReserve, remainingDeltaV } from './FlightPlanning';
import { landingAssessment } from './LandingGuidance';

/** SI tuning; no distance is inferred from the saved atlas address scale. */
export const FLIGHT_ROUTE = {
  orbitalDistance: 15000,
  minimumCruiseHeight: 100,
  maximumHopHeight: 1200,
  heightPerDistance: 0.3,
  approachHeight: 35,
  approachDistance: 18,
  approachSpeed: 5,
  approachHeightTolerance: 18,
  maximumClimbSpeed: 55,
  maximumDescentSpeed: 45,
  maximumHopSpeed: 100,
  velocityGain: 0.65,
  heightGain: 0.18,
  distanceGain: 0.12,
  brakingFraction: 0.45,
  descentProgradeFraction: 0,
  speedMargin: 0.65,
  liftOffHeight: 30,
  planeTolerance: 0.1,
  orbitalPlaneSpeed: 80,
  alignmentTolerance: 0.18,
  fuelUncertainty: 0.015,
  entryAngle: 1.4,
  entryCaptureHeight: 900,
  entryCaptureDistance: 2400,
  entryWindow: 0.015,
  entrySpeedTolerance: 1,
  orbitHeightTolerance: 150,
  orbitRadialTolerance: 2,
  orbitSpeedTolerance: 3,
  entryAngleSpread: 0.3,
  entryHeightSpread: 300,
  entryCandidates: 9,
  predictionSeconds: 1800,
  maximumPredictionSeconds: 3600,
  maximumPredictionSteps: 20000,
  predictionStep: 0.25,
  sampleSeconds: 2,
  maximumSamples: 1000,
  maximumTerrainIntrusion: 0.5,
};
export type FlightRouteOptions = typeof FLIGHT_ROUTE;
export type FlightRoutePhase =
  | 'ascent'
  | 'cruise'
  | 'coast'
  | 'deorbit'
  | 'brake'
  | 'approach'
  | 'aborted';
export type FlightRouteAbort =
  | 'invalid-target'
  | 'plane-change'
  | 'insufficient-fuel'
  | 'surface-intersection'
  | 'prediction-timeout';
export interface FlightRouteRequest {
  /** The original address is never overwritten with the safe landing address. */
  requestedWaypoint: { x: number; z: number };
  /** Resolved contact location, planet-centred in the current launch basis. */
  landingTarget: FlightVector;
  options?: Partial<FlightRouteOptions>;
}
export interface FlightRoutePoint {
  /** Physical launch-frame local position, matching RocketFlightState. */
  time: number;
  position: FlightVector;
  velocity: FlightVector;
  fuel: number;
  phase: FlightRoutePhase;
}
export interface FlightRouteBurn {
  phase: FlightRoutePhase;
  startSeconds: number;
  endSeconds: number;
  fuelRequired: number;
}
export interface FlightRouteEntry {
  apoDirection: FlightVector;
  apoRadius: number;
  angularMomentum: number;
  captureHeight: number;
}
export interface FlightRoutePlan {
  requestedWaypoint: { x: number; z: number };
  landingTarget: FlightVector;
  planeNormal: FlightVector;
  departureRadius: number;
  cruiseHeight: number;
  orbital: boolean;
  options: FlightRouteOptions;
  feasible: boolean;
  abortReason: FlightRouteAbort | null;
  /** Actual-force rollout includes attitude slew, air, gravity and mass flow. */
  prediction: FlightRoutePoint[];
  burns: FlightRouteBurn[];
  travelSeconds: number;
  firstBurnSeconds: number | null;
  deorbitSeconds: number | null;
  fuelRequired: number;
  landingReserve: number;
  fuelAfter: number;
  entry: FlightRouteEntry | null;
  orbitSeconds: number | null;
  captureSeconds: number | null;
  model: 'finite-thrust-great-circle';
}
export interface FlightRouteGuidance {
  stage: 'hop' | 'ascent' | 'orbital-coast' | 'orbital-entry' | 'terminal-capture';
  command: RocketFlightInput;
  phase: FlightRoutePhase;
  targetVelocity: FlightVector;
  groundDistance: number;
  heightAboveTarget: number;
  remainingFuel: number;
  reservedLandingFuel: number;
  remainingDeltaV: number;
  abortReason: FlightRouteAbort | null;
}
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const angle = (n: number) => Math.atan2(Math.sin(n), Math.cos(n));
const finite = (v: FlightVector) =>
  Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
const coast: RocketFlightInput = { sas: true, throttle: 0 };
function aim(
  s: RocketFlightState,
  acceleration: FlightVector,
  e: FlightEnvironment,
  tolerance: number
): RocketFlightInput {
  const magnitude = length(acceleration);
  if (magnitude < 0.02) return { ...coast };
  const direction = unit(acceleration);
  let pitch = Math.acos(clamp(direction.y, -1, 1));
  let yaw =
    Math.hypot(direction.x, direction.z) > 1e-5 ? Math.atan2(direction.x, direction.z) : s.yaw;
  if (Math.abs(angle(yaw - s.yaw)) > Math.PI / 2) {
    yaw = angle(yaw + Math.PI);
    pitch = -pitch;
  }
  const rates = s.angularVelocity ?? { x: 0, y: 0, z: 0 };
  return {
    pitch: clamp(angle(pitch - s.pitch) * 2.6 - rates.x * 2.4, -1, 1),
    yaw: clamp(angle(yaw - s.yaw) * 2.6 - rates.y * 2.4, -1, 1),
    roll: clamp(-s.roll * 2.6 - rates.z * 2.4, -1, 1),
    throttle:
      dot(rocketThrustDirection(s), direction) >= Math.cos(tolerance)
        ? clamp((magnitude * vehicleMass(s.fuel, e.vehicle)) / e.vehicle.thrustN, 0, 1)
        : 0,
    sas: true,
  };
}
/** Receding great-circle velocity guidance, never a position animation or impulse.
 * The scene owns intervening terrain clearance and final supported touchdown. */
function routeCommand(
  s: RocketFlightState,
  e: FlightEnvironment,
  p: FlightRoutePlan,
  elapsed: number,
  terminal = false
): FlightRouteGuidance {
  const o = p.options,
    r = localPositionToPlanet(s.position, e),
    radius = length(r),
    up = unit(r);
  const targetUp = unit(p.landingTarget),
    targetRadius = length(p.landingTarget);
  const signed = Math.atan2(
    dot(p.planeNormal, cross(up, targetUp)),
    clamp(dot(up, targetUp), -1, 1)
  );
  const prograde = unit(cross(p.planeNormal, up));
  // Terminal capture follows the real 3D site, including cross-track separation.
  // Orbital coast keeps its existing direction rather than reversing at a waypoint.
  const direct = unit(add(targetUp, scale(up, -dot(up, targetUp))));
  const arc =
    !p.orbital || terminal
      ? Math.atan2(length(cross(up, targetUp)), dot(up, targetUp))
      : signed < 0
        ? signed + Math.PI * 2
        : signed;
  const distance = Math.abs(arc) * targetRadius;
  const along = !p.orbital || terminal ? (length(direct) > 0.5 ? direct : prograde) : prograde;
  const radialSpeed = dot(s.velocity, up),
    tangential = add(s.velocity, scale(up, -radialSpeed));
  const h = radius - targetRadius,
    gravity = gravitationalParameter(e.planet) / (radius * radius);
  const maxA = e.vehicle.thrustN / vehicleMass(s.fuel, e.vehicle);
  const braking = Math.max(0.2, maxA * o.brakingFraction - gravity);
  let forceCruise = false;
  if (p.entry && !terminal) {
    const circular = Math.sqrt(gravitationalParameter(e.planet) / radius);
    const orbitActive =
      (p.orbitSeconds !== null && elapsed >= p.orbitSeconds) ||
      (p.deorbitSeconds !== null && elapsed >= p.deorbitSeconds);
    const ready =
      h >= p.cruiseHeight - o.orbitHeightTolerance &&
      Math.abs(radialSpeed) <= o.orbitRadialTolerance &&
      Math.abs(length(tangential) - circular) <= o.orbitSpeedTolerance;
    if (!orbitActive && !ready) forceCruise = true;
    else {
      const toApo = Math.atan2(
        dot(p.planeNormal, cross(up, p.entry.apoDirection)),
        dot(up, p.entry.apoDirection)
      );
      const entryActive = p.deorbitSeconds !== null && elapsed >= p.deorbitSeconds;
      const trigger = p.deorbitSeconds === null && Math.abs(toApo) <= o.entryWindow;
      const base: FlightRouteGuidance = {
        stage: 'orbital-coast',
        command: { ...coast },
        phase: 'coast',
        targetVelocity: { ...s.velocity },
        groundDistance: distance,
        heightAboveTarget: h,
        remainingFuel: 0,
        reservedLandingFuel: e.vehicle.reserveFraction,
        remainingDeltaV: 0,
        abortReason: null,
      };
      if (!entryActive && !trigger) {
        base.command = {
          ...aim(s, scale(unit(tangential), -1), e, o.alignmentTolerance),
          throttle: 0,
        };
        return base;
      }
      const captureActive = p.captureSeconds !== null && elapsed >= p.captureSeconds;
      if (captureActive || h <= p.entry.captureHeight) {
        const g = routeCommand(s, e, p, elapsed, true);
        g.stage = 'terminal-capture';
        if (g.phase !== 'approach') g.phase = 'brake';
        return g;
      }
      // The deorbit ellipse is an energy/range target, never an impulse.
      // Deliver the retrograde correction with actual attitude slew/mass flow,
      // then coast under gravity and air; entry does not fight aerodynamic drag.
      const entryAlong = unit(cross(p.planeNormal, up));
      const desiredSpeed = p.entry.angularMomentum / radius;
      const error = Math.max(0, dot(s.velocity, entryAlong) - desiredSpeed);
      const retro = scale(entryAlong, -Math.max(0.1, error * o.velocityGain));
      base.stage = 'orbital-entry';
      base.phase = 'deorbit';
      base.targetVelocity = add(scale(up, radialSpeed), scale(entryAlong, desiredSpeed));
      base.command = aim(s, retro, e, o.alignmentTolerance);
      if (error <= o.entrySpeedTolerance) base.command.throttle = 0;
      return base;
    }
  }
  const desiredHeight = forceCruise
    ? p.cruiseHeight
    : Math.max(o.approachHeight, Math.min(p.cruiseHeight, distance * o.heightPerDistance));
  const heightError = desiredHeight - h;
  const radialTarget = clamp(
    heightError * o.heightGain,
    -Math.min(
      o.maximumDescentSpeed,
      Math.sqrt(2 * braking * Math.abs(heightError)) * o.speedMargin
    ),
    Math.min(o.maximumClimbSpeed, Math.sqrt(2 * braking * Math.abs(heightError)) * o.speedMargin)
  );
  const speedCap = p.orbital
    ? Math.sqrt(gravitationalParameter(e.planet) / radius)
    : o.maximumHopSpeed;
  const liftOff = clamp(
    (radius - Math.min(targetRadius, p.departureRadius)) / Math.max(0.1, o.liftOffHeight),
    0,
    1
  );
  const speed =
    (forceCruise
      ? speedCap
      : Math.min(
          speedCap,
          distance * o.distanceGain,
          Math.sqrt(2 * braking * Math.max(0, distance - o.approachDistance / 2)) * o.speedMargin
        )) * liftOff;
  const desired = add(scale(up, radialTarget), scale(along, speed));
  let acceleration = add(
    scale(add(desired, scale(s.velocity, -1)), o.velocityGain),
    scale(up, gravity - dot(tangential, tangential) / radius)
  );
  // Let atmospheric drag remove orbital energy during entry. Do not spend
  // protected propellant maintaining circular speed while deliberately descending.
  const forward = dot(acceleration, along);
  if (
    heightError < -o.approachHeightTolerance &&
    forward > 0 &&
    dot(tangential, along) > o.approachSpeed
  ) {
    acceleration = add(
      acceleration,
      scale(along, -forward * (1 - clamp(o.descentProgradeFraction, 0, 1)))
    );
  }
  const approach =
    distance <= o.approachDistance &&
    h >= Math.max(0, o.approachHeight - o.approachHeightTolerance) &&
    h <= o.approachHeight + o.approachHeightTolerance &&
    length(s.velocity) <= o.approachSpeed;
  const command = approach ? { ...coast } : aim(s, acceleration, e, o.alignmentTolerance);
  const phase: FlightRoutePhase = approach
    ? 'approach'
    : heightError > o.approachHeightTolerance
      ? 'ascent'
      : heightError < -o.approachHeightTolerance
        ? 'deorbit'
        : length(tangential) > speed + o.approachSpeed
          ? 'brake'
          : (command.throttle ?? 0) > 0.02
            ? 'cruise'
            : 'coast';
  return {
    stage: forceCruise ? 'ascent' : 'hop',
    command,
    phase,
    targetVelocity: desired,
    groundDistance: distance,
    heightAboveTarget: h,
    remainingFuel: 0,
    reservedLandingFuel: e.vehicle.reserveFraction,
    remainingDeltaV: 0,
    abortReason: null,
  };
}
/** A passive frame change preserves the accepted burns, entry schedule and fuel.
 * Only local prediction positions need the translation between tangent origins.
 * Landing target vectors already originate at the planet centre. */
export function reframeFlightRoute(
  plan: FlightRoutePlan,
  frame: {
    rotate(v: FlightVector): FlightVector;
    transformPosition(v: FlightVector): FlightVector;
  }
): FlightRoutePlan {
  return {
    ...plan,
    landingTarget: frame.rotate(plan.landingTarget),
    planeNormal: frame.rotate(plan.planeNormal),
    entry: plan.entry && { ...plan.entry, apoDirection: frame.rotate(plan.entry.apoDirection) },
    prediction: plan.prediction.map((sample) => ({
      ...sample,
      position: frame.transformPosition(sample.position),
      velocity: frame.rotate(sample.velocity),
    })),
  };
}

/** Bounded actual-force planning. Does not mutate state, fuel, clocks or geography.
 * Replan from the current state after manual takeover or a new target.
 * Feasibility remains conditional on scene terrain/contact validation. */
function createFlightRouteCandidate(
  s: RocketFlightState,
  e: FlightEnvironment,
  request: FlightRouteRequest
): FlightRoutePlan {
  const options = { ...FLIGHT_ROUTE };
  for (const key of Object.keys(options) as (keyof FlightRouteOptions)[]) {
    const value = request.options?.[key];
    if (value !== undefined && Number.isFinite(value) && value >= 0) options[key] = value;
  }
  const r = localPositionToPlanet(s.position, e),
    up = unit(r),
    target = request.landingTarget;
  const tangent = add(s.velocity, scale(up, -dot(s.velocity, up)));
  const inOrbit =
    length(r) - e.planet.radius > e.planet.atmosphere.top &&
    length(tangent) > options.orbitalPlaneSpeed;
  let normal = unit(cross(up, target));
  if (length(normal) < 0.5)
    normal = unit(cross(up, Math.abs(up.x) < 0.8 ? { x: 1, y: 0, z: 0 } : { x: 0, y: 0, z: 1 }));
  if (inOrbit) normal = unit(cross(up, tangent));
  const distance = Math.acos(clamp(dot(up, unit(target)), -1, 1)) * length(target);
  const p: FlightRoutePlan = {
    // An Autoland diversion can supply a Babylon Vector3 with prototype getters.
    requestedWaypoint: { x: request.requestedWaypoint.x, z: request.requestedWaypoint.z },
    landingTarget: { ...target },
    planeNormal: normal,
    departureRadius: length(r),
    orbital: inOrbit || distance >= options.orbitalDistance,
    cruiseHeight:
      distance >= options.orbitalDistance || inOrbit
        ? Math.max(
            e.planet.atmosphere.top * e.vehicle.orbitAltitudeFactor -
              (length(target) - e.planet.radius),
            options.minimumCruiseHeight
          )
        : Math.max(
            options.minimumCruiseHeight,
            Math.min(options.maximumHopHeight, distance * options.heightPerDistance)
          ),
    options,
    feasible: false,
    abortReason: null,
    prediction: [],
    burns: [],
    travelSeconds: 0,
    firstBurnSeconds: null,
    deorbitSeconds: null,
    fuelRequired: 0,
    landingReserve: e.vehicle.reserveFraction,
    fuelAfter: s.fuel,
    entry: null,
    orbitSeconds: inOrbit ? 0 : null,
    captureSeconds: null,
    model: 'finite-thrust-great-circle',
  };
  if (
    !finite(target) ||
    !finite(r) ||
    !finite(s.velocity) ||
    length(target) < e.planet.radius * 0.5 ||
    !Number.isFinite(s.fuel) ||
    s.fuel < 0 ||
    s.fuel > 1 ||
    ![s.pitch, s.yaw, s.roll].every(Number.isFinite) ||
    (s.angularVelocity !== undefined && !finite(s.angularVelocity))
  ) {
    p.abortReason = 'invalid-target';
    return p;
  }
  if (p.orbital) {
    const captureRadius = length(target) + options.entryCaptureHeight;
    const apoRadius = inOrbit ? length(r) : length(target) + p.cruiseHeight;
    const captureAngle = options.entryCaptureDistance / length(target);
    const totalAngle = clamp(options.entryAngle + captureAngle, 0.2, Math.PI - 0.05);
    const projectedTarget = unit(add(unit(target), scale(normal, -dot(normal, unit(target)))));
    const apoDirection = add(
      scale(projectedTarget, Math.cos(totalAngle)),
      scale(cross(normal, projectedTarget), -Math.sin(totalAngle))
    );
    const eccentricity = clamp(
      (apoRadius - captureRadius) /
        Math.max(1, apoRadius - captureRadius * Math.cos(options.entryAngle)),
      0,
      0.95
    );
    p.entry = {
      apoDirection,
      apoRadius,
      angularMomentum: Math.sqrt(gravitationalParameter(e.planet) * apoRadius * (1 - eccentricity)),
      captureHeight: options.entryCaptureHeight,
    };
  }
  p.landingReserve = landingReserve(s, e).fuelFraction;
  if (inOrbit && Math.abs(dot(unit(target), normal)) > Math.sin(options.planeTolerance)) {
    p.abortReason = 'plane-change';
    return p;
  }
  let state: RocketFlightState = {
    ...s,
    position: { ...s.position },
    velocity: { ...s.velocity },
    angularVelocity: s.angularVelocity ? { ...s.angularVelocity } : undefined,
  };
  let nextSample = 0;
  let activeBurn: FlightRouteBurn | undefined;
  const seconds = clamp(
    options.predictionSeconds,
    0,
    Math.min(3600, options.maximumPredictionSeconds)
  );
  const dt = Math.max(
    clamp(options.predictionStep, 1 / 60, 0.5),
    seconds / clamp(options.maximumPredictionSteps, Math.max(1, seconds / 0.5), 20000)
  );
  const env = { ...e, burnLimit: undefined, integrationStep: dt };
  for (let time = 0; time <= seconds + 1e-8; time += dt) {
    const g = routeCommand(state, env, p, time),
      reserve = landingReserve(state, env).fuelFraction;
    p.landingReserve = reserve;
    p.travelSeconds = time;
    p.fuelAfter = state.fuel;
    p.fuelRequired = Math.max(0, s.fuel - state.fuel);
    if (time >= nextSample || g.phase === 'approach') {
      p.prediction.push({
        time,
        position: { ...state.position },
        velocity: { ...state.velocity },
        fuel: state.fuel,
        phase: g.phase,
      });
      nextSample =
        time + Math.max(dt, options.sampleSeconds, seconds / Math.max(2, options.maximumSamples));
    }
    if ((g.command.throttle ?? 0) > 0.02 && p.firstBurnSeconds === null) p.firstBurnSeconds = time;
    if ((g.stage === 'orbital-coast' || g.stage === 'orbital-entry') && p.orbitSeconds === null)
      p.orbitSeconds = time;
    if (g.stage === 'orbital-entry' && p.deorbitSeconds === null) p.deorbitSeconds = time;
    if (g.stage === 'terminal-capture' && p.captureSeconds === null) p.captureSeconds = time;
    if (g.phase === 'approach') {
      p.landingReserve = reserve;
      p.feasible = state.fuel >= reserve + options.fuelUncertainty;
      p.abortReason = p.feasible ? null : 'insufficient-fuel';
      return p;
    }
    if (state.fuel <= e.vehicle.reserveFraction + options.fuelUncertainty) {
      p.abortReason = 'insufficient-fuel';
      return p;
    }
    if (
      time > 0 &&
      length(localPositionToPlanet(state.position, env)) <
        Math.min(p.departureRadius, length(target)) - options.maximumTerrainIntrusion
    ) {
      p.abortReason = 'surface-intersection';
      return p;
    }
    if (time >= seconds) break;
    const h = Math.min(dt, seconds - time),
      beforeFuel = state.fuel;
    state = stepRocketFlight(state, g.command, h, env);
    if (beforeFuel > state.fuel) {
      if (!activeBurn || activeBurn.phase !== g.phase || activeBurn.endSeconds < time - 1) {
        activeBurn = { phase: g.phase, startSeconds: time, endSeconds: time, fuelRequired: 0 };
        p.burns.push(activeBurn);
      }
      activeBurn.endSeconds = time + h;
      activeBurn.fuelRequired += beforeFuel - state.fuel;
    }
  }
  p.abortReason = 'prediction-timeout';
  return p;
}
/** Bounded shooting over hop guidance or orbital entry geometry. Every candidate is accepted only
 * after a complete actual-force rollout into protected final approach. */
export function createFlightRoute(
  s: RocketFlightState,
  e: FlightEnvironment,
  request: FlightRouteRequest
): FlightRoutePlan {
  let best = createFlightRouteCandidate(s, e, request);
  const base = best.options;
  if (!best.orbital) {
    // Parked previews start at rest. On a moving handover, suppressing forward
    // thrust during descent can strand the ship short of the pad. Try one
    // shallower powered approach with the same fuel and terrain constraints.
    if (best.abortReason !== 'surface-intersection' || length(s.velocity) === 0) return best;
    const candidate = createFlightRouteCandidate(s, e, {
      ...request,
      options: {
        ...base,
        maximumDescentSpeed: Math.min(base.maximumDescentSpeed, 8),
        descentProgradeFraction: 1,
      },
    });
    return candidate.feasible ? candidate : best;
  }
  if (best.abortReason === 'invalid-target' || best.abortReason === 'plane-change') return best;
  const variants = [0, -1, 1];
  let count = 1;
  for (const a of variants)
    for (const h of variants) {
      if ((!a && !h) || count >= clamp(base.entryCandidates, 1, 9)) continue;
      count++;
      const candidate = createFlightRouteCandidate(s, e, {
        ...request,
        options: {
          ...base,
          entryAngle: clamp(base.entryAngle + a * base.entryAngleSpread, 0.2, Math.PI - 0.2),
          entryCaptureHeight: Math.max(
            base.approachHeight * 3,
            base.entryCaptureHeight + h * base.entryHeightSpread
          ),
        },
      });
      if (candidate.feasible && (!best.feasible || candidate.fuelRequired < best.fuelRequired))
        best = candidate;
    }
  return best;
}

/** During final site validation a fresh rollout can already be at the handoff.
 * Finish that approach once, without starting a new transit clock. Initial
 * commands still require plan.feasible, including the uncertainty margin. */
export function routeStartsInApproach(plan: FlightRoutePlan): boolean {
  const first = plan.prediction[0];
  return (
    plan.travelSeconds === 0 &&
    first?.time === 0 &&
    first.phase === 'approach' &&
    (plan.feasible || plan.abortReason === 'insufficient-fuel') &&
    first.fuel + 1e-9 >= plan.landingReserve
  );
}

/** Only a live transit fuel rejection may divert into assessed local braking.
 * The scene supplies the surface radius directly beneath the ship, in metres. */
export function canBrakeForRouteReserve(
  s: RocketFlightState,
  e: FlightEnvironment,
  guidance: FlightRouteGuidance,
  surfaceRadius: number
): boolean {
  return (
    guidance.phase === 'aborted' &&
    guidance.abortReason === 'insufficient-fuel' &&
    Number.isFinite(surfaceRadius) &&
    surfaceRadius > 0 &&
    landingAssessment(s, e, surfaceRadius).feasible
  );
}

/** Rejection cuts commanded thrust, never parks or rolls back the live state.
 * The scene can immediately select emergency braking or another safe site. */
export function flightRouteGuidance(
  s: RocketFlightState,
  e: FlightEnvironment,
  p: FlightRoutePlan,
  elapsedSeconds?: number
): FlightRouteGuidance {
  if (
    !finite(p.landingTarget) ||
    !finite(localPositionToPlanet(s.position, e)) ||
    !finite(s.velocity) ||
    !Number.isFinite(s.fuel) ||
    ![s.pitch, s.yaw, s.roll].every(Number.isFinite) ||
    (s.angularVelocity !== undefined && !finite(s.angularVelocity))
  ) {
    return {
      stage: 'hop',
      command: { ...coast },
      phase: 'aborted',
      targetVelocity: { x: 0, y: 0, z: 0 },
      groundDistance: 0,
      heightAboveTarget: 0,
      remainingFuel: 0,
      reservedLandingFuel: e.vehicle.reserveFraction,
      remainingDeltaV: 0,
      abortReason: 'invalid-target',
    };
  }
  let expectedFuel = p.prediction[0]?.fuel ?? s.fuel,
    expectedTime = 0,
    closest = Infinity;
  for (let i = 1; i < p.prediction.length; i++) {
    const a = p.prediction[i - 1],
      b = p.prediction[i];
    const segment = add(b.position, scale(a.position, -1));
    const from = add(s.position, scale(a.position, -1));
    const t = clamp(dot(from, segment) / Math.max(1e-12, dot(segment, segment)), 0, 1);
    const d = length(add(from, scale(segment, -t)));
    if (d < closest) {
      closest = d;
      expectedFuel = a.fuel + (b.fuel - a.fuel) * t;
      expectedTime = a.time + (b.time - a.time) * t;
    }
  }
  const g = routeCommand(s, e, p, elapsedSeconds ?? expectedTime);
  // The measured approach envelope ends transit. No forecast leg or transit
  // uncertainty remains to fund, but the ship still needs its landing reserve.
  const arrived = g.phase === 'approach';
  g.remainingFuel = arrived ? 0 : Math.max(0, expectedFuel - p.fuelAfter);
  g.reservedLandingFuel = arrived ? landingReserve(s, e).fuelFraction : p.landingReserve;
  g.remainingDeltaV = remainingDeltaV(s.fuel, e, Math.max(0, s.fuel - g.remainingFuel));
  const requiredFuel =
    g.remainingFuel + g.reservedLandingFuel + (arrived ? 0 : p.options.fuelUncertainty);
  g.abortReason = !p.feasible
    ? p.abortReason
    : s.fuel + 1e-9 < requiredFuel
      ? 'insufficient-fuel'
      : null;
  if (g.abortReason) {
    g.phase = 'aborted';
    g.command = { ...coast };
  }
  return g;
}
