import {
  planDockRoute,
  localGround,
  groundDistance,
  segmentClear,
  ROVER_DRIVE,
  type DockEnvelope,
  type GroundEnvironment,
} from './GroundNavigation';
import { roadAhead, roadLoaded, roadSurface, type DrivePoint } from './RoadDriving';
import type { WorldPoint } from './Spatial';

export interface CargoLoad {
  foodAges?: Record<string, number>;
  /** Origin of the physical underground load, retained until it reaches storage. */
  borerId?: string;
  itemId: string;
  quantity: number;
  /** Retained only to read old timer-based saves. */ remaining: number;
}
export interface BoreRun {
  sourceId: string;
  /** Arc length from the entry along the saved drill floor, in metres. */
  distance: number;
  pitch: number;
  returning: boolean;
  idle: number;
}
export interface GroundMotion {
  bore?: BoreRun;
  /** Total distance driven in reverse. Wheel phase subtracts it twice from the odometer. */
  reverseTravel?: number;
  surfaceFrameVersion?: 2;
  position: WorldPoint;
  heading: number;
  odometer: number;
  path: DrivePoint[];
  waypoint: number;
  speed?: number;
  angularVelocity?: number;
  turnOdometer?: number;
  driveState?: 'parked' | 'accelerating' | 'driving' | 'braking' | 'turning' | 'blocked';
  stepTrace?: GroundMotionTrace;
}
export interface GroundMotionPose {
  borePitch?: number;
  reverseTravel?: number;
  time: number;
  position: WorldPoint;
  heading: number;
  speed: number;
  angularVelocity: number;
  odometer: number;
  turnOdometer: number;
}
export interface GroundMotionTrace {
  duration: number;
  points: GroundMotionPose[];
}
export interface HaulMotion extends GroundMotion {
  version: 1;
  phase: 'to-source' | 'loading' | 'to-destination' | 'unloading';
  dockSeconds: number;
}
export interface HaulVehicle {
  cargo?: CargoLoad;
  motion?: HaulMotion;
  status?: string;
}
/** A mutable material port. Routing does not know about inventory stores or rendering. */
export interface CargoPort {
  id: string;
  position: WorldPoint;
  dock: DockEnvelope;
  stock: Record<string, number>;
  capacity: number;
}
export interface HaulContext {
  home: WorldPoint;
  heading?: number;
  source?: CargoPort;
  destination?: CargoPort;
  itemId?: string;
  pickupLimit?: number;
  environment: GroundEnvironment;
}
const distance = (a: WorldPoint, b: WorldPoint) => Math.hypot(a.x - b.x, a.z - b.z);
const size = (port: CargoPort) => Object.values(port.stock).reduce((n, q) => n + q, 0);
function approach(motion: HaulMotion, phase: HaulMotion['phase']) {
  motion.phase = phase;
  motion.path = [];
  motion.waypoint = 0;
  motion.dockSeconds = ROVER_DRIVE.dockSeconds;
}

export const headingDelta = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));
export const approachValue = (value: number, target: number, amount: number) =>
  value + Math.max(-amount, Math.min(amount, target - value));
export function parkGroundMotion(motion: GroundMotion): void {
  motion.speed = 0;
  motion.angularVelocity = 0;
  motion.driveState = 'parked';
  delete motion.stepTrace;
}
/** Mechanical stopping still sweeps the ground and records its real wheel work. */
export function brakeGroundMotion(
  motion: GroundMotion,
  seconds: number,
  environment: GroundEnvironment
): void {
  if (!(motion.speed ?? 0) && !(motion.angularVelocity ?? 0)) {
    parkGroundMotion(motion);
    return;
  }
  if (motion.path[motion.waypoint]?.lane && motion.path[motion.waypoint - 1]?.lane) {
    advanceGroundMotion(motion, seconds, { ...environment, profile: { ...ROVER_DRIVE, speed: 0 } });
    return;
  }
  const path = motion.path,
    waypoint = motion.waypoint;
  const local = environment.frame?.project(motion.position) ?? motion.position;
  const ahead = {
    x: local.x - Math.sin(motion.heading) * 100,
    y: motion.position.y,
    z: local.z - Math.cos(motion.heading) * 100,
  };
  motion.path = [environment.frame ? { ...environment.frame.unproject(ahead), y: ahead.y } : ahead];
  motion.waypoint = 0;
  advanceGroundMotion(motion, seconds, { ...environment, profile: { ...ROVER_DRIVE, speed: 0 } });
  motion.path = path;
  motion.waypoint = waypoint;
}
export function pose(motion: GroundMotion, time: number): GroundMotionPose {
  return {
    time,
    ...(motion.bore && { borePitch: motion.bore.pitch }),
    ...(motion.reverseTravel && { reverseTravel: motion.reverseTravel }),
    position: { ...motion.position },
    heading: motion.heading,
    speed: motion.speed ?? 0,
    angularVelocity: motion.angularVelocity ?? 0,
    odometer: motion.odometer,
    turnOdometer: motion.turnOdometer ?? 0,
  };
}
export function stoppableSpeed(
  distance: number,
  initial: number,
  braking: number,
  dt: number
): number {
  const term = braking * dt;
  return Math.max(
    0,
    (-term + Math.sqrt(Math.max(0, term * term - 4 * (term * initial - 2 * braking * distance)))) /
      2
  );
}

/** Validate optional dynamics without rejecting legacy jobs that predate them. */
export function validGroundMotionDynamics(motion: GroundMotion): boolean {
  const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value);
  if (
    (Array.isArray(motion.path) &&
      motion.path.some((p) => p?.lane !== undefined && p.lane !== true)) ||
    (motion.reverseTravel !== undefined &&
      (!finite(motion.reverseTravel) ||
        motion.reverseTravel < 0 ||
        motion.reverseTravel > motion.odometer + 1e-6)) ||
    (motion.surfaceFrameVersion !== undefined && motion.surfaceFrameVersion !== 2) ||
    (motion.speed !== undefined &&
      (!finite(motion.speed) || motion.speed < 0 || motion.speed > ROVER_DRIVE.speed + 1e-6)) ||
    (motion.angularVelocity !== undefined &&
      (!finite(motion.angularVelocity) ||
        Math.abs(motion.angularVelocity) > ROVER_DRIVE.maxAngularSpeed + 1e-6)) ||
    (motion.turnOdometer !== undefined &&
      (!finite(motion.turnOdometer) || motion.turnOdometer < 0)) ||
    (motion.driveState !== undefined &&
      !['parked', 'accelerating', 'driving', 'braking', 'turning', 'blocked'].includes(
        motion.driveState
      ))
  )
    return false;
  const trace = motion.stepTrace;
  if (trace === undefined) return true;
  if (
    !trace ||
    !finite(trace.duration) ||
    trace.duration <= 0 ||
    trace.duration > 1 ||
    !Array.isArray(trace.points) ||
    trace.points.length < 2 ||
    trace.points.length > 21
  )
    return false;
  let prior: GroundMotionPose | undefined;
  for (const point of trace.points) {
    if (
      !point ||
      !point.position ||
      ![
        point.time,
        point.position.x,
        point.position.y,
        point.position.z,
        point.heading,
        point.speed,
        point.angularVelocity,
        point.odometer,
        point.turnOdometer,
      ].every(finite) ||
      (point.borePitch !== undefined &&
        (!finite(point.borePitch) || Math.abs(point.borePitch) > Math.PI / 2)) ||
      (point.reverseTravel !== undefined &&
        (!finite(point.reverseTravel) ||
          point.reverseTravel < 0 ||
          point.reverseTravel > point.odometer + 1e-6)) ||
      point.time < 0 ||
      point.time > trace.duration + 1e-6 ||
      point.speed < 0 ||
      point.speed > ROVER_DRIVE.speed + 1e-6 ||
      Math.abs(point.angularVelocity) > ROVER_DRIVE.maxAngularSpeed + 1e-6 ||
      point.odometer < 0 ||
      point.turnOdometer < 0 ||
      (prior &&
        (point.time <= prior.time ||
          point.odometer < prior.odometer - 1e-6 ||
          point.turnOdometer < prior.turnOdometer - 1e-6))
    )
      return false;
    prior = point;
  }
  const first = trace.points[0],
    last = trace.points[trace.points.length - 1];
  return (
    first.time === 0 &&
    Math.abs(last.time - trace.duration) <= 1e-6 &&
    distance(last.position, motion.position) <= 1e-6 &&
    Math.abs(last.position.y - motion.position.y) <= 1e-6 &&
    Math.abs(last.heading - motion.heading) <= 1e-6 &&
    Math.abs(last.speed - (motion.speed ?? 0)) <= 1e-6 &&
    Math.abs(last.angularVelocity - (motion.angularVelocity ?? 0)) <= 1e-6 &&
    Math.abs(last.odometer - motion.odometer) <= 1e-6 &&
    Math.abs((last.reverseTravel ?? 0) - (motion.reverseTravel ?? 0)) <= 1e-6 &&
    Math.abs(last.turnOdometer - (motion.turnOdometer ?? 0)) <= 1e-6
  );
}

/** Roll through intermediate samples without braking at every chord. Heading
 * follows a short lookahead on the curve, with a bounded yaw acceleration.
 * Only a genuine stop (exit, crossing, traffic) can force another pivot. */
function roll(
  motion: GroundMotion,
  env: GroundEnvironment,
  dt: number,
  targetHeading: number,
  clear: number
) {
  const speed = motion.speed ?? 0,
    rate = motion.angularVelocity ?? 0;
  const goal = Math.min(
    (env.profile ?? ROVER_DRIVE).speed,
    stoppableSpeed(clear, speed, ROVER_DRIVE.braking, dt)
  );
  const nextSpeed = approachValue(
    speed,
    goal,
    (goal < speed ? ROVER_DRIVE.braking : ROVER_DRIVE.acceleration) * dt
  );
  let amount = Math.min(clear, ((speed + nextSpeed) / 2) * dt);
  const error = headingDelta(motion.heading, targetHeading);
  const desired =
    Math.sign(error) *
    Math.min(
      ROVER_DRIVE.maxAngularSpeed,
      stoppableSpeed(
        Math.abs(error),
        Math.max(0, rate * Math.sign(error)),
        ROVER_DRIVE.angularAcceleration,
        dt
      )
    );
  const nextRate = approachValue(
    rate,
    goal === 0 ? 0 : desired,
    ROVER_DRIVE.angularAcceleration * dt
  );
  const turn = ((rate + nextRate) / 2) * dt;
  motion.heading += turn;
  motion.angularVelocity = nextRate;
  motion.turnOdometer = (motion.turnOdometer ?? 0) + Math.abs(turn) * ROVER_DRIVE.trackHalfWidth;
  motion.speed = nextSpeed;
  motion.driveState =
    nextSpeed < speed ? 'braking' : nextSpeed > speed ? 'accelerating' : 'driving';
  while (amount > 1e-9 && motion.path[motion.waypoint]?.lane) {
    const to = motion.path[motion.waypoint];
    const from = motion.position,
      length = distance(from, to);
    const travel = Math.min(amount, length);
    const t = length > 1e-9 ? travel / length : 1;
    const x = from.x + (to.x - from.x) * t,
      z = from.z + (to.z - from.z) * t;
    const y = roadSurface(env.roads, { x, z }, from.y + (to.y - from.y) * t, env.sample);
    if (y === undefined) return false;
    motion.position = { x, y, z };
    motion.odometer += travel;
    amount -= travel;
    if (length - travel < 1e-6) {
      if (!motion.path[motion.waypoint + 1]?.lane && speed > ROVER_DRIVE.braking * dt + 1e-8) break;
      motion.waypoint++;
      if (!motion.path[motion.waypoint]?.lane) {
        motion.speed = 0;
        motion.angularVelocity = 0;
        motion.driveState = 'parked';
        break;
      }
    }
  }
  return true;
}

/** Move only across freshly validated ground; reusable for later mobile jobs. */
export function advanceGroundMotion(
  motion: GroundMotion,
  seconds: number,
  environment: GroundEnvironment
): 'arrived' | 'driving' | 'blocked' | 'unloaded' {
  if (environment.frame) {
    const frame = environment.frame;
    const local: GroundMotion = {
      ...motion,
      position: { ...frame.project(motion.position), y: motion.position.y },
      path: motion.path.map((point) => ({ ...point, ...frame.project(point), y: point.y })),
    };
    const result = advanceGroundMotion(local, seconds, localGround(environment));
    Object.assign(motion, local, {
      position: { ...frame.unproject(local.position), y: local.position.y },
      path: motion.path,
    });
    if (local.stepTrace)
      motion.stepTrace = {
        ...local.stepTrace,
        points: local.stepTrace.points.map((point) => ({
          ...point,
          position: { ...frame.unproject(point.position), y: point.position.y },
        })),
      };
    else delete motion.stepTrace;
    return result;
  }
  const duration = Math.max(0, Math.min(1, Number.isFinite(seconds) ? seconds : 0));
  if (!duration) {
    parkGroundMotion(motion);
    return motion.waypoint >= motion.path.length ? 'arrived' : 'driving';
  }
  motion.speed ??= 0;
  motion.angularVelocity ??= 0;
  motion.turnOdometer ??= 0;
  if (motion.waypoint >= motion.path.length && !motion.speed && !motion.angularVelocity) {
    parkGroundMotion(motion);
    return 'arrived';
  }
  // A new side street may have turned the old straight into an island
  // between commits. Brake before the junction, then route again from this lane.
  const replan =
    (environment.profile ?? ROVER_DRIVE).speed > 0 &&
    motion.path.some((p, i) => {
      if (i < motion.waypoint || !p.lane) return false;
      const deck = roadSurface(environment.roads, p, p.y, environment.sample);
      return deck === undefined ? roadLoaded(environment, p) : Math.abs(deck - p.y) > 0.45;
    });
  if (replan) environment = { ...environment, profile: { ...ROVER_DRIVE, speed: 0 } };
  const trace: GroundMotionTrace = { duration, points: [pose(motion, 0)] };
  const steps = Math.ceil(duration / ROVER_DRIVE.integrationStep),
    dt = duration / steps;
  let blocked = false,
    unloaded = false;
  for (let i = 1; i <= steps; i++) {
    const routeTarget = motion.path[motion.waypoint];
    const stopping = (environment.profile ?? ROVER_DRIVE).speed <= 0 || !routeTarget;
    const target =
      routeTarget ??
      (motion.speed || motion.angularVelocity
        ? {
            x: motion.position.x - Math.sin(motion.heading) * 100,
            y: motion.position.y,
            z: motion.position.z - Math.cos(motion.heading) * 100,
          }
        : undefined);
    if (!target) {
      motion.speed = 0;
      motion.angularVelocity = 0;
      motion.driveState = 'parked';
      trace.points.push(pose(motion, i * dt));
      continue;
    }
    const length = distance(motion.position, target);
    if (routeTarget && length < 1e-6 && motion.speed < 1e-4) {
      motion.waypoint++;
      motion.speed = 0;
      motion.angularVelocity = 0;
      motion.driveState = 'parked';
      trace.points.push(pose(motion, i * dt));
      continue;
    }
    const lane = routeTarget?.lane && motion.path[motion.waypoint - 1]?.lane;
    const road = lane
      ? roadAhead(
          environment,
          motion.position,
          motion.path,
          motion.waypoint,
          ROVER_DRIVE.radius + ROVER_DRIVE.clearance
        )
      : undefined;
    if (
      road &&
      (!roadLoaded(environment, motion.position) ||
        (road.issue === 'unloaded' && road.clear < 1e-6))
    ) {
      // Preserve the complete turn. There is no legal fresh lane entry
      // halfway around an island if the colony streams out mid-trip.
      unloaded = true;
      break;
    }
    if (road?.issue && road.clear < 1e-6) {
      if (road.issue === 'road') {
        blocked = true;
        break;
      }
      motion.speed = 0;
      motion.angularVelocity = 0;
      motion.driveState = 'blocked';
      trace.points.push(pose(motion, i * dt));
      continue;
    }
    const aim = road?.aim ?? target;
    const desiredHeading = Math.atan2(-(aim.x - motion.position.x), -(aim.z - motion.position.z));
    const error = headingDelta(motion.heading, desiredHeading);
    if (
      (Math.abs(error) > 0.001 || Math.abs(motion.angularVelocity) > 1e-6) &&
      motion.speed < 1e-4
    ) {
      if (!road && !segmentClear(motion.position, motion.position, environment)) {
        blocked = true;
        break;
      }
      const sign = Math.sign(error) || -Math.sign(motion.angularVelocity),
        signedRate = motion.angularVelocity * sign;
      const targetRate = stopping
        ? 0
        : Math.min(
            ROVER_DRIVE.maxAngularSpeed,
            stoppableSpeed(
              Math.abs(error),
              Math.max(0, signedRate),
              ROVER_DRIVE.angularAcceleration,
              dt
            )
          ) * sign;
      const nextRate = approachValue(
        motion.angularVelocity,
        targetRate,
        ROVER_DRIVE.angularAcceleration * dt
      );
      let turn = ((motion.angularVelocity + nextRate) / 2) * dt;
      if (
        Math.sign(turn) === sign &&
        Math.abs(turn) >= Math.abs(error) &&
        Math.abs(nextRate) <= ROVER_DRIVE.angularAcceleration * dt + 1e-8
      ) {
        turn = error;
        motion.angularVelocity = 0;
      } else motion.angularVelocity = nextRate;
      motion.heading += turn;
      motion.turnOdometer += Math.abs(turn) * ROVER_DRIVE.trackHalfWidth;
      motion.driveState = 'turning';
    } else if (road) {
      if (!roll(motion, environment, dt, desiredHeading, road.clear)) {
        blocked = true;
        break;
      }
    } else {
      if (
        Math.abs(error) <= 0.001 &&
        Math.abs(motion.angularVelocity) < ROVER_DRIVE.angularAcceleration * dt
      )
        motion.angularVelocity = 0;
      const aligned = Math.abs(error) <= 0.001 && motion.angularVelocity === 0;
      const maxSpeed = (environment.profile ?? ROVER_DRIVE).speed;
      const goal = aligned
        ? Math.min(maxSpeed, stoppableSpeed(length, motion.speed, ROVER_DRIVE.braking, dt))
        : 0;
      const oldSpeed = motion.speed;
      const nextSpeed = approachValue(
        oldSpeed,
        goal,
        (goal < oldSpeed ? ROVER_DRIVE.braking : ROVER_DRIVE.acceleration) * dt
      );
      const travel = ((oldSpeed + nextSpeed) / 2) * dt;
      const amount = aligned ? Math.min(length, travel) : travel;
      const next = {
        x: motion.position.x - Math.sin(motion.heading) * amount,
        y: motion.position.y,
        z: motion.position.z - Math.cos(motion.heading) * amount,
      };
      if (amount > 0 && !segmentClear(motion.position, next, environment)) {
        blocked = true;
        break;
      }
      const y = amount > 0 ? environment.sample(next) : motion.position.y;
      if (y === null || !Number.isFinite(y)) {
        blocked = true;
        break;
      }
      next.y = y;
      motion.position = next;
      motion.odometer += amount;
      motion.speed = nextSpeed;
      motion.driveState =
        nextSpeed < oldSpeed - 1e-8
          ? 'braking'
          : nextSpeed > oldSpeed + 1e-8
            ? 'accelerating'
            : nextSpeed > 0
              ? 'driving'
              : 'parked';
      // Near the end of a ramp the remaining distance can be microscopic
      // while the final fraction of braking still needs another substep.
      if (
        routeTarget &&
        aligned &&
        amount >= length - 1e-6 &&
        oldSpeed <= ROVER_DRIVE.braking * dt + 1e-8
      ) {
        motion.position = { x: target.x, z: target.z, y: routeTarget.lane ? routeTarget.y : y };
        motion.speed = 0;
        motion.angularVelocity = 0;
        motion.waypoint++;
        motion.driveState = 'parked';
      }
    }
    trace.points.push(pose(motion, i * dt));
  }
  if (blocked || unloaded) {
    motion.speed = 0;
    motion.angularVelocity = 0;
    motion.driveState = 'blocked';
    if (trace.points.length === 21) trace.points.pop();
    trace.points.push(pose(motion, duration));
  }
  motion.stepTrace = trace;
  if (unloaded) return 'unloaded';
  if (replan && motion.speed < 1e-5 && Math.abs(motion.angularVelocity) < 1e-5) return 'blocked';
  return blocked
    ? 'blocked'
    : motion.waypoint >= motion.path.length && !motion.speed && !motion.angularVelocity
      ? 'arrived'
      : 'driving';
}
/** One powered simulation step. The caller commits motion, buffers and cargo together. */
export function advanceHaulJob(
  vehicle: HaulVehicle,
  context: HaulContext,
  seconds: number
): number {
  const distance = (a: WorldPoint, b: WorldPoint) => groundDistance(a, b, context.environment);
  const motion = (vehicle.motion ??= {
    version: 1,
    ...(context.environment.frame ? { surfaceFrameVersion: 2 as const } : {}),
    position: { ...context.home },
    heading: context.heading ?? 0,
    odometer: 0,
    path: [],
    waypoint: 0,
    phase: vehicle.cargo ? 'to-destination' : 'to-source',
    dockSeconds: ROVER_DRIVE.dockSeconds,
  });
  if (seconds <= 0) {
    brakeGroundMotion(motion, 1, context.environment);
    vehicle.status = 'Paused · standby or no power';
    return 0;
  }
  const source = context.source,
    destination = context.destination;
  if (
    !destination ||
    (!source && !vehicle.cargo) ||
    source?.id === destination.id ||
    !context.itemId
  ) {
    // Legacy saves can have a deleted stop on a committed road journey.
    // Leave the pavement before parking or accepting another job.
    if (motion.path[motion.waypoint]?.lane) {
      const result = advanceGroundMotion(motion, seconds, context.environment);
      if (result === 'blocked') approach(motion, vehicle.cargo ? 'to-destination' : 'to-source');
      vehicle.status = 'Stop missing · leaving road';
      return 0;
    }
    brakeGroundMotion(motion, seconds, context.environment);
    vehicle.status = vehicle.cargo
      ? 'Cargo held · endpoint unavailable'
      : 'Select pickup, delivery and resource';
    return 0;
  }
  if (
    distance(context.home, destination.position) > ROVER_DRIVE.range ||
    (source && distance(context.home, source.position) > ROVER_DRIVE.range) ||
    (source && distance(source.position, destination.position) > ROVER_DRIVE.range)
  ) {
    brakeGroundMotion(motion, seconds, context.environment);
    vehicle.status = 'Route exceeds 80 m operating range';
    return 0;
  }
  if (vehicle.cargo && (motion.phase === 'to-source' || motion.phase === 'loading'))
    approach(motion, 'to-destination');
  if (!vehicle.cargo && (motion.phase === 'to-destination' || motion.phase === 'unloading'))
    approach(motion, 'to-source');
  const delivering = !!vehicle.cargo,
    port = delivering ? destination : source;
  if (!port) {
    brakeGroundMotion(motion, seconds, context.environment);
    vehicle.status = 'Pickup endpoint unavailable';
    return 0;
  }
  const radial = distance(motion.position, { ...port.position, x: port.dock.x, z: port.dock.z });
  const docked =
    radial >= port.dock.radius + ROVER_DRIVE.radius + 0.1 &&
    radial <= port.dock.radius + ROVER_DRIVE.radius + 0.7;
  if ((motion.phase === 'loading' || motion.phase === 'unloading') && !docked)
    approach(motion, delivering ? 'to-destination' : 'to-source');
  if (motion.phase === 'to-source' || motion.phase === 'to-destination') {
    if (!motion.path.length) {
      const route = planDockRoute(motion.position, port.dock, context.environment);
      if (route.status !== 'ready') {
        brakeGroundMotion(motion, seconds, context.environment);
        vehicle.status = route.reason;
        return 0;
      }
      motion.path = route.points;
      motion.waypoint = 1;
    }
    const result = advanceGroundMotion(motion, seconds, context.environment);
    if (result === 'unloaded') {
      vehicle.status = 'Road terrain unloaded · cargo retained';
      return 0;
    }
    if (result === 'blocked') {
      motion.path = [];
      motion.waypoint = 0;
      vehicle.status = 'Road changed or terrain unloaded · waiting to replan';
      return 0;
    }
    const action =
      motion.driveState === 'turning'
        ? 'Turning toward'
        : motion.driveState === 'braking'
          ? 'Braking before'
          : 'Driving to';
    vehicle.status = `${action} ${delivering ? 'delivery' : 'pickup'}`;
    if (motion.path[motion.waypoint]?.lane && motion.path[motion.waypoint - 1]?.lane)
      vehicle.status =
        motion.driveState === 'blocked'
          ? 'Yielding to traffic · on road'
          : vehicle.status + ' · on road';
    if (result === 'arrived') {
      motion.phase = delivering ? 'unloading' : 'loading';
      motion.dockSeconds = ROVER_DRIVE.dockSeconds;
      vehicle.status = delivering ? 'Unloading at dock' : 'Loading at dock';
    }
    return 0;
  }
  if (!segmentClear(motion.position, motion.position, context.environment)) {
    vehicle.status = 'Dock blocked or terrain unloaded · cargo retained';
    return 0;
  }
  motion.dockSeconds = Math.max(0, motion.dockSeconds - seconds);
  if (motion.dockSeconds > 0) {
    vehicle.status = delivering ? 'Unloading at dock' : 'Loading at dock';
    return 0;
  }
  if (delivering && vehicle.cargo) {
    const cargo = vehicle.cargo;
    if (size(destination) + cargo.quantity > destination.capacity) {
      vehicle.status = 'Cargo held · delivery buffer full';
      return 0;
    }
    destination.stock[cargo.itemId] = (destination.stock[cargo.itemId] ?? 0) + cargo.quantity;
    const delivered = cargo.quantity;
    delete vehicle.cargo;
    approach(motion, 'to-source');
    vehicle.status = 'Delivered · returning to pickup';
    return delivered;
  }
  if (!source) return 0;
  const quantity = Math.min(
    ROVER_DRIVE.loadSize,
    context.pickupLimit ?? ROVER_DRIVE.loadSize,
    source.stock[context.itemId] ?? 0,
    destination.capacity - size(destination)
  );
  if (quantity <= 0) {
    if (context.pickupLimit === 0) {
      vehicle.status = 'Waiting for delivery demand or space';
      return 0;
    }
    vehicle.status =
      (source.stock[context.itemId] ?? 0) > 0
        ? 'Delivery buffer full · pickup paused'
        : 'Waiting for pickup stock';
    return 0;
  }
  source.stock[context.itemId] -= quantity;
  vehicle.cargo = { itemId: context.itemId, quantity, remaining: 0 };
  approach(motion, 'to-destination');
  vehicle.status = 'Loaded · departing for delivery';
  return 0;
}
