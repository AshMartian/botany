import { localPosition, worldPosition, type Point2, type SpatialSite } from '../machines/Spatial';
import { foundationContains, rotationYaw } from '../building/FoundationFootprint';
import { LANDING_FEET, LANDING_CONTACT_LIMITS, rotateLandingOffset } from './LandingContacts';

export const LANDING_PAD_SUPPORT = Object.freeze({
  radius: 4,
  usableRadius: 3.5,
  deckHeight: 0.3,
  beaconRadius: 3.68,
  beaconHeight: 1.1,
});
export interface LandingPadSite extends SpatialSite {
  id: string;
  blueprintId: string;
  rotation?: { x: number; y: number; z: number; w: number };
}
export interface LandingPad {
  id: string;
  x: number;
  y: number;
  z: number;
  available: boolean;
  yaw?: number;
}
export interface PadActivity {
  flight?: { enabled?: boolean; waiting?: number; elapsed?: number };
  trade?: { enabled?: boolean; escrow?: unknown; phase?: string };
  occupied?: boolean;
  incoming?: boolean;
}
/** Refuse actual incoming/landed cargo and escrowed trades, not merely enabled
 * empty configurations. The caller supplies incoming for committed aid at t=0. */
export function landingPadOccupied(activity: PadActivity = {}): boolean {
  const { flight, trade } = activity;
  return (
    !!activity.occupied ||
    !!activity.incoming ||
    (!!flight?.enabled && (flight.elapsed ?? 0) > 0) ||
    (flight?.waiting ?? 0) > 0 ||
    !!trade?.escrow ||
    trade?.phase === 'flying' ||
    trade?.phase === 'landed'
  );
}
/** Resolve persistent global sites through Spatial; never add origins across a
 * pole or longitude seam. All candidate coordinates are in the active chart. */
export function landingPadsInFrame(
  sites: readonly LandingPadSite[],
  origin: Point2,
  activity: (id: string) => PadActivity = () => ({})
): LandingPad[] {
  return sites
    .filter((site) => site.blueprintId === 'landing_pad_01')
    .map((site) => {
      const p = localPosition(worldPosition(site, origin), origin);
      return {
        id: site.id,
        ...p,
        y: p.y + LANDING_PAD_SUPPORT.deckHeight,
        yaw: rotationYaw(site.rotation),
        available: !landingPadOccupied(activity(site.id)),
      };
    });
}
export function landingFeetFitPad(
  yaw: number,
  footRadius = LANDING_CONTACT_LIMITS.footRadius
): boolean {
  const footprint = {
    shape: 'round' as const,
    width: LANDING_PAD_SUPPORT.usableRadius * 2,
    depth: LANDING_PAD_SUPPORT.usableRadius * 2,
  };
  return LANDING_FEET.every((foot) => {
    const p = rotateLandingOffset(foot.x, foot.z, yaw);
    return foundationContains(footprint, p.x, p.z, 0, -footRadius);
  });
}
export interface LandingPadLease {
  padId: string;
  owner: string;
  expires: number;
}
/** Runtime leases are deliberately independent of cargo ledgers. Bounded by the
 * known pad IDs; callers revalidate occupancy before every acquisition/renewal. */
export class LandingPadReservations {
  private leases = new Map<string, LandingPadLease>();
  private readonly maxEntries: number;
  private readonly leaseMs: number;
  constructor(maxEntries = 128, leaseMs = 30000) {
    this.maxEntries = Number.isFinite(maxEntries)
      ? Math.max(1, Math.min(128, Math.floor(maxEntries)))
      : 128;
    this.leaseMs = Number.isFinite(leaseMs) ? Math.max(1, Math.min(120000, leaseMs)) : 30000;
  }
  private prune(now: number) {
    for (const [id, lease] of this.leases) if (lease.expires <= now) this.leases.delete(id);
  }
  available(padId: string, owner: string, now: number): boolean {
    if (!Number.isFinite(now)) return false;
    this.prune(now);
    return !this.leases.has(padId) || this.leases.get(padId)!.owner === owner;
  }
  acquire(pad: LandingPad, owner: string, now: number): LandingPadLease | null {
    if (!pad.available || !pad.id || !owner || !this.available(pad.id, owner, now)) return null;
    if (!this.leases.has(pad.id) && this.leases.size >= this.maxEntries) return null;
    const lease = { padId: pad.id, owner, expires: now + Math.max(1, this.leaseMs) };
    this.leases.set(pad.id, lease);
    return { ...lease };
  }
  release(owner: string, padId?: string): void {
    for (const [id, lease] of this.leases)
      if (lease.owner === owner && (!padId || padId === id)) this.leases.delete(id);
  }
  snapshot(now: number): LandingPadLease[] {
    this.prune(now);
    return [...this.leases.values()].map((lease) => ({ ...lease }));
  }
}

/** Local admission shared by Pioneer and cargo commands. */
export const pioneerLandingReservations = new LandingPadReservations();
export const isPioneerPadReserved = (id: string, now = Date.now()) =>
  !pioneerLandingReservations.available(id, '', now);

/** Actual supporting feet, including centre offset, must fit the built deck. */
export function landingFeetOnPad(
  position: { x: number; z: number },
  pad: { x: number; z: number },
  yaw: number,
  footRadius = LANDING_CONTACT_LIMITS.footRadius
): boolean {
  if (![position.x, position.z, pad.x, pad.z, yaw, footRadius].every(Number.isFinite)) return false;
  return LANDING_FEET.every((foot) => {
    const offset = rotateLandingOffset(foot.x, foot.z, yaw);
    return (
      Math.hypot(position.x + offset.x - pad.x, position.z + offset.z - pad.z) + footRadius <=
      LANDING_PAD_SUPPORT.usableRadius + 1e-8
    );
  });
}
