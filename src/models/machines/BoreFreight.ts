import {
  advanceGroundMotion,
  approachValue,
  headingDelta,
  parkGroundMotion,
  pose,
  stoppableSpeed,
  type GroundMotionTrace,
  type HaulContext,
  type HaulMotion,
} from './HaulJob';
import {
  groundDistance,
  planDockRoute,
  ROVER_DRIVE,
  segmentClear,
  type GroundEnvironment,
} from './GroundNavigation';
import { setManualFreight } from './FreightOrders';
import type { ProductionState, ProductionUnit } from './Production';
import type { Point2, WorldPoint } from './Spatial';
import { BORE_RANGE, BORE_STEP, boreLoad, type BorerState } from './Borer';

export const BORE_MEET_DISTANCE = 3.8;
const EPS = 1e-5;
// Include steering work on tight bends plus a six-metre allowance to align
// the vehicle at the entrance. A full-length bore exceeds a normal top-up.
const reserve = (meters: number) => ((meters * 1.16 + 6) * 2000) / (3600 * ROVER_DRIVE.speed);
export const BORE_SERVICE_WH = reserve(2 * BORE_RANGE);
const separation = (a: WorldPoint, b: WorldPoint) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
export function borerTrailLength(trail: readonly WorldPoint[]) {
  return Math.max(0, trail.length - 1) * BORE_STEP;
}

/**
 * The entrance is the physical pickup, Terr-C the logical source. Check both
 * before dispatch so the ordinary delivery job can accept the return leg.
 */
export function boreRangeError(
  home: Point2,
  entry: Point2,
  source: Point2,
  destination: Point2,
  env?: GroundEnvironment
): string | undefined {
  const legs: [string, Point2, Point2][] = [
    ['Terr-D → Terr-C', home, source],
    ['Terr-D → entrance', home, entry],
    ['Terr-D → storage', home, destination],
    ['Terr-C → storage', source, destination],
    ['Entrance → storage', entry, destination],
  ];
  for (const [label, a, b] of legs) {
    const meters = env ? groundDistance(a, b, env) : Math.hypot(a.x - b.x, a.z - b.z);
    if (meters > ROVER_DRIVE.range)
      return `${label} is ${Math.ceil(meters)} m · ${ROVER_DRIVE.range} m limit`;
  }
}

/** Arc coordinates distinguish two levels where a bore crosses its own path. */
function track(trail: readonly WorldPoint[]) {
  const length = borerTrailLength(trail);
  function at(s: number): WorldPoint {
    if (s <= 0) return { ...trail[0] };
    if (s >= length) return { ...trail[trail.length - 1] };
    const i = Math.floor(s / BORE_STEP),
      t = s / BORE_STEP - i;
    const a = trail[i],
      b = trail[i + 1];
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
  }
  function tangent(s: number) {
    const a = at(s - 0.9),
      b = at(s + 0.9);
    const dx = b.x - a.x,
      dy = b.y - a.y,
      dz = b.z - a.z;
    return { heading: Math.atan2(-dx, -dz), pitch: Math.atan2(dy, Math.hypot(dx, dz)) };
  }
  // A bend shortens the chord between the nose of the truck and the drill.
  let meet = Math.max(0, length - BORE_MEET_DISTANCE);
  const end = trail[trail.length - 1];
  while (meet > EPS && separation(at(meet), end) + EPS < BORE_MEET_DISTANCE)
    meet = Math.max(0, meet - 0.05);
  return { length, at, tangent, meet };
}

export function releaseBoreTruck(state: ProductionState, truckId: string) {
  if (state.units[truckId]) delete state.units[truckId].boreRecall;
  for (const rig of Object.values(state.units))
    if (rig.borer?.truckId === truckId) delete rig.borer.truckId;
}

export function recallBoreTruck(truck: ProductionUnit) {
  truck.boreRecall = true;
  return truck.cargo
    ? 'Terr-D will finish this delivery and park.'
    : 'Terr-D recalled · returning to the surface.';
}

export function finishBoreRecall(truck: ProductionUnit, rig: BorerState) {
  if (
    !truck.boreRecall ||
    truck.cargo ||
    truck.motion?.bore ||
    truck.motion?.path.length ||
    truck.service
  )
    return;
  setManualFreight(truck);
  delete truck.boreRecall;
  delete rig.truckId;
  truck.status = 'Terr-D released · parked';
}

export function validBoreFreight(state: ProductionState, truckId: string, truck: ProductionUnit) {
  const run = truck.motion?.bore,
    load = truck.cargo;
  if (
    truck.boreRecall !== undefined &&
    (truck.boreRecall !== true ||
      !truck.sourceId ||
      state.units[truck.sourceId]?.borer?.truckId !== truckId ||
      truck.autopilot)
  )
    return false;
  if (load?.borerId !== undefined) {
    const origin = state.units[load.borerId]?.borer;
    if (
      typeof load.borerId !== 'string' ||
      !load.borerId ||
      load.borerId !== truck.sourceId ||
      origin?.truckId !== truckId ||
      origin.delivered + boreLoad(origin) + load.quantity > origin.extracted ||
      !['iron_ore', 'silica_ore'].includes(load.itemId)
    )
      return false;
  }
  if (run === undefined) return true;
  if (
    !run ||
    typeof run.sourceId !== 'string' ||
    !run.sourceId ||
    run.sourceId !== truck.sourceId ||
    !truck.destinationId ||
    truck.autopilot ||
    truck.service ||
    !truck.motion ||
    typeof run.returning !== 'boolean' ||
    (load && (!run.returning || load.borerId !== run.sourceId)) ||
    !Number.isFinite(run.pitch) ||
    Math.abs(run.pitch) > Math.PI / 2 ||
    !Number.isFinite(run.distance) ||
    run.distance < 0 ||
    !Number.isFinite(run.idle) ||
    run.idle < 0 ||
    run.idle > 6
  )
    return false;
  const borer = state.units[run.sourceId]?.borer;
  if (!borer || borer.truckId !== truckId || !Array.isArray(borer.trail) || borer.trail.length < 2)
    return false;
  const rail = track(borer.trail);
  return (
    run.distance <= rail.length - BORE_MEET_DISTANCE + EPS &&
    separation(rail.at(run.distance), truck.motion.position) < EPS
  );
}

/** Drive along completed floor segments with the normal drive limits and visual trace. */
function move(motion: HaulMotion, rail: ReturnType<typeof track>, seconds: number, brake = false) {
  const run = motion.bore;
  if (!run) return;
  const trace: GroundMotionTrace = { duration: seconds, points: [pose(motion, 0)] };
  const count = Math.ceil(seconds / ROVER_DRIVE.integrationStep),
    dt = seconds / count;
  for (let i = 1; i <= count; i++) {
    const gap = Math.max(0, run.returning ? run.distance : rail.meet - run.distance);
    const speed = motion.speed ?? 0,
      rate = motion.angularVelocity ?? 0;
    const error = headingDelta(motion.heading, rail.tangent(run.distance).heading);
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
    const nextRate = approachValue(rate, desired, ROVER_DRIVE.angularAcceleration * dt);
    const yaw = ((rate + nextRate) * dt) / 2;
    motion.heading += yaw;
    motion.angularVelocity = nextRate;
    motion.turnOdometer = (motion.turnOdometer ?? 0) + Math.abs(yaw) * ROVER_DRIVE.trackHalfWidth;
    const target =
      brake || Math.abs(error) > Math.PI / 10
        ? 0
        : Math.min(ROVER_DRIVE.speed, stoppableSpeed(gap, speed, ROVER_DRIVE.braking, dt));
    const next = approachValue(
      speed,
      target,
      dt * (target < speed ? ROVER_DRIVE.braking : ROVER_DRIVE.acceleration)
    );
    const meters = Math.min(gap, ((speed + next) * dt) / 2);
    run.distance += run.returning ? -meters : meters;
    if (run.returning) motion.reverseTravel = (motion.reverseTravel ?? 0) + meters;
    motion.odometer += meters;
    motion.position = rail.at(run.distance);
    run.pitch = rail.tangent(run.distance).pitch;
    motion.speed = gap - meters < EPS ? 0 : next;
    motion.driveState =
      next < speed
        ? 'braking'
        : next > speed
          ? 'accelerating'
          : meters > 0
            ? 'driving'
            : Math.abs(yaw) > EPS
              ? 'turning'
              : 'parked';
    trace.points.push(pose(motion, i * dt));
  }
  motion.stepTrace = trace;
}

function pickup(borer: BorerState, preferred?: string) {
  const first = preferred === 'silica_ore' ? 'silica_ore' : 'iron_ore';
  const other = first === 'iron_ore' ? 'silica_ore' : 'iron_ore';
  return borer.stock[first] > 0 ? first : borer.stock[other] > 0 ? other : undefined;
}

/** Go to the moving drill, never to Terr-C's surface stockpile. After backing
 * out at the portal, ordinary road, charger and dock logic take over. */
export function advanceBoreFreight(
  truck: ProductionUnit,
  borer: BorerState,
  context: HaulContext,
  seconds: number
) {
  const motion = truck.motion;
  if (!motion) return;
  const { source, destination, environment: env, home } = context;
  const entry = borer.trail[0];
  const stop = (message: string) => {
    parkGroundMotion(motion);
    truck.status = message;
  };
  if (!entry || seconds <= 0) return stop('Bore run paused · check Terr-D power and battery');
  const rail = track(borer.trail);
  const item = pickup(borer, truck.itemId);
  const space = destination
    ? destination.capacity - Object.values(destination.stock).reduce((n, q) => n + q, 0)
    : 0;
  const charge = truck.energyWh ?? 200;
  const rangeError =
    source &&
    destination &&
    boreRangeError(home, entry, source.position, destination.position, env);
  if (!motion.bore) {
    if (truck.boreRecall && !motion.path.length) return;
    if (!source || !destination || source.id === destination.id)
      return stop('Bore route needs a portal and delivery stop');
    if (rangeError) return stop(rangeError);
    if (!motion.path.length) {
      if (rail.meet < 0.5) return stop('Waiting for the borer to clear its entrance');
      if (!item && !borer.advancing) return stop('Waiting for underground ore');
      if (space <= 0) return stop('Delivery buffer full · bore pickup paused');
      if (charge < reserve(2 * rail.meet)) return stop('Charge Terr-D before the underground trip');
      const route = planDockRoute(motion.position, { ...entry, radius: 0 }, env, true);
      if (route.status !== 'ready') return stop('Tunnel entrance · ' + route.reason);
      motion.path = route.points;
      motion.waypoint = 1;
    }
    const result = advanceGroundMotion(motion, seconds, env);
    if (result === 'blocked') {
      motion.path = [];
      motion.waypoint = 0;
      truck.status = 'Bore entrance blocked · replanning';
      return;
    }
    truck.status =
      result === 'unloaded'
        ? 'Bore entrance terrain unloaded'
        : groundDistance(motion.path[motion.path.length - 1], entry, env) > EPS
          ? 'Parking clear of tunnel'
          : 'Driving to tunnel entrance';
    if (result !== 'arrived') return;
    motion.path = [];
    motion.waypoint = 0;
    // A reassigned surface truck can still have a previous dock route.
    if (groundDistance(motion.position, entry, env) > EPS || rail.meet < 0.5) return;
    if (Math.abs(motion.position.y - entry.y) > 0.35)
      return stop('Tunnel entrance needs a level approach');
    if (charge < reserve(2 * rail.meet)) return stop('Charge Terr-D before the underground trip');
    motion.bore = { sourceId: source.id, distance: 0, pitch: 0, returning: false, idle: 0 };
    motion.position = { ...entry };
    motion.phase = 'to-source';
    motion.dockSeconds = ROVER_DRIVE.dockSeconds;
    delete motion.stepTrace;
    truck.status = 'Entering tunnel';
    return;
  }
  const run = motion.bore;
  if (
    !run.returning &&
    (truck.boreRecall ||
      charge < reserve(run.distance) ||
      !source ||
      !destination ||
      rangeError ||
      space <= 0)
  ) {
    if ((motion.speed ?? 0) > EPS) {
      move(motion, rail, seconds, true);
      truck.status = 'Braking to reverse';
      return;
    }
    run.returning = true;
  }
  if (
    run.returning &&
    run.distance <= ROVER_DRIVE.speed * seconds &&
    !segmentClear(entry, entry, env)
  )
    return stop('Tunnel exit blocked · waiting for surface access');
  move(motion, rail, seconds);
  if (run.returning) {
    truck.status = truck.cargo
      ? 'Reversing with ore · underground'
      : 'Returning to tunnel entrance';
    if (run.distance <= EPS) {
      delete motion.bore;
      motion.phase = truck.cargo ? 'to-destination' : 'to-source';
      motion.dockSeconds = ROVER_DRIVE.dockSeconds;
      truck.status = truck.cargo ? 'Leaving tunnel for delivery' : 'Back at tunnel entrance';
      if (!truck.cargo && groundDistance(home, entry, env) >= BORE_MEET_DISTANCE) {
        // An idle truck parked on the landing would obstruct a retreating cutter.
        const staging = planDockRoute(motion.position, { ...home, radius: 0 }, env, true);
        if (staging.status === 'ready') {
          motion.path = staging.points;
          motion.waypoint = 1;
          truck.status = 'Parking clear of tunnel';
        }
      }
    }
    return;
  }
  if (rail.meet - run.distance > EPS || (motion.speed ?? 0) > EPS) {
    motion.phase = 'to-source';
    motion.dockSeconds = ROVER_DRIVE.dockSeconds;
    run.idle = 0;
    truck.status = 'Following borer · underground';
    return;
  }
  motion.phase = 'loading';
  if (!item) {
    run.idle = borer.advancing ? 0 : run.idle + seconds;
    motion.dockSeconds = ROVER_DRIVE.dockSeconds;
    truck.status = 'At borer · waiting for ore';
    if (run.idle >= 5) run.returning = true;
    return;
  }
  run.idle = 0;
  motion.dockSeconds = Math.max(0, motion.dockSeconds - seconds);
  truck.status = 'Loading from borer';
  if (motion.dockSeconds > EPS) return;
  const quantity = Math.min(ROVER_DRIVE.loadSize, borer.stock[item], space);
  borer.stock[item] -= quantity;
  truck.cargo = { itemId: item, quantity, remaining: 0, borerId: run.sourceId };
  run.returning = true;
  motion.phase = 'to-destination';
  truck.status = 'Ore aboard · reversing to entrance';
}
