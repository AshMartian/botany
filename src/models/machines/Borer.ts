import { claimOre, ORE_VOLUME_PER_UNIT, type OreDeposit } from '../terrain/UndergroundOre';
import type { WorldPoint } from './Spatial';
import type { ProductionState } from './Production';

export const BORE_TRAINING = 3;
export const BORE_STEP = 1.5;
export const BORE_RADIUS = 2.55;
export const BORE_HEIGHT = 2.16;
export const BORE_LIMIT = 64;
export const BORE_RANGE = BORE_STEP * BORE_LIMIT;
/** Streaming misses are temporary. Keep the guidance order through a trip away. */
export class BoreTerrainUnavailable extends Error {}
export const BORE_HOLD = 12;
const DEG = Math.PI / 180;
const limit = (n: number, max: number) => Math.max(-max, Math.min(max, n));
export const wrapHeading = (n: number) => ((n % 360) + 360) % 360;
// Engine yaw is measured from +Z (south on the raster atlas).
// This reflection converts both to and from clockwise compass bearings.
export const atlasBearing = (angle: number) => wrapHeading(180 - angle);
export const bearingDelta = (from: number, to: number) => wrapHeading(to - from + 180) - 180;
export const forward = (heading: number, pitch: number) => ({
  x: Math.sin(heading * DEG) * Math.cos(pitch * DEG),
  y: Math.sin(pitch * DEG),
  z: Math.cos(heading * DEG) * Math.cos(pitch * DEG),
});
export interface BorerState {
  /** Track contact points from the surface portal to the cutting face. */
  trail: WorldPoint[];
  heading: number;
  pitch: number;
  auto: boolean;
  advancing: boolean;
  cutting?: boolean;
  targetId?: string;
  truckId?: string;
  stock: Record<string, number>;
  pending: string[];
  status: string;
  delivered: number;
  driven: number;
  extracted: number;
  progress: number;
  strokes: number;
}
export interface BoreCommand {
  heading: number;
  pitch: number;
  throttle: -1 | 0 | 1;
}
export type BoreCut = (from: WorldPoint, to: WorldPoint, dir: WorldPoint) => string[];
export function newBorer(start: WorldPoint, heading: number, targetId?: string): BorerState {
  return {
    trail: [{ x: start.x, y: start.y, z: start.z }],
    heading: wrapHeading(heading),
    pitch: 0,
    auto: false,
    advancing: false,
    targetId,
    stock: {},
    pending: [],
    status: 'At entrance · ready to drive',
    delivered: 0,
    driven: 0,
    extracted: 0,
    progress: 0,
    strokes: 0,
  };
}
export function boreLoad(b: BorerState) {
  return Object.values(b.stock).reduce((a, c) => a + c, 0);
}
const count = (v: number) => Number.isSafeInteger(v) && v >= 0;
const validId = (v: string) =>
  typeof v === 'string' &&
  v.length > 0 &&
  v.length <= 256 &&
  !['__proto__', 'constructor', 'prototype'].includes(v);
export function validBorer(b: BorerState) {
  if (
    !b ||
    !Array.isArray(b.trail) ||
    !b.trail.length ||
    b.trail.length > BORE_LIMIT + 1 ||
    !Number.isFinite(b.heading) ||
    b.heading < 0 ||
    b.heading >= 360 ||
    !Number.isFinite(b.pitch) ||
    Math.abs(b.pitch) > 30 ||
    typeof b.auto !== 'boolean' ||
    typeof b.advancing !== 'boolean' ||
    (b.cutting !== undefined && typeof b.cutting !== 'boolean') ||
    typeof b.status !== 'string' ||
    b.status.length > 512 ||
    !Number.isFinite(b.progress) ||
    b.progress < 0 ||
    b.progress > 1 ||
    ![b.strokes, b.driven, b.delivered, b.extracted].every(count) ||
    b.delivered > b.extracted ||
    b.driven > b.strokes ||
    b.trail.length > b.strokes + 1 ||
    !b.stock ||
    typeof b.stock !== 'object' ||
    Array.isArray(b.stock) ||
    !Object.entries(b.stock).every(
      ([id, n]) => ['iron_ore', 'silica_ore'].includes(id) && count(n)
    ) ||
    boreLoad(b) > BORE_HOLD ||
    boreLoad(b) + b.delivered > b.extracted ||
    !Array.isArray(b.pending) ||
    b.pending.length > 32 ||
    !b.pending.every(validId) ||
    (b.targetId !== undefined && !validId(b.targetId)) ||
    (b.truckId !== undefined && !validId(b.truckId))
  )
    return false;
  return b.trail.every((p, i) => {
    if (!p || ![p.x, p.y, p.z].every((v) => Number.isFinite(v) && Math.abs(v) < 1e9)) return false;
    const prev = b.trail[i - 1];
    return (
      i === 0 ||
      (Math.abs(Math.hypot(prev.x - p.x, prev.y - p.y, prev.z - p.z) - BORE_STEP) < 1e-5 &&
        Math.abs(prev.y - p.y) <= BORE_STEP * 0.5 + 1e-5)
    );
  });
}
export function directionTo(from: WorldPoint, to: WorldPoint) {
  const dx = to.x - from.x,
    dz = to.z - from.z,
    dy = to.y - from.y;
  const horizontal = Math.hypot(dx, dz);
  return {
    heading: wrapHeading(Math.atan2(dx, dz) / DEG),
    pitch: Math.atan2(dy, horizontal) / DEG,
    distance: Math.hypot(horizontal, dy),
    horizontal,
  };
}
export function aimForStroke(b: BorerState, aim: Pick<BoreCommand, 'pitch' | 'heading'>) {
  const previous = b.trail.at(-2);
  const last = previous ? directionTo(previous, b.trail[b.trail.length - 1]) : undefined;
  // Limit articulation to corners a following truck can traverse.
  const heading = last
    ? wrapHeading(last.heading + limit(bearingDelta(last.heading, aim.heading), 14))
    : wrapHeading(aim.heading);
  const pitch = limit(last ? last.pitch + limit(aim.pitch - last.pitch, 10) : aim.pitch, 30);
  return { heading, pitch };
}
export function veinAim(from: WorldPoint, target: OreDeposit) {
  return directionTo({ ...from, y: from.y + BORE_HEIGHT }, target.center);
}
function collect(b: BorerState, state: ProductionState) {
  const ore = state.ore;
  if (!ore) return;
  b.pending = b.pending.filter((id) => {
    const d = ore.deposits[id];
    if (!d) return false;
    const n = claimOre(ore, id, BORE_HOLD - boreLoad(b));
    if (n) {
      b.stock[d.itemId] = (b.stock[d.itemId] ?? 0) + n;
      b.extracted += n;
    }
    return d.spent < d.capacity && (ore.loose[id] ?? 0) >= ORE_VOLUME_PER_UNIT;
  });
}
/** One powered transaction. Commit a cut before the tracks move. */
export function advanceBorer(
  state: ProductionState,
  id: string,
  b: BorerState,
  efficiency: number,
  command: BoreCommand | undefined,
  cut: BoreCut
) {
  b.advancing = false;
  b.cutting = false;
  if (!Number.isFinite(efficiency) || efficiency <= 0) {
    b.status = 'Paused · power the Terr-C dock';
    return false;
  }
  const current = b.trail[b.trail.length - 1];
  const target = b.targetId ? state.ore?.deposits[b.targetId] : undefined;
  const prev = b.trail[b.trail.length - 2];
  const last = prev ? directionTo(prev, current) : undefined;
  const stop = (status: string) => {
    b.auto = false;
    b.status = status;
    b.progress = 0;
    return false;
  };
  if (command?.throttle) b.auto = false;
  const reversing = command?.throttle === -1;
  collect(b, state);
  if (b.auto && (!target || target.spent >= target.capacity))
    return stop(target ? 'Vein exhausted · choose a new target' : 'Select a surveyed vein');
  if (!b.auto && !command?.throttle) {
    b.progress = 0;
    if (
      b.status.startsWith('Driving') ||
      b.status.startsWith('Reversing') ||
      b.status.startsWith('Paused') ||
      b.status.startsWith('Charging') ||
      (b.status.startsWith('Ore hold full') && boreLoad(b) < BORE_HOLD)
    )
      b.status = 'Parked';
    return false;
  }
  if (reversing) {
    if (!last) return stop('At entrance · select forward to drill');
    if (Object.values(state.units).some((u) => u.motion?.bore?.sourceId === id))
      return stop('Wait for Terr-D to clear the tunnel');
  } else {
    if (boreLoad(b) >= BORE_HOLD) {
      b.status = b.truckId
        ? 'Ore hold full · waiting for Terr-D'
        : 'Ore hold full · Esc to assign Terr-D or S to return';
      return false;
    }
    if (b.trail.length > BORE_LIMIT) return stop('96 m cable limit · reverse toward entrance');
  }
  b.progress += Math.min(1, efficiency);
  if (b.progress + 1e-9 < 1) {
    b.status = 'Charging cutter';
    return false;
  }
  b.progress = Math.max(0, b.progress - 1);
  if (reversing) {
    b.trail.pop();
    const tail = b.trail[b.trail.length - 2];
    const back = tail ? directionTo(tail, prev) : last;
    if (back) {
      b.heading = back.heading;
      b.pitch = limit(back.pitch, 30);
    }
    b.status = tail ? 'Reversing along tunnel' : 'At entrance · ready to drive';
    return true;
  }
  const aim = b.auto && target ? veinAim(current, target) : command;
  if (!aim) return stop('Parked');
  if ('distance' in aim) {
    if (aim.distance < 1.2) return stop('Reached vein center · choose another heading');
    if (last && Math.abs(bearingDelta(last.heading, aim.heading)) > 100)
      return stop('Vein behind cutter · reverse to realign');
  }
  const { heading, pitch } = aimForStroke(b, aim);
  const previousVolume = state.excavation?.removedVolume ?? 0;
  const dir = forward(heading, pitch);
  const next = {
    x: current.x + BORE_STEP * dir.x,
    y: current.y + BORE_STEP * dir.y,
    z: current.z + BORE_STEP * dir.z,
  };
  if (b.trail.slice(0, -5).some((p) => directionTo(p, next).distance < 5))
    return stop('Turning into your own tunnel · straighten or reverse');
  let touched: string[];
  try {
    touched = cut(current, next, dir);
  } catch (e) {
    if (e instanceof BoreTerrainUnavailable) {
      b.status = e.message;
      return false;
    }
    return stop(e instanceof Error ? e.message : 'Cut blocked');
  }
  b.trail.push(next);
  b.heading = heading;
  b.pitch = pitch;
  b.strokes++;
  b.advancing = true;
  b.cutting = (state.excavation?.removedVolume ?? 0) > previousVolume;
  if (!b.auto) b.driven++;
  b.pending = [...new Set([...b.pending, ...touched])];
  collect(b, state);
  if (b.auto && target && state.ore?.deposits[target.id]?.spent === target.capacity) {
    b.auto = false;
    b.advancing = false;
    b.status = 'Vein exhausted · awaiting haulage';
  } else b.status = b.auto ? 'Guided drilling' : 'Driving · manual control';
  return true;
}
