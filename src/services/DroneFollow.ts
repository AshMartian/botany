import { type AbstractMesh, type Observer, type Scene } from '@babylonjs/core';
import { usePlayerStore, type Forward } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import { usePerformanceStore } from '@/stores/performanceStore';
import {
  planGroundRoute,
  segmentClear,
  type GroundEnvironment,
  type GroundObstacle,
} from '@/models/machines/GroundNavigation';
import type { Point2 } from '@/models/machines/Spatial';

export interface DroneFollowInput {
  focus: Point2;
  reach: number;
  enabled: boolean;
  userAdjusted: boolean;
  paused?: boolean;
}
export interface DroneFollowStatus {
  state: 'idle' | 'following' | 'blocked' | 'paused';
  message: string;
  remaining: number;
}
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.z - b.z);
export const droneFollowBudget = (low: boolean) => ({
  nodes: low ? 80 : 250,
  samples: low ? 384 : 1536,
  colliders: low ? 128 : 256,
  travel: low ? 12 : 20,
  milliseconds: low ? 2.5 : 3,
});
class RouteBudgetReached extends Error {
  constructor(readonly reason: 'capacity' | 'deadline' = 'capacity') {
    super('Walking route budget reached');
  }
}
const stopped = (): Forward => ({
  front: false,
  back: false,
  left: false,
  right: false,
  sprint: false,
  walk: true,
  isMoving: false,
});
const same = (a: Forward, b: Forward) =>
  ['front', 'back', 'left', 'right', 'sprint', 'walk'].every(
    (k) => a[k as keyof Forward] === b[k as keyof Forward]
  );

/** Steering only: the ordinary player Move owns collision, gravity and all position changes. */
export class DroneFollow {
  private input?: DroneFollowInput;
  private value: DroneFollowStatus = { state: 'idle', message: '', remaining: 0 };
  private observer: Observer<Scene>;
  private sceneDisposeObserver: Observer<Scene>;
  private command?: Forward;
  private playerId?: string;
  private body?: AbstractMesh;
  private path: Point2[] = [];
  private environment?: GroundEnvironment;
  private plannedAt = -Infinity;
  private updatedAt = -Infinity;
  private progressAt = 0;
  private progress?: Point2;
  private latched = false;
  private latchFocus?: Point2;
  private disposed = false;
  private deadlineRetries = 0;
  private retryAt = 0;
  private listeners = new AbortController();
  private diagnostic = {
    plans: 0,
    samples: 0,
    meshes: 0,
    exhausted: false,
    cpuMs: 0,
    sampleLimit: 0,
    nodeLimit: 0,
  };
  get diagnostics() {
    return { ...this.diagnostic, deadlineRetries: this.deadlineRetries, retryAt: this.retryAt };
  }

  constructor(private readonly scene: Scene) {
    this.observer = scene.onBeforeAnimationsObservable.add(() => this.tick());
    window.addEventListener('blur', this.cancel, { signal: this.listeners.signal });
    document.addEventListener(
      'visibilitychange',
      () => {
        if (document.hidden) this.cancel();
      },
      { signal: this.listeners.signal }
    );
    this.sceneDisposeObserver = scene.onDisposeObservable.addOnce(() => this.dispose());
  }
  get status(): DroneFollowStatus {
    return { ...this.value };
  }
  update(input: DroneFollowInput): DroneFollowStatus {
    if (this.disposed) return this.status;
    if (
      !input.enabled ||
      !input.userAdjusted ||
      !this.input ||
      distance(input.focus, this.latchFocus ?? this.input.focus) > 0.5
    ) {
      this.latched = false;
      this.latchFocus = undefined;
      this.progress = undefined;
      this.deadlineRetries = 0;
      this.retryAt = 0;
      if (!this.input) this.plannedAt = -Infinity;
    }
    this.input = { ...input, focus: { ...input.focus } };
    this.updatedAt = performance.now();
    if (!input.enabled || !input.userAdjusted || input.paused)
      this.halt(input.paused ? 'paused' : 'idle', input.paused ? 'Robot following paused.' : '');
    return this.status;
  }
  stop(message = 'Robot following stopped.'): void {
    this.latched = true;
    this.latchFocus = this.input && { ...this.input.focus };
    this.halt('paused', message);
  }
  private cancel = () => this.stop('Robot following paused. Move the camera to resume.');
  private release(): void {
    const store = usePlayerStore();
    const player = this.playerId && store.getPlayer(this.playerId);
    // Never erase a command supplied by the normal controls after our last tick.
    if (player && this.command && same(player.move.forward, this.command))
      store.setForward(player.id, stopped());
    this.command = undefined;
  }
  private halt(state: DroneFollowStatus['state'], message: string): void {
    this.release();
    this.path = [];
    this.environment = undefined;
    this.value = { state, message, remaining: 0 };
  }
  private block(message: string): void {
    this.latched = true;
    this.latchFocus = this.input && { ...this.input.focus };
    this.halt('blocked', message);
  }
  private ground(
    body: AbstractMesh,
    guard: () => void,
    colliderLimit: number
  ): GroundEnvironment | null {
    if (this.scene.meshes.length > 20000) return null;
    const obstacles: GroundObstacle[] = [];
    const start = body.position;
    const terrain = window.terrainManager;
    if (!terrain) return null;
    for (const mesh of this.scene.meshes) {
      guard();
      this.diagnostic.meshes++;
      if (
        mesh === body ||
        !mesh.checkCollisions ||
        !mesh.isEnabled() ||
        mesh.isDisposed() ||
        mesh.metadata?.isTerrainChunk ||
        mesh.metadata?.terrainChunk ||
        mesh.name.startsWith('terrain_chunk_')
      )
        continue;
      mesh.computeWorldMatrix(true);
      const box = mesh.getBoundingInfo().boundingBox;
      if (box.maximumWorld.y < start.y - 1 || box.minimumWorld.y > start.y + 1.8) continue;
      const radius = Math.hypot(box.extendSizeWorld.x, box.extendSizeWorld.z);
      if (distance(box.centerWorld, start) > 48 + radius) continue;
      obstacles.push({ id: mesh.id, x: box.centerWorld.x, z: box.centerWorld.z, radius });
      if (obstacles.length > colliderLimit) throw new RouteBudgetReached();
    }
    // CSG regions remain conservative obstacles. Do not trust a retained heightfield over a cave.
    const sample = (point: Point2): number | null => {
      const center = terrain.sampleHeightAtEngine(point.x, point.z)?.y;
      if (center === undefined || !Number.isFinite(center)) return null;
      for (const [dx, dz] of [
        [0.36, 0],
        [-0.36, 0],
        [0, 0.36],
        [0, -0.36],
      ]) {
        const y = terrain.sampleHeightAtEngine(point.x + dx, point.z + dz)?.y;
        if (y === undefined || !Number.isFinite(y) || Math.abs(y - center) > 0.24) return null;
      }
      return center;
    };
    return {
      sample,
      obstacles,
      profile: { radius: 0.36, clearance: 0.15, speed: 1.25, maxGrade: 0.35 },
      bounds: { center: { x: start.x, z: start.z }, radius: 48 },
    };
  }
  private plan(body: AbstractMesh, input: DroneFollowInput, now: number): boolean {
    const limits = droneFollowBudget(
      useAppStore().isMobile || usePerformanceStore().quality === 'low'
    );
    const start = performance.now();
    const guard = () => {
      if (performance.now() - start >= limits.milliseconds)
        throw new RouteBudgetReached('deadline');
    };
    this.diagnostic = {
      plans: this.diagnostic.plans + 1,
      samples: 0,
      meshes: 0,
      exhausted: false,
      cpuMs: 0,
      sampleLimit: limits.samples,
      nodeLimit: limits.nodes,
    };
    try {
      return this.planRoute(body, input, now, limits, guard);
    } catch (error) {
      if (!(error instanceof RouteBudgetReached)) throw error;
      this.diagnostic.exhausted = true;
      if (error.reason === 'deadline' && this.deadlineRetries < 3) {
        this.deadlineRetries++;
        this.retryAt = performance.now() + this.deadlineRetries * 1000;
        this.progress = undefined;
        this.halt('blocked', 'Walking route budget reached. Robot stopped; retrying a safe plan.');
      } else this.block('Walking route budget reached. Robot stopped; move the camera closer.');
      return false;
    } finally {
      this.diagnostic.cpuMs = Math.max(0, performance.now() - start);
    }
  }
  private planRoute(
    body: AbstractMesh,
    input: DroneFollowInput,
    now: number,
    limits: ReturnType<typeof droneFollowBudget>,
    guard: () => void
  ): boolean {
    this.environment = this.ground(body, guard, limits.colliders) ?? undefined;
    this.plannedAt = now;
    if (!this.environment) {
      this.block('Cannot verify a safe loaded walking route.');
      return false;
    }
    const p = body.position;
    const d = distance(p, input.focus);
    const travel = Math.min(limits.travel, Math.max(0, d - Math.max(1, input.reach - 1.5)));
    const goal = {
      x: p.x + ((input.focus.x - p.x) * travel) / d,
      z: p.z + ((input.focus.z - p.z) * travel) / d,
    };
    const budget = { remaining: limits.nodes };
    // Bound source sampling independently of A* nodes; cache only during this synchronous plan.
    const samples = new Map<string, number | null>();
    const source = this.environment;
    const planning = {
      ...source,
      sample: (point: Point2) => {
        const key = `${point.x.toFixed(4)}:${point.z.toFixed(4)}`;
        if (samples.has(key)) return samples.get(key) ?? null;
        guard();
        if (samples.size >= limits.samples) throw new RouteBudgetReached();
        this.diagnostic.samples++;
        const y = source.sample(point);
        samples.set(key, y);
        return y;
      },
    };
    let unloaded = false;
    for (const [dx, dz] of [
      [0, 0],
      [2, 0],
      [-2, 0],
      [0, 2],
      [0, -2],
      [3, 3],
      [-3, 3],
      [3, -3],
      [-3, -3],
    ]) {
      const target = { x: goal.x + dx, z: goal.z + dz, y: p.y };
      // A side step must still reduce distance to the camera, not create aimless wandering.
      if (distance(target, input.focus) > d - 0.5) continue;
      const route = planGroundRoute({ x: p.x, y: p.y, z: p.z }, target, planning, budget);
      if (route.status === 'ready') {
        this.path = route.points.slice(1);
        return true;
      }
      unloaded ||= route.status === 'unloaded';
      if (budget.remaining <= 0) break;
    }
    if (budget.remaining <= 0) throw new RouteBudgetReached();
    this.block(
      unloaded
        ? 'Terrain ahead is not safely loaded. Robot stopped.'
        : 'No safe walking route. Move the camera closer or around the obstruction.'
    );
    return false;
  }
  private tick(): void {
    if (this.disposed) return;
    const input = this.input;
    if (!input || !input.enabled || !input.userAdjusted || input.paused || this.latched) return;
    const now = performance.now();
    const app = useAppStore();
    if (
      this.scene.isDisposed ||
      globalThis.scene !== this.scene ||
      this.scene.activeCamera?.name !== 'construction-view' ||
      app.isWorldLoading ||
      !app.isPlayerSpawned ||
      app.mapOpen ||
      app.menuOpen ||
      document.hidden ||
      now - this.updatedAt > 2000
    ) {
      this.stop('Robot following paused.');
      return;
    }
    if (now < this.retryAt) return;
    this.retryAt = 0;
    const store = usePlayerStore();
    const player = store.selfPlayer;
    const body = player && this.scene.getMeshById('playerFoot_' + player.id);
    if (
      !body ||
      !player ||
      body.isDisposed() ||
      !body.isEnabled() ||
      ![
        input.focus.x,
        input.focus.z,
        input.reach,
        body.position.x,
        body.position.y,
        body.position.z,
      ].every(Number.isFinite) ||
      input.reach < 1
    ) {
      this.block('Robot or destination is unavailable.');
      return;
    }
    if (this.body && (this.body !== body || this.playerId !== player.id)) {
      this.stop('Robot changed. Move the camera to resume.');
      return;
    }
    this.body = body;
    this.playerId = player.id;
    if (
      (this.command && !same(player.move.forward, this.command)) ||
      (!this.command && player.move.forward.isMoving) ||
      player.move.jump ||
      player.move.jumpRunning
    ) {
      this.stop('Manual robot control took over.');
      return;
    }
    const remaining = distance(body.position, input.focus);
    if (remaining <= input.reach - (this.value.state === 'following' ? 0.75 : -0.75)) {
      this.halt('idle', 'Camera target is within robot reach.');
      this.progress = undefined;
      return;
    }
    if (player.move.isFlying) {
      this.block('Robot must be grounded before following.');
      return;
    }
    if (!this.progress || distance(this.progress, body.position) > 0.12) {
      this.progress = { x: body.position.x, z: body.position.z };
      this.progressAt = now;
    } else if (now - this.progressAt > 2500) {
      this.block('Walking is obstructed. Robot stopped.');
      return;
    }
    if (!this.path.length || now - this.plannedAt > 750) if (!this.plan(body, input, now)) return;
    while (this.path.length > 1 && distance(body.position, this.path[0]) < 0.45) this.path.shift();
    const next = this.path[0];
    if (!next || !this.environment) return;
    const d = distance(body.position, next);
    if (d < 0.2) {
      this.path.shift();
      return;
    }
    const ahead = {
      x: body.position.x + (next.x - body.position.x) * Math.min(1, 0.65 / d),
      z: body.position.z + (next.z - body.position.z) * Math.min(1, 0.65 / d),
    };
    if (!segmentClear(body.position, ahead, this.environment)) {
      this.block('Unsafe ground or obstruction ahead. Robot stopped.');
      return;
    }
    const yaw = Math.atan2(next.x - body.position.x, next.z - body.position.z);
    const turn = Math.atan2(Math.sin(yaw - body.rotation.y), Math.cos(yaw - body.rotation.y));
    const dt = Math.min(0.05, Math.max(0, this.scene.getEngine().getDeltaTime() / 1000));
    const rotation = Math.max(-dt * 2.5, Math.min(dt * 2.5, turn));
    store.setRotate(player.id, 0, rotation / Math.max(0.001, globalThis.average || 1));
    const walking = Math.abs(turn) < 0.35;
    const heading = {
      x: body.position.x + Math.sin(body.rotation.y) * 0.65,
      z: body.position.z + Math.cos(body.rotation.y) * 0.65,
    };
    if (walking && !segmentClear(body.position, heading, this.environment)) {
      this.block('Unsafe ground along the robot heading. Robot stopped.');
      return;
    }
    const command = { ...stopped(), front: walking, isMoving: walking };
    store.setForward(player.id, command);
    this.command = { ...command };
    this.value = {
      state: 'following',
      message: 'Robot walking toward camera work area.',
      remaining: Math.max(0, remaining - input.reach),
    };
  }
  dispose(): void {
    if (this.disposed) return;
    this.halt('idle', '');
    this.disposed = true;
    this.observer.remove();
    this.sceneDisposeObserver.remove();
    this.listeners.abort();
    this.input = undefined;
    this.body = undefined;
  }
}
