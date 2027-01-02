import type { VolumePoint } from './VolumeTypes';

export type BucketStage = 'lift' | 'carry' | 'unload' | 'return' | 'lower' | 'cut';
export interface ScoopContact {
  start: VolumePoint;
  end: VolumePoint;
}
export interface BucketMotion {
  contact: VolumePoint;
  curl: number;
  load: number;
  stage: BucketStage;
  unload: number;
}
export const BACKHOE_HOPPER = { x: 0.15, y: 1.65, z: -1.3 };
const blend = (a: VolumePoint, b: VolumePoint, t: number): VolumePoint => {
  const u = Math.max(0, Math.min(1, t)),
    s = u * u * (3 - 2 * u);
  return { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s, z: a.z + (b.z - a.z) * s };
};
/** Cycle starts with the preceding committed cut. First use carries no invented soil.
 * Contact points are in chassis space; callers supply the actual saved cut, never a guessed previous ordinal. */
export function backhoeMotion(
  phase: number,
  next: ScoopContact,
  last?: ScoopContact
): BucketMotion {
  const p = Math.max(0, Math.min(1, phase));
  // Lift above BOTH workfaces before slewing across intact ground.
  const height = Math.max(2.8, next.start.y + 1.5, (last?.end.y ?? 0) + 1.5);
  const end = last?.end ?? BACKHOE_HOPPER;
  const lifted = { x: end.x, y: height, z: end.z };
  const overHopper = { ...BACKHOE_HOPPER, y: height };
  const overCut = { x: next.start.x, y: height, z: next.start.z };
  if (p < 0.18)
    return {
      contact: blend(last?.end ?? BACKHOE_HOPPER, lifted, p / 0.18),
      curl: 1,
      load: last ? Math.min(1, p / 0.08) : 0,
      stage: 'lift',
      unload: 0,
    };
  if (p < 0.4)
    return {
      contact: blend(lifted, overHopper, (p - 0.18) / 0.22),
      curl: 1,
      load: last ? 1 : 0,
      stage: 'carry',
      unload: 0,
    };
  if (p < 0.52) {
    const t = (p - 0.4) / 0.12;
    return {
      contact: blend(overHopper, BACKHOE_HOPPER, t),
      curl: 1 - t,
      load: last ? 1 - t : 0,
      stage: 'unload',
      unload: last ? t : 0,
    };
  }
  if (p < 0.72) {
    const t = (p - 0.52) / 0.2;
    const contact = blend(BACKHOE_HOPPER, overCut, t);
    contact.y += Math.sin(Math.PI * t) * 0.6;
    return { contact, curl: 0, load: 0, stage: 'return', unload: 0 };
  }
  if (p < 0.84)
    return {
      contact: blend(overCut, next.start, (p - 0.72) / 0.12),
      curl: 0,
      load: 0,
      stage: 'lower',
      unload: 0,
    };
  const t = (p - 0.84) / 0.16;
  return { contact: blend(next.start, next.end, t), curl: t, load: 0, stage: 'cut', unload: 0 };
}

/** A short ballistic shower from the moving lip to the inside of the hopper.
 * Age is normalized flight time; horizontal discharge velocity aims at the bin. */
export function backhoeGrain(
  lip: VolumePoint,
  age: number,
  seed: number,
  gravity: VolumePoint = { x: 0, y: -3.71, z: 0 }
): VolumePoint {
  const t = Math.max(0, Math.min(1, age));
  const target = {
    x: BACKHOE_HOPPER.x + Math.sin(seed * 2.4) * 0.19,
    y: 1.1,
    z: BACKHOE_HOPPER.z + Math.cos(seed * 1.7) * 0.14,
  };
  const g = Math.max(0.001, Math.hypot(gravity.x, gravity.y, gravity.z));
  const drop =
    -(
      (lip.x - target.x) * gravity.x +
      (lip.y - target.y) * gravity.y +
      (lip.z - target.z) * gravity.z
    ) / g;
  const flightSquared = (2 * Math.max(0, drop)) / g;
  const bend = 0.5 * flightSquared * (t * t - t);
  return {
    x: lip.x + (target.x - lip.x) * t + gravity.x * bend,
    y: lip.y + (target.y - lip.y) * t + gravity.y * bend,
    z: lip.z + (target.z - lip.z) * t + gravity.z * bend,
  };
}

/** Bounded Mars-gravity clods from accepted work; no resource authority. */
export function backhoeDebris(cut: ScoopContact, age: number, seed: number): VolumePoint {
  const t = Math.max(0, Math.min(1, age)) * 0.65;
  const u = (Math.sin(seed * 7.1) + 1) / 2;
  const radius = 0.05 + (seed % 5) * 0.035;
  return {
    x: cut.end.x + (cut.start.x - cut.end.x) * u + Math.sin(seed * 2.4) * radius * (1 + t),
    y: cut.end.y + 0.035 + Math.max(0, (0.35 + u * 0.6) * t - (3.71 * t * t) / 2),
    z: cut.end.z + (cut.start.z - cut.end.z) * u + Math.cos(seed * 1.7) * radius * (1 + t),
  };
}
