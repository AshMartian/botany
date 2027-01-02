import { Quaternion, Vector3, type Scene } from '@babylonjs/core';

export type AnimationCameraContext = {
  /** Actor focus stays separate from the animated eye and its possible full roll. */
  anchor: Vector3;
  eye: Vector3;
  yaw: number;
};
export type AnimationCameraPose = {
  position: Vector3;
  rotation: Quaternion;
  /** World-space pivot for the ordinary camera obstruction solver. */
  focus: Vector3;
  weight: number;
  /** World-space shoulder clearance added only between blend endpoints. */
  blendArc?: Vector3;
};
export type AnimationCameraTrack = {
  owner: string;
  sample(context: AnimationCameraContext): AnimationCameraPose | undefined;
  /** Work framing may retain the action which owns it; external shots block by default. */
  blocksActions?: boolean;
  priority?: number;
  blendInMs?: number;
  blendOutMs?: number;
  maxDurationMs: number;
};
export type AnimationCameraLease = { release(): void };
type Entry = { id: number; start: number; track: AnimationCameraTrack; pose?: AnimationCameraPose };
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const ease = (n: number) => {
  const t = clamp(n);
  return t * t * (3 - 2 * t);
};
const finite = (v: { asArray(): number[] }) => v.asArray().every(Number.isFinite);
const directors = new WeakMap<Scene, Map<string, AnimationCameraDirector>>();

export function blendAnimationCameraPosition(base: Vector3, shot: AnimationCameraPose) {
  const weight = clamp(shot.weight);
  if (weight === 0) return base.clone();
  if (weight === 1) return shot.position.clone();
  const position = Vector3.Lerp(base, shot.position, weight);
  if (shot.blendArc) position.addInPlace(shot.blendArc.scale(Math.sin(Math.PI * weight)));
  return position;
}

/** Animation-owned, bounded leases; never writes the player's view preference. */
export class AnimationCameraDirector {
  private entries = new Map<number, Entry>();
  private serial = 0;
  private selected?: Entry;
  private returning?: { entry: Entry; start: number };
  private output?: AnimationCameraPose;
  private handoff?: { from: AnimationCameraPose; start: number; blocksActions: boolean };
  constructor(private now = () => performance.now()) {}

  play(track: AnimationCameraTrack): AnimationCameraLease {
    if (!Number.isFinite(track.maxDurationMs) || track.maxDurationMs <= 0)
      throw new Error('Animation camera tracks require a finite lifetime');
    const id = ++this.serial;
    this.entries.set(id, { id, start: this.now(), track });
    return { release: () => this.release(id) };
  }
  private release(id: number) {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    if (this.selected === entry && entry.pose) {
      this.returning = { entry, start: this.now() };
      this.selected = undefined;
    }
  }
  /** An external camera/actor handoff must not revive an old shot. */
  cancel() {
    this.entries.clear();
    this.selected = undefined;
    this.returning = undefined;
    this.output = undefined;
    this.handoff = undefined;
  }
  resolve(context: AnimationCameraContext): AnimationCameraPose | undefined {
    const now = this.now();
    for (const entry of this.entries.values())
      if (now - entry.start >= entry.track.maxDurationMs) this.release(entry.id);
    const entries = [...this.entries.values()].sort(
      (a, b) => (b.track.priority ?? 0) - (a.track.priority ?? 0) || b.id - a.id
    );
    for (const entry of entries) {
      let pose: AnimationCameraPose | undefined;
      try {
        pose = entry.track.sample(context);
      } catch {
        /* Safely release a broken track. */
      }
      if (
        !pose ||
        !(pose.position instanceof Vector3) ||
        !(pose.focus instanceof Vector3) ||
        !(pose.rotation instanceof Quaternion) ||
        !finite(pose.position) ||
        !finite(pose.focus) ||
        !finite(pose.rotation) ||
        (pose.blendArc !== undefined &&
          (!(pose.blendArc instanceof Vector3) || !finite(pose.blendArc))) ||
        pose.rotation.lengthSquared() < 1e-8 ||
        !Number.isFinite(pose.weight)
      ) {
        this.release(entry.id);
        continue;
      }
      const blendIn = entry.track.blendInMs ?? 100;
      const weight = clamp(pose.weight) * (blendIn > 0 ? ease((now - entry.start) / blendIn) : 1);
      const previous = this.selected ?? this.returning?.entry;
      if (previous && previous.id !== entry.id && this.output)
        this.handoff = {
          from: this.output,
          start: now,
          blocksActions: this.handoff?.blocksActions || previous.track.blocksActions !== false,
        };
      this.selected = entry;
      this.returning = undefined;
      let resolved: AnimationCameraPose = {
        position: pose.position.clone(),
        rotation: pose.rotation.clone().normalize(),
        focus: pose.focus.clone(),
        weight,
        blendArc: pose.blendArc?.clone(),
      };
      if (this.handoff) {
        const t = ease((now - this.handoff.start) / 100),
          from = this.handoff.from;
        resolved = {
          position: Vector3.Lerp(from.position, resolved.position, t),
          rotation: Quaternion.Slerp(from.rotation, resolved.rotation, t),
          focus: Vector3.Lerp(from.focus, resolved.focus, t),
          weight: from.weight + (resolved.weight - from.weight) * t,
          blendArc:
            from.blendArc || resolved.blendArc
              ? Vector3.Lerp(
                  from.blendArc ?? Vector3.Zero(),
                  resolved.blendArc ?? Vector3.Zero(),
                  t
                )
              : undefined,
        };
        if (t >= 1) this.handoff = undefined;
      }
      entry.pose = this.output = resolved;
      return this.output;
    }
    const returning = this.returning;
    const returnPose = returning?.entry.pose;
    if (returning && returnPose) {
      const { entry, start } = returning;
      const duration = entry.track.blendOutMs ?? 160;
      const weight = duration > 0 ? 1 - ease((now - start) / duration) : 0;
      if (weight > 0) {
        this.output = { ...returnPose, weight: returnPose.weight * weight };
        return this.output;
      }
    }
    this.selected = undefined;
    this.returning = undefined;
    this.output = undefined;
    this.handoff = undefined;
    return undefined;
  }
  snapshot(includePose = false) {
    const entry = this.selected ?? this.returning?.entry;
    const active = !!this.output && this.output.weight > 0;
    return {
      owner: entry?.track.owner ?? null,
      weight: this.output?.weight ?? 0,
      active,
      blocksActions:
        [...this.entries.values()].some((pending) => pending.track.blocksActions !== false) ||
        !!this.handoff?.blocksActions ||
        (active && entry?.track.blocksActions !== false),
      releasing: !!this.returning,
      pending: this.entries.size,
      pose:
        includePose && this.output
          ? {
              position: this.output.position.asArray(),
              rotation: this.output.rotation.asArray(),
              focus: this.output.focus.asArray(),
              weight: this.output.weight,
              blendArc: this.output.blendArc?.asArray(),
            }
          : null,
    };
  }
}

export function animationCameraDirector(scene: Scene, playerId: string) {
  let players = directors.get(scene);
  if (!players) {
    players = new Map();
    directors.set(scene, players);
    const owned = players;
    scene.onDisposeObservable.addOnce(() => {
      for (const director of owned.values()) director.cancel();
      directors.delete(scene);
    });
  }
  let director = players.get(playerId);
  if (!director) {
    director = new AnimationCameraDirector();
    players.set(playerId, director);
  }
  return director;
}
export function animationCameraSnapshot(scene: Scene, playerId: string, includePose = false) {
  return (
    directors.get(scene)?.get(playerId)?.snapshot(includePose) ?? {
      owner: null,
      weight: 0,
      active: false,
      blocksActions: false,
      releasing: false,
      pending: 0,
      pose: null,
    }
  );
}

/** Show a full-body roll briefly, rather than turning the eye through 360 degrees. */
export function landingRollCamera(
  context: AnimationCameraContext,
  phase: number,
  firstPerson = false
): AnimationCameraPose {
  const t = clamp(phase);
  const yaw = context.yaw - 0.28 + 0.56 * t;
  const pitch = 0.16,
    distance = 2.8;
  const focus = context.anchor.clone();
  return {
    focus,
    position: focus.add(
      new Vector3(
        -Math.sin(yaw) * Math.cos(pitch) * distance,
        Math.sin(pitch) * distance,
        -Math.cos(yaw) * Math.cos(pitch) * distance
      )
    ),
    rotation: Quaternion.RotationYawPitchRoll(yaw, pitch, 0),
    weight: ease(t / 0.16) * ease((1 - t) / 0.24),
    blendArc: firstPerson
      ? new Vector3(Math.cos(context.yaw) * 1.6, 0.4, -Math.sin(context.yaw) * 1.6)
      : undefined,
  };
}
