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
      load: last ? 1 : 0,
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
export function backhoeGrain(lip: VolumePoint, age: number, seed: number): VolumePoint {
  const t = Math.max(0, Math.min(1, age));
  const floor = 1.1,
    gravity = 3.71;
  const seconds = t * Math.sqrt((2 * Math.max(0, lip.y - floor)) / gravity);
  return {
    x: lip.x + (BACKHOE_HOPPER.x - lip.x + Math.sin(seed * 2.4) * 0.19) * t,
    y: Math.max(floor, lip.y - (gravity * seconds * seconds) / 2),
    z: lip.z + (BACKHOE_HOPPER.z - lip.z + Math.cos(seed * 1.7) * 0.14) * t,
  };
}
