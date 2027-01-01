import { useInventoryStore } from '@/stores/inventoryStore';
import { Observer, Scalar, Scene } from '@babylonjs/core';
import { AnimationGroupInterface } from './animation_groups/AnimationGroupInterface';
import Idle from './animation_groups/Idle';
import Walk from './animation_groups/Walk';
import Run from './animation_groups/Run';
import Sprint from './animation_groups/Sprint';
import JumpStart from './animation_groups/JumpStart';
import JumpMiddle from './animation_groups/JumpMiddle';
import JumpFinish from './animation_groups/JumpFinish';
import { usePlayerStore, Player } from '@/stores/playerStore';
import { useSettingsStore } from '@/stores/settingsStore';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import {
  animationCameraDirector,
  landingRollCamera,
  type AnimationCameraLease,
} from '@/models/playerSelf/AnimationCamera';

// An ordinary 5.3 m jump lands near 11.3 m/s. Reserve the shoulder
// roll for true drops, with enough descent to exclude steps or spawn.
const rollThreshold = 13.5;
export const landingRollDurationMs = 820;

// Approximate planted foot speeds in metres/second. All three source clips
// pass through the left leg's forward swing at the start of their cycles.
const gaitSpeed: Record<string, number> = { Walk: 1.25, Run: 2.75, Sprint: 4 };
const actors = new WeakMap<Scene, Map<string, Animation>>();

/** Observation only: current animation policy for capture and agent audits. */
export function animationSnapshot(scene: Scene, playerId: string) {
  return actors.get(scene)?.get(playerId)?.snapshot();
}

export default class Animation {
  private readonly scene = globalThis.scene;
  private readonly settings = useSettingsStore().getSettings;
  private readonly player: Player;
  private readonly groups: AnimationGroupInterface[];
  private readonly observer: Observer<Scene>;
  private current: AnimationGroupInterface;
  private airborneMs = 0;
  private landingMs = 0;
  private groundedOnce = false;
  private impactSpeed = 0;
  private rollMs = 0;
  private lostContactMs = 0;
  private recoveryRate = 1;
  private tookOff = false;
  private descentMs = 0;
  private cameraLease?: AnimationCameraLease;
  get rollPhase() {
    return this.rollMs / landingRollDurationMs;
  }
  get falling() {
    return this.airborneMs < 75 ? 0 : Math.min(1, this.descentMs / 360);
  }

  constructor(playerId: string) {
    const player = usePlayerStore().getPlayer(playerId);
    if (!player) throw Error('Player not found in store');
    this.player = player;
    let players = actors.get(this.scene);
    if (!players) {
      players = new Map();
      actors.set(this.scene, players);
    }
    players.set(playerId, this);
    this.groups = [
      new Idle(playerId),
      new Walk(playerId),
      new Run(playerId),
      new Sprint(playerId),
      new JumpStart(playerId),
      new JumpMiddle(playerId),
      new JumpFinish(playerId),
    ];
    this.current = this.select(0);
    this.current.weight = 1;
    if (this.current.animation) {
      this.current.animation.weight = 1;
      this.current.animation.start(this.current.autoPlayLoop);
    }
    this.observer = this.scene.onBeforeAnimationsObservable.add(() => this.update());
  }

  private select(dt: number) {
    const move = this.player.move;
    let name = move.speedType;
    // A downhill step can briefly outpace the foot rays. Keep the tuck
    // continuous across that gap, but release it for an actual fall or jump.
    this.lostContactMs = move.isFlying && this.rollMs ? this.lostContactMs + dt : 0;
    if ((move.isFlying && (!this.rollMs || this.lostContactMs > 140)) || move.jumpRunning) {
      this.airborneMs += dt;
      this.landingMs = this.rollMs = move.rollSpeed = 0;
      this.tookOff ||= move.jumpRunning;
      this.descentMs = move.jumpRunning ? 0 : this.descentMs + dt;
      this.impactSpeed = move.jumpRunning ? 0 : move.speedGravity * 60;
      if (this.tookOff && this.airborneMs < 145) name = 'JumpStart';
      else if (this.tookOff || this.airborneMs >= 75) name = 'JumpMiddle';
    } else {
      if (this.airborneMs > 0 && this.groundedOnce) {
        this.recoveryRate = useInventoryStore().loadout.armor ? 4 / 3 : 1;
        if (this.impactSpeed >= rollThreshold && this.descentMs >= 350 && this.hasRollSpace()) {
          this.rollMs = 1;
        } else if (this.airborneMs > 300 || this.impactSpeed >= 5) {
          this.landingMs = 345;
        }
      } else {
        dt *= this.recoveryRate;
        this.landingMs = Math.max(0, this.landingMs - dt);
        if (this.rollMs)
          this.rollMs = this.rollMs + dt >= landingRollDurationMs ? 0 : this.rollMs + dt;
      }
      this.groundedOnce = true;
      this.tookOff = false;
      this.airborneMs = this.descentMs = 0;
      move.rollSpeed = this.rollMs ? 4.2 * Math.sin(Math.PI * this.rollPhase) : 0;
      if (this.landingMs || this.rollMs) name = 'JumpFinish';
    }
    return this.groups.find((group) => group.name === name && group.animation) ?? this.groups[0];
  }

  // Sweep the tucked shell (wider than the standing collider) over the
  // recovery path once at touchdown. Use a planted brace in confined spaces.
  private hasRollSpace() {
    const foot = this.scene.getMeshById('playerFoot_' + this.player.id);
    if (!foot) return false;
    const yaw =
      this.scene.getMeshById('characterBody_' + this.player.id)?.rotation.y ?? foot.rotation.y;
    const dx = Math.sin(yaw),
      dz = Math.cos(yaw);
    const { x, y, z } = foot.position;
    const floor = y - foot.getBoundingInfo().boundingBox.extendSizeWorld.y - 0.07;
    const terrain = window.terrainManager;
    const start = terrain?.sampleHeightAtEngine(x, z);
    if (start && Math.abs(start.y - floor) > 0.45) return false;
    let prev = start;
    const distance = 2.25 / this.recoveryRate;
    for (let t = 0.45; t <= distance + 0.5; t += 0.45) {
      const sample = terrain?.sampleHeightAtEngine(x + t * dx, z + t * dz);
      if (prev && (!sample || Math.abs(sample.y - prev.y) > 0.21)) return false;
      prev = sample;
    }
    for (const m of this.scene.meshes) {
      if (!m.checkCollisions || m === foot || m.metadata?.isTerrainChunk || !m.isEnabled())
        continue;
      const { minimumWorld: min, maximumWorld: max } = m.getBoundingInfo().boundingBox;
      if (max.y < floor + 0.06 || min.y > floor + 1.95) continue;
      for (let t = 0; t <= distance + 0.25; t += 0.25) {
        const px = x + t * dx,
          pz = z + t * dz;
        if (px > min.x - 0.83 && px < max.x + 0.83 && pz > min.z - 0.83 && pz < max.z + 0.83)
          return false;
      }
    }
    return true;
  }
  private update() {
    const dt = Scalar.Clamp(this.scene.getEngine().getDeltaTime(), 0, 65);
    const next = this.select(dt);
    if (this.player.id === usePlayerStore().selfPlayerId && this.rollMs && next.animation) {
      if (!this.cameraLease) {
        // Exit around the shoulder instead of blending through the helmet.
        // Keep that path for the whole lease, even if the player changes view.
        const firstPerson = usePlayerCameraStore().mode === 'first-person';
        this.cameraLease = animationCameraDirector(this.scene, this.player.id).play({
          owner: 'landing-roll',
          priority: 50,
          maxDurationMs: 2000,
          blendInMs: 0,
          blendOutMs: 160,
          sample: (context) => landingRollCamera(context, this.rollPhase, firstPerson),
        });
      }
    } else if (this.cameraLease) {
      this.cameraLease.release();
      this.cameraLease = undefined;
    }
    const clip = next.animation;
    if (!clip) return;
    const previous = this.current;
    if (next !== previous) {
      this.current = next;
      if (clip.isPlaying && (next.name === 'JumpStart' || next.name === 'JumpFinish')) {
        clip.goToFrame(clip.from);
      }
      if (!clip.isPlaying) {
        clip.start(next.autoPlayLoop);
        const from = previous.animation;
        if (from && gaitSpeed[previous.name] && gaitSpeed[next.name] && from.to > from.from) {
          const phase = (from.getCurrentFrame() - from.from) / (from.to - from.from);
          clip.goToFrame(clip.from + phase * (clip.to - clip.from));
        }
      }
    }
    const speed = gaitSpeed[next.name];
    if (next.name === 'JumpFinish')
      clip.speedRatio = (this.rollMs ? 0.63 : 1.15) * this.recoveryRate;
    if (speed) clip.speedRatio = Scalar.Clamp((60 * this.player.move.speed) / speed, 0.65, 1.45);

    // Proportionally fade every outgoing clip even if a transition is
    // interrupted. Never leave zero-weight quaternion tracks running.
    if (next.weight === 1) return;
    const step =
      next.name === 'JumpStart'
        ? dt / 85
        : next.name === 'JumpFinish'
          ? dt / 95
          : this.settings.transitionAnimationSpeed * (dt > 0 ? dt * 0.06 : 1);
    const weight = Math.min(1, next.weight + step);
    const remaining = (1 - weight) / (1 - next.weight);
    for (const group of this.groups) {
      if (group === next || !group.weight || !group.animation) continue;
      group.weight *= remaining;
      group.animation.weight = group.weight;
      if (!group.weight) group.animation.stop();
    }
    next.weight = weight;
    clip.weight = weight;
  }

  dispose() {
    this.cameraLease?.release();
    this.cameraLease = undefined;
    const players = actors.get(this.scene);
    if (players?.get(this.player.id) === this) players.delete(this.player.id);
    this.player.move.rollSpeed = 0;
    this.scene.onBeforeAnimationsObservable.remove(this.observer);
    for (const group of this.groups) group.animation?.stop();
  }

  snapshot() {
    return {
      clip: this.current.name,
      rollPhase: this.rollPhase,
      falling: this.falling,
      landingMs: this.landingMs,
    };
  }
}
