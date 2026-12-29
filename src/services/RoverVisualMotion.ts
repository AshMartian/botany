import {
  headingDelta,
  validGroundMotionDynamics,
  type GroundMotion,
  type GroundMotionPose,
} from '@/models/machines/HaulJob';
import { ROVER_DRIVE } from '@/models/machines/GroundNavigation';
import type { WorldPoint } from '@/models/machines/Spatial';

export const ROVER_WHEEL_RADIUS = 0.325;
const EPSILON = 1e-5;
const distance = (a: WorldPoint, b: WorldPoint) => Math.hypot(a.x - b.x, a.z - b.z);
const snapshot = (motion: GroundMotion): GroundMotion => ({
  ...motion,
  position: { ...motion.position },
  path: motion.path.map((p) => ({ ...p })),
  ...(motion.stepTrace
    ? {
        stepTrace: {
          ...motion.stepTrace,
          points: motion.stepTrace.points.map((p) => ({ ...p, position: { ...p.position } })),
        },
      }
    : {}),
});
interface Segment {
  from: WorldPoint;
  to: WorldPoint;
  remaining: number;
  length: number;
  speed: number;
  trace?: { from: GroundMotionPose; to: GroundMotionPose; timeScale: number };
  fromHeading?: number;
  toHeading?: number;
}
export interface RoverVisualMotion {
  world: WorldPoint;
  heading: number;
  odometer: number;
  borePitch?: number;
  reverseTravel: number;
  speed: number;
  angularVelocity: number;
  turnOdometer: number;
  traceSample: {
    from: GroundMotionPose;
    to: GroundMotionPose;
    elapsed: number;
    duration: number;
    timeScale: number;
  } | null;
  committed: GroundMotion;
  segments: Segment[];
  resyncCount: number;
  resyncReason: 'initial' | 'missed-commits' | 'route-discontinuity' | null;
}
/** A presentation snapshot; never retains mutable store positions or route points. */
export function createRoverVisual(motion: GroundMotion): RoverVisualMotion {
  return {
    world: { ...motion.position },
    heading: motion.heading,
    odometer: motion.odometer,
    borePitch: motion.bore?.pitch,
    reverseTravel: motion.reverseTravel ?? 0,
    speed: 0,
    angularVelocity: 0,
    turnOdometer: motion.turnOdometer ?? 0,
    traceSample: null,
    committed: snapshot(motion),
    segments: [],
    resyncCount: 0,
    resyncReason: 'initial',
  };
}

/** Locate a point's distance along a committed route, preserving its intervening corners. */
function along(path: WorldPoint[], point: WorldPoint, minimum = 0): number | undefined {
  let length = 0;
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      step = distance(a, b);
    const t = Math.max(
      0,
      Math.min(
        1,
        ((point.x - a.x) * (b.x - a.x) + (point.z - a.z) * (b.z - a.z)) / (step * step || 1)
      )
    );
    const offset = length + step * t;
    if (
      offset >= minimum - EPSILON &&
      Math.hypot(a.x + (b.x - a.x) * t - point.x, a.z + (b.z - a.z) * t - point.z) < EPSILON
    )
      return offset;
    length += step;
  }
}
function committedSteps(before: GroundMotion, after: GroundMotion): WorldPoint[] | undefined {
  const travel = after.odometer - before.odometer;
  for (const path of [after.path, before.path]) {
    const start = along(path, before.position);
    if (start === undefined) continue;
    const end = along(path, after.position, start);
    if (end === undefined || Math.abs(end - start - travel) > EPSILON) continue;
    const points = [{ ...before.position }];
    let length = 0;
    for (let i = 1; i < path.length; i++) {
      length += distance(path[i - 1], path[i]);
      if (length > start + EPSILON && length < end - EPSILON) points.push({ ...path[i] });
    }
    points.push({ ...after.position });
    return points;
  }
  // A straight single step also works for old saves without a retained route.
  if (Math.abs(distance(before.position, after.position) - travel) <= EPSILON)
    return [{ ...before.position }, { ...after.position }];
}
function resync(
  state: RoverVisualMotion,
  motion: GroundMotion,
  reason: 'missed-commits' | 'route-discontinuity'
) {
  state.world = { ...motion.position };
  state.heading = motion.heading;
  state.odometer = motion.odometer;
  state.borePitch = motion.bore?.pitch;
  state.reverseTravel = motion.reverseTravel ?? 0;
  state.turnOdometer = motion.turnOdometer ?? 0;
  state.speed = 0;
  state.angularVelocity = 0;
  state.traceSample = null;
  state.segments = [];
  state.resyncCount++;
  state.resyncReason = reason;
}

/** Cubic trajectory interpolation agrees with both persisted endpoint velocities. */
function hermite(a: number, b: number, va: number, vb: number, t: number, duration: number) {
  const t2 = t * t,
    t3 = t2 * t;
  return (
    (2 * t3 - 3 * t2 + 1) * a +
    (t3 - 2 * t2 + t) * duration * va +
    (-2 * t3 + 3 * t2) * b +
    (t3 - t2) * duration * vb
  );
}
function appendTrace(state: RoverVisualMotion, motion: GroundMotion): boolean {
  const trace = motion.stepTrace;
  if (!trace || !validGroundMotionDynamics(motion)) return false;
  const first = trace.points[0],
    before = state.committed;
  if (
    distance(first.position, before.position) > EPSILON ||
    Math.abs(first.position.y - before.position.y) > EPSILON ||
    Math.abs(headingDelta(first.heading, before.heading)) > EPSILON ||
    Math.abs(first.odometer - before.odometer) > EPSILON ||
    Math.abs(first.turnOdometer - (before.turnOdometer ?? 0)) > EPSILON
  )
    return false;
  for (let i = 1; i < trace.points.length; i++) {
    const source = trace.points[i - 1],
      destination = trace.points[i];
    const from = { ...source, position: { ...source.position } },
      to = { ...destination, position: { ...destination.position } },
      duration = (to.time - from.time) / trace.duration;
    state.segments.push({
      from: from.position,
      to: to.position,
      length: duration,
      remaining: duration,
      speed: 1,
      trace: { from, to, timeScale: trace.duration },
    });
  }
  return true;
}
/**
 * Replay each copied commit over its one-second simulation step, including slow
 * reserve/condition-limited motion. Wheel phase follows the same rendered arc.
 * Cadence jitter may queue a second step; larger gaps explicitly resync.
 * Missed/invalid commits are explicitly marked instead of drawing a shortcut.
 */
export function advanceRoverVisual(
  state: RoverVisualMotion,
  motion: GroundMotion,
  seconds: number
) {
  state.resyncReason = null;
  state.speed = 0;
  state.angularVelocity = 0;
  state.traceSample = null;
  const changed =
    motion.odometer !== state.committed.odometer ||
    distance(motion.position, state.committed.position) > EPSILON ||
    motion.heading !== state.committed.heading ||
    motion.speed !== state.committed.speed ||
    motion.angularVelocity !== state.committed.angularVelocity ||
    motion.turnOdometer !== state.committed.turnOdometer;
  if (changed) {
    const travel = motion.odometer - state.committed.odometer;
    const pending = state.segments.reduce((n, s) => n + s.remaining / s.speed, 0);
    if (travel < -EPSILON || travel > ROVER_DRIVE.speed + EPSILON || pending > 1 + EPSILON) {
      resync(state, motion, 'missed-commits');
    } else if (appendTrace(state, motion)) {
      // Physical substeps include stationary pivots and braking; keep every pose.
    } else if (motion.stepTrace) {
      resync(state, motion, 'route-discontinuity');
    } else if (travel > EPSILON) {
      const points = committedSteps(state.committed, motion);
      if (!points) resync(state, motion, 'route-discontinuity');
      else
        for (let i = 1; i < points.length; i++) {
          const length = distance(points[i - 1], points[i]);
          if (length > EPSILON)
            state.segments.push({
              from: points[i - 1],
              to: points[i],
              length,
              remaining: length,
              speed: travel,
            });
        }
    } else if (distance(state.committed.position, motion.position) > EPSILON) {
      resync(state, motion, 'route-discontinuity');
    } else if (
      !state.segments.length &&
      Math.abs(headingDelta(state.heading, motion.heading)) > EPSILON
    ) {
      const length = Math.max(
        1,
        Math.abs(headingDelta(state.heading, motion.heading)) / ROVER_DRIVE.maxAngularSpeed
      );
      state.segments.push({
        from: { ...state.world },
        to: { ...state.world },
        remaining: length,
        length,
        speed: 1,
        fromHeading: state.heading,
        toHeading: state.heading + headingDelta(state.heading, motion.heading),
      });
    }
    state.committed = snapshot(motion);
  }
  if (state.resyncReason) return;
  let remainingSeconds = Math.max(0, Math.min(1, seconds));
  let travelled = 0;
  while (remainingSeconds > EPSILON && state.segments.length) {
    const segment = state.segments[0];
    const step = Math.min(remainingSeconds * segment.speed, segment.remaining);
    segment.remaining -= step;
    remainingSeconds -= step / segment.speed;
    const t = 1 - segment.remaining / segment.length;
    if (segment.trace) {
      const { from, to, timeScale } = segment.trace,
        duration = segment.length;
      const odo = hermite(
        from.odometer,
        to.odometer,
        from.speed * timeScale,
        to.speed * timeScale,
        t,
        duration
      );
      const span = to.odometer - from.odometer,
        fraction = span > EPSILON ? Math.max(0, Math.min(1, (odo - from.odometer) / span)) : t;
      state.world = {
        x: from.position.x + (to.position.x - from.position.x) * fraction,
        y: from.position.y + (to.position.y - from.position.y) * fraction,
        z: from.position.z + (to.position.z - from.position.z) * fraction,
      };
      state.heading = hermite(
        from.heading,
        to.heading,
        from.angularVelocity * timeScale,
        to.angularVelocity * timeScale,
        t,
        duration
      );
      state.odometer = odo;
      state.borePitch =
        from.borePitch === undefined || to.borePitch === undefined
          ? undefined
          : from.borePitch + (to.borePitch - from.borePitch) * fraction;
      state.reverseTravel =
        (from.reverseTravel ?? 0) +
        ((to.reverseTravel ?? 0) - (from.reverseTravel ?? 0)) * fraction;
      state.speed = (from.speed + (to.speed - from.speed) * t) * timeScale;
      state.angularVelocity =
        (from.angularVelocity + (to.angularVelocity - from.angularVelocity) * t) * timeScale;
      const yawSpan = to.heading - from.heading;
      const yawFraction =
        Math.abs(yawSpan) > EPSILON
          ? Math.max(0, Math.min(1, (state.heading - from.heading) / yawSpan))
          : t;
      state.turnOdometer = from.turnOdometer + (to.turnOdometer - from.turnOdometer) * yawFraction;
      state.traceSample = { from, to, elapsed: duration * t, duration, timeScale };
    } else {
      travelled += segment.fromHeading === undefined ? step : 0;
      state.world = {
        x: segment.from.x + (segment.to.x - segment.from.x) * t,
        y: segment.from.y + (segment.to.y - segment.from.y) * t,
        z: segment.from.z + (segment.to.z - segment.from.z) * t,
      };
      const targetHeading =
        segment.fromHeading === undefined
          ? Math.atan2(-(segment.to.x - segment.from.x), -(segment.to.z - segment.from.z))
          : segment.toHeading!;
      const previousHeading = state.heading;
      state.heading += Math.max(
        (-ROVER_DRIVE.maxAngularSpeed * step) / segment.speed,
        Math.min(
          (ROVER_DRIVE.maxAngularSpeed * step) / segment.speed,
          headingDelta(state.heading, targetHeading)
        )
      );
      state.angularVelocity = (state.heading - previousHeading) / (step / segment.speed);
      state.turnOdometer += Math.abs(state.heading - previousHeading) * ROVER_DRIVE.trackHalfWidth;
      if (segment.fromHeading === undefined) state.odometer += step;
    }
    if (segment.remaining <= EPSILON) {
      state.world = { ...segment.to };
      state.segments.shift();
    }
  }
  if (!state.segments.length) {
    state.borePitch = motion.bore?.pitch;
    state.reverseTravel = motion.reverseTravel ?? 0;
  }
  if (seconds > 0 && !state.traceSample) state.speed = travelled / seconds;
}
