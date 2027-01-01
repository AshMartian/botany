import { TransformNode, Vector3 } from '@babylonjs/core';
import { ensureAuger, poseBackhoeContact, type BackhoeRig } from '@/models/building/BackhoeRig';
import { BACKHOE_HOPPER, type BucketMotion } from '@/models/terrain/BackhoeMotion';
import { retractOreRig } from '@/models/building/OreRig';
// Preserve the original (-0.35, +0.60) bearing-to-contact offset after
// moving the bearing outboard, keeping the folded bucket clear of the head.
export const TERR_C_TRAVEL_CONTACT = new Vector3(-1.0, 1.7, 0.45);
/** Fold around the side instead of crossing the turntable axis. A straight
 * contact lerp can hide an almost instantaneous half-turn of the long boom. */
function sideFold(pivot: Vector3, from: Vector3, to: Vector3, fraction: number) {
  if (fraction <= 0) return from.clone();
  if (fraction >= 1) return to.clone();
  const t = fraction * fraction * (3 - 2 * fraction);
  const a = Math.atan2(from.x - pivot.x, from.z - pivot.z);
  let b = Math.atan2(to.x - pivot.x, to.z - pivot.z);
  // The turntable sits left of the fixed front mast. Rear/right work must
  // fold via the rear and outboard left side, not sweep across that mast.
  // atan2's raw rear-to-front difference selects the inboard arc here.
  if (a >= Math.PI / 2 && b < 0) b += 2 * Math.PI;
  const yaw = a + (b - a) * t;
  const r0 = Math.hypot(from.x - pivot.x, from.z - pivot.z);
  const r1 = Math.hypot(to.x - pivot.x, to.z - pivot.z);
  // Keep the folded upper boom outside the front head casing while slewing.
  // The clearance arc joins both contacts with zero radial offset and slope.
  const radius = r0 + (r1 - r0) * t + 0.5 * Math.sin(Math.PI * fraction) ** 2;
  return new Vector3(
    pivot.x + Math.sin(yaw) * radius,
    from.y + (to.y - from.y) * t,
    pivot.z + Math.cos(yaw) * radius
  );
}
type Tool = 'bucket' | 'drill';
/** Presentation only: requests never replace extended hardware. */
export class TerrCToolMotion {
  active: Tool;
  stage: 'working' | 'stowing' | 'deploying' | 'travel' = 'working';
  motion?: BucketMotion;
  receiptVolume = 0;
  receiptPending = false;
  private receiptKey = '';
  acceptReceipt(key: string, volume: number) {
    if (key !== this.receiptKey) {
      this.receiptKey = key;
      this.receiptVolume = volume;
      this.receiptPending = volume > 0;
    }
  }
  get deployment() {
    return this.stage === 'deploying' ? Math.min(1, this.elapsed / 0.6) : 1;
  }
  private loaded = false;
  private elapsed = 0;
  private from = TERR_C_TRAVEL_CONTACT.clone();
  private curl = 1;
  private time: number;
  private rest: Vector3;
  constructor(
    readonly rig: BackhoeRig,
    readonly drive: TransformNode,
    tool: Tool,
    clock: number,
    reconstructedTravel = false,
    readonly stowSeconds = 3
  ) {
    this.active = tool;
    this.time = clock;
    this.rest = drive.position.clone();
    if (reconstructedTravel) this.stage = 'travel';
    if (reconstructedTravel || tool === 'drill') {
      poseBackhoeContact(rig, TERR_C_TRAVEL_CONTACT, 1);
    }
  }
  reclaimCompact(clock: number) {
    this.active = 'bucket';
    this.stage = 'travel';
    this.time = clock;
    this.elapsed = 0;
    this.motion = undefined;
    this.receiptPending = false;
    this.rig.bucket.setEnabled(true);
    poseBackhoeContact(this.rig, TERR_C_TRAVEL_CONTACT, 1);
    this.drive.setEnabled(false);
  }
  synchronize(clock: number) {
    this.time = clock;
  }
  update(
    request: Tool,
    travel: boolean,
    enabled: boolean,
    power: number,
    clock: number,
    seconds: number
  ) {
    const dt = enabled
      ? Math.min(4, Math.max(0, seconds), Math.max(0, clock - this.time)) *
        Math.max(0, Math.min(1, power))
      : 0;
    this.time =
      enabled && power > 0 ? Math.min(clock, this.time + Math.min(4, Math.max(0, seconds))) : clock;
    if ((request !== this.active || travel) && this.stage === 'working') {
      const c = this.rig.root.metadata?.contact ?? this.rig.root.metadata?.target;
      this.from = c ? new Vector3(c.x, c.y, c.z) : TERR_C_TRAVEL_CONTACT.clone();
      this.curl = this.rig.root.metadata?.curl ?? 1;
      this.loaded =
        this.active === 'bucket' &&
        ((this.rig.root.metadata?.bucketLoad ?? 0) > 0.01 || this.receiptPending) &&
        this.receiptVolume > 0;
      this.elapsed = 0;
      this.stage = 'stowing';
    }
    if (this.stage === 'travel' && !travel && dt > 0) {
      this.active = request;
      if (request === 'drill') this.drive.metadata = { ...this.drive.metadata, oreRedeploy: true };
      this.elapsed = 0;
      this.stage = 'deploying';
    }
    if (this.stage === 'deploying' && (request !== this.active || travel)) {
      this.from.copyFrom(TERR_C_TRAVEL_CONTACT);
      this.curl = 1;
      this.elapsed = 0;
      this.stage = 'stowing';
    }
    this.elapsed += dt;
    this.motion = undefined;
    if (this.stage === 'stowing') {
      const t = Math.min(1, this.elapsed / this.stowSeconds);
      if (this.active === 'bucket') {
        const start = this.from;
        const raised = new Vector3(start.x, Math.max(2.8, start.y), start.z);
        const hopper = new Vector3(BACKHOE_HOPPER.x, BACKHOE_HOPPER.y, BACKHOE_HOPPER.z);
        let contact: Vector3,
          curl = 1;
        if (this.loaded && t < 0.5) {
          contact =
            t < 0.15
              ? Vector3.Lerp(start, raised, t / 0.15)
              : Vector3.Lerp(raised, hopper, Math.min(1, (t - 0.15) / 0.2));
          const pour = Math.max(0, Math.min(1, (t - 0.35) / 0.15));
          curl = 1 - pour;
          this.motion = {
            contact,
            curl,
            load: 1 - pour,
            unload: pour,
            stage: pour > 0 ? 'unload' : 'carry',
          };
        } else {
          const source = this.loaded ? hopper : raised;
          const u = this.loaded ? (t - 0.5) / 0.5 : t < 0.35 ? 0 : (t - 0.35) / 0.65;
          contact =
            !this.loaded && t < 0.35
              ? Vector3.Lerp(start, raised, t / 0.35)
              : sideFold(this.rig.root.position, source, TERR_C_TRAVEL_CONTACT, u);
          curl = this.loaded ? Math.max(0, u) : this.curl + (1 - this.curl) * t;
          this.motion = { contact, curl, load: 0, unload: 0, stage: 'return' };
        }
        poseBackhoeContact(this.rig, contact, curl);
      } else {
        if (!retractOreRig(this.drive, t)) this.drive.position.y = this.rest.y + 0.9 * t;
      }
      if (t === 1) {
        this.active = request;
        this.receiptPending = false;
        if (this.active === 'bucket') poseBackhoeContact(this.rig, TERR_C_TRAVEL_CONTACT, 1);
        this.elapsed = 0;
        this.stage = travel ? 'travel' : 'deploying';
        if (!travel && request === 'drill')
          this.drive.metadata = { ...this.drive.metadata, oreRedeploy: true };
      }
    }
    if (this.stage === 'travel') {
      this.drive.position.y = this.rest.y + 0.9;
    }
    if (this.stage === 'deploying') {
      if (this.active === 'drill')
        this.drive.position.y = this.rest.y + 0.9 * (1 - Math.min(1, this.elapsed / 0.6));
      if (this.elapsed >= 0.6) this.stage = 'working';
    }
    if (this.active === 'drill') ensureAuger(this.drive);
    this.rig.root.setEnabled(true);
    this.drive.setEnabled(this.active === 'drill');
    this.rig.root.metadata = {
      ...this.rig.root.metadata,
      ...(this.motion ? { bucketLoad: this.motion.load } : {}),
      toolStage: this.stage,
      activeTool: this.active,
      requestedTool: request,
    };
    return this.stage === 'working' && !travel;
  }
}
