import { foundationDistance } from '../building/FoundationFootprint';
import { intersectsExcavationSupport } from '../terrain/ExcavationSupport';
import type { ExcavationState } from '../terrain/ExcavationState';
import {
  assessLandingContacts,
  rotateLandingOffset,
  type ContactRequest,
  type LandingContactAssessment,
  type LandingPoint,
} from './LandingContacts';
import { landingFeetFitPad, type LandingPad, type LandingPadReservations } from './LandingPads';

export interface LandingObstacle {
  id?: string;
  x: number;
  z: number;
  radius?: number;
  yaw?: number;
  halfX?: number;
  halfZ?: number;
  bottom?: number;
  top?: number;
}
export interface LandingCandidate {
  position: LandingPoint;
  yaw: number;
  padId?: string;
  distance: number;
  contacts: LandingContactAssessment;
}
export interface LandingSiteRequest {
  waypoint: { x: number; z: number };
  height: ContactRequest['height'];
  obstacles: readonly LandingObstacle[];
  pads?: readonly LandingPad[];
  submerged?(x: number, z: number, y: number): boolean;
  support?: ContactRequest['support'];
  reservations?: LandingPadReservations;
  owner?: string;
  now?: number;
  limits?: ContactRequest['limits'];
  /** Failed candidates are excluded for the current plan generation. */
  rejected?: readonly { x: number; z: number; radius?: number }[];
  searchRadius?: number;
  searchStep?: number;
  padRadius?: number;
  maxCandidates?: number;
}
export interface LandingSiteResolution {
  selected: LandingCandidate | null;
  sampled: number;
  rejected: Record<string, number>;
}
/** Reuse excavation column checks. Coordinates supplied here must already be in
 * the excavation state's registered terrain chart, not geographic addresses. */
export function excavationLandingSupport(
  state: ExcavationState | undefined,
  frame: 'raster' | 'north' | 'south' = 'raster'
): NonNullable<ContactRequest['support']> {
  return (point, radius, depth) =>
    !intersectsExcavationSupport(
      state,
      [{ x: point.x, z: point.z, radius, top: point.y, bottom: point.y - depth }],
      frame
    );
}
function obstacleGap(obstacle: LandingObstacle, x: number, z: number): number {
  if (obstacle.halfX !== undefined && obstacle.halfZ !== undefined)
    return foundationDistance(
      { shape: 'rectangle', width: obstacle.halfX * 2, depth: obstacle.halfZ * 2 },
      x - obstacle.x,
      z - obstacle.z,
      obstacle.yaw ?? 0
    );
  return Math.hypot(x - obstacle.x, z - obstacle.z) - (obstacle.radius ?? 0);
}
/** Validate hull, elevated fins, supporting feet and the full walking corridor.
 * Only the chosen, independently validated pad can be excluded from solids. */
export function landingApproachClear(
  candidate: LandingCandidate,
  r: LandingSiteRequest
): 'ready' | 'obstacle' | 'unloaded' | 'approach' | 'water' {
  const { position: p, yaw } = candidate;
  const envelopes = [
    { x: 0, z: 0, radius: 1.8, bottom: 0.6, top: 9.2 },
    { x: -3.15, z: -0.32, radius: 1.3, bottom: 0.5, top: 4.8 },
    { x: 3.15, z: -0.32, radius: 1.3, bottom: 0.5, top: 4.8 },
    ...[2.2, 3.4, 4.9, 6.8, 8.2].map((z) => ({ x: 0, z, radius: 0.85, bottom: -1, top: 2.6 })),
  ];
  for (const envelope of envelopes) {
    const offset = rotateLandingOffset(envelope.x, envelope.z, yaw),
      x = p.x + offset.x,
      z = p.z + offset.z;
    if (
      r.obstacles.some(
        (obstacle) =>
          !(candidate.padId && obstacle.id === candidate.padId) &&
          (obstacle.top ?? Infinity) > p.y + envelope.bottom &&
          (obstacle.bottom ?? -Infinity) < p.y + envelope.top &&
          obstacleGap(obstacle, x, z) < envelope.radius
      )
    )
      return 'obstacle';
  }
  // Independent fine samples outside the pad: the stair must reach firm ground
  // and the deployed fins must clear slopes rather than intersecting terrain.
  for (const local of [
    { x: -4.1, z: -0.32, clearance: 0.48 },
    { x: 4.1, z: -0.32, clearance: 0.48 },
  ]) {
    const offset = rotateLandingOffset(local.x, local.z, yaw),
      x = p.x + offset.x,
      z = p.z + offset.z;
    const y = r.height(x, z);
    if (y === null || !Number.isFinite(y)) return 'unloaded';
    if (y > p.y + local.clearance) return 'approach';
    if (r.submerged?.(x, z, y)) return 'water';
  }
  let previous: { z: number; y: number } | undefined;
  for (const z of [4.9, 5.8, 6.8, 8.2]) {
    const offset = rotateLandingOffset(0, z, yaw),
      x = p.x + offset.x,
      worldZ = p.z + offset.z;
    const y = r.height(x, worldZ);
    if (y === null || !Number.isFinite(y)) return 'unloaded';
    if (z === 4.9 && y > p.y + 0.07) return 'approach';
    if (previous && Math.abs(y - previous.y) / (z - previous.z) > 0.45) return 'approach';
    if (r.support?.({ x, y, z: worldZ }, 0.65, 0.5) === false) return 'approach';
    if (r.submerged?.(x, worldZ, y)) return 'water';
    previous = { z, y };
  }
  return 'ready';
}
/** Bounded deterministic search: nearby free pads first, then nearest certified
 * terrain. It never changes the user's waypoint or reserves a pad implicitly. */
export function resolveLandingSite(r: LandingSiteRequest): LandingSiteResolution {
  const result: LandingSiteResolution = { selected: null, sampled: 0, rejected: {} };
  const budget = Math.max(1, Math.min(2048, r.maxCandidates ?? 1024));
  if (![r.waypoint.x, r.waypoint.z].every(Number.isFinite)) {
    result.rejected['invalid-target'] = 1;
    return result;
  }
  const reject = (reason: string) => {
    result.rejected[reason] = (result.rejected[reason] ?? 0) + 1;
  };
  const distance = (p: { x: number; z: number }) =>
    Math.hypot(p.x - r.waypoint.x, p.z - r.waypoint.z);
  const excluded = (p: { x: number; z: number }) =>
    r.rejected?.some((q) => Math.hypot(p.x - q.x, p.z - q.z) <= (q.radius ?? 4));
  function assess(x: number, z: number, yaw: number, pad?: LandingPad): LandingCandidate | null {
    if (result.sampled >= budget) {
      reject('search-budget');
      return null;
    }
    result.sampled++;
    if (excluded({ x, z })) {
      reject('previously-failed');
      return null;
    }
    const contacts = assessLandingContacts({
      x,
      z,
      yaw,
      height: r.height,
      support: r.support,
      limits: r.limits,
      ...(pad ? { deckY: pad.y } : {}),
    });
    if (!contacts.safe) {
      reject(contacts.reason);
      return null;
    }
    const candidate: LandingCandidate = {
      position: contacts.position,
      yaw,
      distance: distance({ x, z }),
      contacts,
      ...(pad ? { padId: pad.id } : {}),
    };
    if (r.submerged?.(x, z, contacts.position.y)) {
      reject('water');
      return null;
    }
    const approach = landingApproachClear(candidate, r);
    if (approach !== 'ready') {
      reject(approach);
      return null;
    }
    return candidate;
  }
  const padRadius = Math.max(0, Math.min(256, r.padRadius ?? 96));
  for (const pad of [...(r.pads ?? [])]
    .filter((p) => distance(p) <= padRadius)
    .sort((a, b) => distance(a) - distance(b) || a.id.localeCompare(b.id))) {
    if (
      !pad.available ||
      (r.reservations && !r.reservations.available(pad.id, r.owner ?? '', r.now ?? 0))
    ) {
      reject('occupied-pad');
      continue;
    }
    if (result.sampled >= budget) return result;
    for (const relativeYaw of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      const yaw = (pad.yaw ?? 0) + relativeYaw;
      if (!landingFeetFitPad(yaw)) {
        reject('pad-fit');
        continue;
      }
      const candidate = assess(pad.x, pad.z, yaw, pad);
      if (candidate) {
        result.selected = candidate;
        return result;
      }
    }
  }
  const step = Math.max(4, Math.min(24, r.searchStep ?? 8)),
    radius = Math.max(0, Math.min(128, r.searchRadius ?? 64));
  const offsets = [{ x: 0, z: 0 }];
  for (let ring = step; ring <= radius; ring += step) {
    const count = Math.max(8, Math.ceil((2 * Math.PI * ring) / step));
    for (let i = 0; i < count; i++)
      offsets.push({
        x: Math.cos((i * 2 * Math.PI) / count) * ring,
        z: Math.sin((i * 2 * Math.PI) / count) * ring,
      });
  }
  for (const offset of offsets)
    for (const yaw of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      if (result.sampled >= budget) {
        reject('search-budget');
        return result;
      }
      const candidate = assess(r.waypoint.x + offset.x, r.waypoint.z + offset.z, yaw);
      if (candidate) {
        result.selected = candidate;
        return result;
      }
    }
  return result;
}
