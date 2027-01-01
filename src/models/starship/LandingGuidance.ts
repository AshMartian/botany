import {
  rocketThrustDirection,
  type RocketFlightState,
  type RocketFlightInput,
  type FlightVector,
} from './FlightDynamics';
import { flightTelemetry, landingReserve } from './FlightPlanning';
import {
  add,
  scale,
  dot,
  length,
  unit,
  localPositionToPlanet,
  type FlightEnvironment,
} from './PlanetFlight';
import { vehicleMass } from './PlanetFlightConfig';

/** Landing consumes its protected propellant; these are controller margins,
 * not an extra fuel floor or a claim that edited terrain is clear. */
export const PIONEER_LANDING = {
  angularTurnRate: 0.65,
  turnSettlingSeconds: 0.75,
  brakeAccelerationMargin: 0.65,
  brakeTangentialTolerance: 0.6,
  brakeRadialTolerance: 0.6,
  brakeGain: 1.2,
  descentSpeedFactor: 0.5,
  descentBrakingFraction: 0.8,
  terminalSpeed: 0.35,
  terminalHeightGain: 0.6,
  velocityGain: 2.2,
  responseSeconds: 0.35,
  horizontalPositionGain: 0.25,
  alignmentDistance: 1.2,
  alignmentHeightPerMetre: 2,
  maximumAlignmentHeight: 35,
  alignmentHeightGain: 0.6,
  maximumAlignmentClimb: 3,
  controlledContactSpeed: 3,
  controlledContactTilt: 0.35,
};
const clamp = (n: number, c: number) => Math.max(-c, Math.min(c, n));
const angle = (n: number) => Math.atan2(Math.sin(n), Math.cos(n));
function aim(
  s: RocketFlightState,
  acceleration: FlightVector,
  e: FlightEnvironment
): RocketFlightInput {
  const magnitude = length(acceleration),
    direction = unit(acceleration),
    nose = rocketThrustDirection(s);
  let pitch = Math.acos(clamp(direction.y, 1)),
    yaw =
      Math.hypot(direction.x, direction.z) > 0.001 ? Math.atan2(direction.x, direction.z) : s.yaw;
  if (Math.abs(angle(yaw - s.yaw)) > Math.PI / 2) {
    yaw = angle(yaw + Math.PI);
    pitch = -pitch;
  }
  const rates = s.angularVelocity ?? { x: 0, y: 0, z: 0 };
  const aligned = dot(nose, direction) > Math.cos(0.2);
  return {
    pitch: clamp(angle(pitch - s.pitch) * 2.6 - rates.x * 2.4, 1),
    yaw: clamp(angle(yaw - s.yaw) * 2.6 - rates.y * 2.4, 1),
    roll: clamp(-s.roll * 2.6 - rates.z * 2.4, 1),
    sas: true,
    throttle: aligned
      ? Math.min(1, magnitude / (e.vehicle.thrustN / vehicleMass(s.fuel, e.vehicle)))
      : 0,
  };
}
export function landingAssessment(
  s: RocketFlightState,
  e: FlightEnvironment,
  groundRadius = e.planet.radius
) {
  const t = flightTelemetry(s, e),
    reserve = landingReserve(s, e),
    up = unit(localPositionToPlanet(s.position, e));
  const tangent = add(s.velocity, scale(up, -t.radialSpeed)),
    down = Math.max(0, -t.radialSpeed);
  const demand = add(scale(tangent, -1), scale(up, t.gravity + down));
  const turn = Math.acos(clamp(dot(rocketThrustDirection(s), unit(demand)), 1));
  const turnSeconds =
    turn > 0.05 ? turn / PIONEER_LANDING.angularTurnRate + PIONEER_LANDING.turnSettlingSeconds : 0;
  const maxA = e.vehicle.thrustN / vehicleMass(s.fuel, e.vehicle),
    braking = Math.max(0.1, maxA * PIONEER_LANDING.brakeAccelerationMargin - t.gravity);
  const lateralSeconds = t.tangentialSpeed / (maxA * PIONEER_LANDING.brakeAccelerationMargin);
  const clearance = t.speed > 10 ? 20 : 0.1;
  const requiredHeight =
    down * (turnSeconds + lateralSeconds) +
    0.5 * t.gravity * turnSeconds * turnSeconds +
    (down * down) / (2 * braking) +
    clearance;
  const enoughFuel = s.fuel + 1e-10 >= reserve.fuelFraction;
  return {
    requiredFuel: reserve.fuelFraction,
    requiredHeight,
    turnSeconds,
    feasible: enoughFuel && t.altitude - (groundRadius - e.planet.radius) > requiredHeight,
    reason: !enoughFuel
      ? 'Insufficient protected landing propellant. Brake earlier or refuel before the next flight.'
      : t.altitude - (groundRadius - e.planet.radius) <= requiredHeight
        ? 'Too low to align and stop safely. Autoland unavailable; use manual emergency thrust.'
        : null,
  };
}
export function landingBraked(s: RocketFlightState, e: FlightEnvironment) {
  const t = flightTelemetry(s, e);
  return (
    t.tangentialSpeed < PIONEER_LANDING.brakeTangentialTolerance &&
    Math.abs(t.radialSpeed) < PIONEER_LANDING.brakeRadialTolerance
  );
}
/** Brake where the ship actually is. No landing-point attraction during the
 * kilometre-scale orbital braking leg; radial authority arrests the fall. */
export function landingBrakeCommand(s: RocketFlightState, e: FlightEnvironment): RocketFlightInput {
  const t = flightTelemetry(s, e),
    up = unit(localPositionToPlanet(s.position, e));
  const tangent = add(s.velocity, scale(up, -t.radialSpeed));
  return aim(
    s,
    add(
      scale(tangent, -PIONEER_LANDING.brakeGain),
      scale(up, t.gravity - t.radialSpeed * PIONEER_LANDING.brakeGain)
    ),
    e
  );
}
/** A bounded-speed ballistic descent followed by a finite-thrust braking arc.
 * Fine-terrain handover makes +Y the landing site's radial up first. */
export function landingDescentCommand(
  s: RocketFlightState,
  e: FlightEnvironment,
  target: FlightVector,
  targetYaw = 0
): RocketFlightInput {
  const t = flightTelemetry(s, e),
    maxA = e.vehicle.thrustN / vehicleMass(s.fuel, e.vehicle),
    h = Math.max(0, s.position.y - target.y);
  const gap = Math.hypot(target.x - s.position.x, target.z - s.position.z);
  const alignmentHeight =
    gap > PIONEER_LANDING.alignmentDistance
      ? Math.min(
          PIONEER_LANDING.maximumAlignmentHeight,
          gap * PIONEER_LANDING.alignmentHeightPerMetre
        )
      : 0;
  const stoppingHeight = Math.max(
    0,
    h - Math.max(0, -s.velocity.y) * PIONEER_LANDING.responseSeconds
  );
  const braking = Math.max(0.5, maxA * PIONEER_LANDING.descentBrakingFraction - t.gravity);
  const desiredDown = Math.max(
    PIONEER_LANDING.terminalSpeed,
    Math.min(
      Math.sqrt(2 * braking * stoppingHeight) * PIONEER_LANDING.descentSpeedFactor,
      h * PIONEER_LANDING.terminalHeightGain
    )
  );
  const horizontalCap = Math.min(8, maxA * 0.25);
  const ax = clamp(
      (target.x - s.position.x) * PIONEER_LANDING.horizontalPositionGain - s.velocity.x * 1.4,
      horizontalCap
    ),
    az = clamp(
      (target.z - s.position.z) * PIONEER_LANDING.horizontalPositionGain - s.velocity.z * 1.4,
      horizontalCap
    );
  const verticalTarget =
    alignmentHeight > 0
      ? Math.max(
          -desiredDown,
          Math.min(
            PIONEER_LANDING.maximumAlignmentClimb,
            (target.y + alignmentHeight - s.position.y) * PIONEER_LANDING.alignmentHeightGain
          )
        )
      : -desiredDown;
  const ay = Math.max(
    0,
    t.gravity + (verticalTarget - s.velocity.y) * PIONEER_LANDING.velocityGain
  );
  if (ay < 0.05) return { ...aim(s, { x: 0, y: 1, z: 0 }, e), throttle: 0 };
  const command = aim(s, { x: ax, y: ay, z: az }, e);
  if (
    h > PIONEER_LANDING.maximumAlignmentHeight ||
    Math.abs(s.pitch) > PIONEER_LANDING.controlledContactTilt
  )
    return command;

  // During the upright flare, a yaw slew can misalign the requested lateral
  // acceleration. Keep braking with the actual vertical thrust component.
  const up = Math.cos(s.pitch);
  command.throttle = Math.min(1, ay / (maxA * up));

  // A signed tilt can only deliver the part of the correction in the current
  // yaw plane. Project it until the finite-rate steering catches up.
  const rates = s.angularVelocity ?? { x: 0, y: 0, z: 0 };
  const along = ax * Math.sin(s.yaw) + az * Math.cos(s.yaw);
  const pitch = clamp(Math.atan2(along, ay), PIONEER_LANDING.controlledContactTilt);
  command.pitch = clamp((pitch - s.pitch) * 2.6 - rates.x * 2.4, 1);

  // Leave yaw free for lateral steering. For this Y-X-Y body rotation the
  // dorsal heading is yaw + atan2(sin(roll), cos(roll) * cos(pitch)).
  // Track the selected feet/stair heading with bounded counter-roll.
  const heading = targetYaw - s.yaw;
  const roll = Math.atan2(Math.sin(heading) * up, Math.cos(heading));
  command.roll = clamp(
    angle(roll - s.roll) * 2.6 - (rates.y + rates.z) * 2.4 - (command.yaw ?? 0),
    1
  );
  return command;
}
