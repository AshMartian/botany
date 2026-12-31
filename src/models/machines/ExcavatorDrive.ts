import { ref } from 'vue';
import { groundPose, segmentClear, type GroundEnvironment } from './GroundNavigation';
import type { Point2, WorldPoint } from './Spatial';
import type { ProductionSite, ProductionState } from './Production';
import { intersectsExcavationSupport } from '../terrain/ExcavationSupport';
import type { quarryTerrainChecks } from './QuarrySurvey';

// The saved anchor remains reserved until the driver deploys or cancels.
// Production, recovery and the live haul solver can all see who has the controls.
export const pilotedExcavator = ref<string | null>(null);

/** Babylon yaw points along +Z at zero. Map north is -Z. */
export function compassHeading(yaw: number): number {
  return ((Math.round(180 - (yaw * 180) / Math.PI) % 360) + 360) % 360;
}

export function driveIssue(site: ProductionSite, state: ProductionState): string {
  const id = site.id,
    unit = state.units[id];
  if (site.blueprintId !== 'excavator_01') return 'Choose a Terr-C excavator.';
  if (state.recovery?.['building:' + id]?.phase === 'reserved')
    return 'Finish or cancel dismantling first.';
  if (site.foundationId) return 'Pack this deck-mounted rig and place it on open ground to drive.';
  if (state.lines?.some((l) => l.from === id || l.to === id))
    return 'Disconnect this rig’s lines in Site Plan first.';
  if (
    state.quarries?.orders.some((o) => o.sourceId === id) ||
    state.quarryFreight?.some(
      (h) => h.phase !== 'delivered' && (h.replacementId === id || h.sourceId === id)
    )
  )
    return 'Cancel the quarry order or finish the freight handoff first.';
  if (
    Object.values(state.units).some((u) =>
      [u, u.manualRoute].some((route) => route?.sourceId === id || route?.destinationId === id)
    )
  )
    return 'Finish delivery and clear this stop from Terr-D routes first.';
  if (unit?.oreDepositId || unit?.excavationPlan?.mode === 'tunnel')
    return 'Switch the active order to local quarry before moving.';
  return '';
}

export interface TrackInput {
  throttle: number;
  turn: number;
  brake: boolean;
}
export interface TrackMotion {
  position: WorldPoint;
  heading: number;
  pitch: number;
  roll: number;
  speed: number;
  blocked: string;
}
export type DriveGround = Pick<
  ReturnType<typeof quarryTerrainChecks>,
  'clear' | 'clearInfrastructure'
> & {
  drive: GroundEnvironment;
};
export const TRACKS = { radius: 1.92, clearance: 0.06, speed: 3.2, maxGrade: 0.38 };
const UNLOADED = 'Waiting for loaded ground';
const ROUGH = 'Slope or open cut · steer around';
const OBSTACLE = 'Path blocked · reverse or turn';
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);

/** Hold a direction to accelerate. Counter-rotate for a pivot, including at a dead end.
 * Clamp frame stalls and bound each swept step to 16 cm. */
export function driveTracks(
  motion: TrackMotion,
  input: TrackInput,
  seconds: number,
  ground: DriveGround,
  power = 1
) {
  if (input.brake || !(power > 0)) {
    motion.speed = 0;
    motion.blocked = '';
    return;
  }
  if (!input.throttle && !input.turn && !motion.speed) {
    motion.blocked = '';
    return;
  }
  const throttle = Math.min(1, Math.max(-1, input.throttle));
  const target = (throttle < 0 ? 0.65 : 1) * TRACKS.speed * throttle * Math.min(1, power);
  const turn = Math.min(1, Math.max(-1, input.turn));
  const { drive } = ground;
  for (let left = Math.min(0.15, seconds); left > 1e-8; left -= 0.05) {
    const dt = Math.min(0.05, left);
    const change = dt * (motion.speed * (target - motion.speed) < 0 ? 7 : 4.5);
    const speed = motion.speed + Math.min(change, Math.max(-change, target - motion.speed));
    const step = (motion.speed + speed) * 0.5 * dt;
    const yaw = motion.heading + turn * dt * 1.42;
    const mid = (motion.heading + yaw) / 2;
    const start = motion.position;
    const end = { x: start.x + Math.sin(mid) * step, z: start.z + Math.cos(mid) * step };
    const y = drive.sample(end);
    let reason = '';
    if (y === null) reason = UNLOADED;
    else {
      if (step) {
        // A pilot or a resident can already be inside the conservative circular
        // clearance at takeover. Permit only a retreat from such an overlap.
        const obstacles = drive.obstacles.filter(
          (o) =>
            distance(start, o) >= o.radius + TRACKS.radius + TRACKS.clearance ||
            (start.x - o.x) * (end.x - start.x) + (start.z - o.z) * (end.z - start.z) < 0
        );
        if (
          !ground.clearInfrastructure(end, TRACKS.radius) ||
          !segmentClear(start, end, { ...drive, profile: TRACKS, obstacles })
        )
          reason =
            obstacles.some((o) => distance(end, o) < o.radius + TRACKS.radius + TRACKS.clearance) ||
            !ground.clearInfrastructure(end, TRACKS.radius)
              ? OBSTACLE
              : ROUGH;
      }
      if (!reason) {
        const pose = groundPose({ ...end, y }, yaw, drive.sample);
        if (!pose) reason = UNLOADED;
        else if (
          Math.hypot(Math.tan(pose.pitch), Math.tan(pose.roll)) > TRACKS.maxGrade ||
          Math.abs(pose.y - y) > 0.16
        )
          reason = ROUGH;
        else {
          motion.position = { ...end, y: pose.y };
          motion.pitch = pose.pitch;
          motion.roll = pose.roll;
          motion.heading = yaw;
          motion.speed = speed;
        }
      }
    }
    motion.blocked = reason;
    if (reason) {
      motion.speed = 0;
      break;
    }
  }
}

/** The rig plants on the real surface without flattening or filling. Keep the
 * same 2 m footprint, spacing and protected column as an ordinary Terr-C. */
export function deploymentIssue(
  p: WorldPoint,
  ground: DriveGround,
  state: ProductionState,
  plannedQuarry = false
): string {
  if (![p.x, p.y, p.z].every(Number.isFinite)) return UNLOADED;
  if (!ground.clear(p, 2)) return 'Move clear of people, buildings and routes';
  const y = ground.drive.sample(p);
  if (y === null) return UNLOADED;
  if (Math.abs(y - p.y) > 0.16) return ROUGH;
  let gx = 0,
    gz = 0;
  if (plannedQuarry) {
    const sides = [
      { x: p.x + 2, z: p.z },
      { x: p.x - 2, z: p.z },
      { x: p.x, z: p.z + 2 },
      { x: p.x, z: p.z - 2 },
    ].map((q) => ground.drive.sample(q));
    if (sides.some((q) => q === null)) return UNLOADED;
    gx = (sides[0]! - sides[1]!) / 4;
    gz = (sides[2]! - sides[3]!) / 4;
    if (Math.hypot(gx, gz) > TRACKS.maxGrade) return ROUGH;
  }
  for (let i = 0; i < 8; i++) {
    const angle = (i * Math.PI) / 4,
      dx = 2 * Math.sin(angle),
      dz = 2 * Math.cos(angle);
    const h = ground.drive.sample({ x: p.x + dx, z: p.z + dz });
    if (h === null) return UNLOADED;
    if (Math.abs(h - (y + gx * dx + gz * dz)) > (plannedQuarry ? 0.16 : 0.32))
      return plannedQuarry ? 'Find stable ground to deploy' : 'Find flatter ground to deploy';
  }
  if (
    !plannedQuarry &&
    intersectsExcavationSupport(state.excavation, [
      { x: p.x, z: p.z, top: y, bottom: y - 40, radius: 2.7 },
    ])
  )
    return 'Move clear of the excavated ground';
  return '';
}
