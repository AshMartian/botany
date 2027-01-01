import type { Scene } from '@babylonjs/core';
import { ConstructionTrail } from './ConstructionTrail';
import { ref } from 'vue';
import { distance } from '@/models/building/SitePlan';
import {
  groundRouteSteps,
  groundSegmentSteps,
  segmentClear,
  type GroundEnvironment,
} from '@/models/machines/GroundNavigation';
import type { Point2, WorldPoint } from '@/models/machines/Spatial';
import WorldManager from '@/models/terrain/WorldManager';
import { useAppStore } from '@/stores/appStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { TAP_PROFILE, walkingGround } from './TapNavigation';

interface Site extends Point2 {
  radius: number;
  overlap: boolean;
  outside?: boolean;
}

/** Approach from the nearest side. Try alternate stances before paying for a detour. */
export function runnerPath(
  from: WorldPoint,
  focus: Point2,
  ground: GroundEnvironment,
  site?: Site,
  side?: Point2
) {
  const search = runnerSteps(from, focus, ground, site, side);
  let step = search.next();
  while (!step.done) step = search.next();
  return step.value;
}

function* runnerSteps(
  from: WorldPoint,
  focus: Point2,
  environment: GroundEnvironment,
  site?: Site,
  side?: Point2,
  exact = false
): Generator<void, Point2[]> {
  // Repeated samples are safe to reuse only for this search. Live movement rechecks the ground.
  const samples = new Map<string, number | null>();
  const ground: GroundEnvironment = {
    ...environment,
    sample(p) {
      const key = p.x + ':' + p.z;
      if (!samples.has(key)) samples.set(key, environment.sample(p));
      return samples.get(key)!;
    },
  };
  if (exact) {
    if (!segmentClear(focus, focus, ground)) return [];
    const route = yield* groundRouteSteps(from, { ...focus, y: from.y }, ground, {
      remaining: 240,
    });
    return route.points.slice(1);
  }
  const skirt = site && (site.overlap || distance(site, focus) < site.radius + 1.5);
  const target = skirt ? site : focus;
  // Near the centre, step sideways so the turn handle and label stay clear of Terr-A.
  const angle =
    side && distance(from, target) < 1.3
      ? Math.atan2(side.z, side.x)
      : Math.atan2(from.z - target.z, from.x - target.x);
  const radius = skirt ? site.radius + 0.7 : 1.5;
  const candidates = [];
  for (let i = 0; i < 12; i++) {
    const a = angle + (i % 2 ? -1 : 1) * Math.ceil(i / 2) * (Math.PI / 6);
    const p = { x: target.x + radius * Math.cos(a), z: target.z + radius * Math.sin(a), y: from.y };
    if (i) yield;
    if (!segmentClear(p, p, ground)) continue;
    if (yield* groundSegmentSteps(from, p, ground)) return [p];
    candidates.push(p);
  }
  const budget = { remaining: 120 };
  for (const p of candidates) {
    const route = yield* groundRouteSteps(from, p, ground, budget);
    if (route.status === 'ready') return route.points.slice(1);
    if (budget.remaining <= 0) break;
  }
  return [];
}

/** Owns only the forward input while the construction camera is active.
 * Move remains responsible for acceleration, animation, gravity and collision. */
export class ConstructionRunner {
  readonly clearing = ref(false);
  private observer;
  private focus?: Point2;
  private destination?: Point2;
  private path: Point2[] = [];
  private ground?: GroundEnvironment;
  private refreshAt = 0;
  private previous?: Point2;
  private stalled = 0;
  private blocked?: Point2;
  private driving?: string;
  private manual?: Point2;
  private search?: ReturnType<typeof runnerSteps>;
  private readonly trail: ConstructionTrail;
  private fadeAt = 0;
  readonly status = ref<'idle' | 'planning' | 'walking' | 'blocked' | 'arrived'>('idle');

  constructor(
    private scene: Scene,
    private preview: () => Site | undefined,
    private followPan: () => boolean = () => true
  ) {
    this.trail = new ConstructionTrail(scene);
    this.observer = scene.onBeforeAnimationsObservable.add(() => this.tick(), -1, true);
    window.addEventListener('blur', this.blur);
  }

  private blur = () => {
    this.blocked = this.preview();
    this.cancel();
  };

  pan = (point?: Point2) => {
    if (!point) return this.cancel();
    if (this.manual || this.fadeAt) this.cancel();
    this.focus = this.followPan() ? point : undefined;
    this.blocked = undefined;
  };

  /** Deliberate ground clicks replace even a failed automatic approach. */
  redirect(point: Point2) {
    this.cancel();
    this.blocked = undefined;
    this.manual = { x: point.x, z: point.z };
  }

  private cancel = () => {
    this.search = this.manual = undefined;
    this.fadeAt = 0;
    this.status.value = 'idle';
    this.trail.hide();
    this.focus = this.destination = this.previous = undefined;
    this.ground = undefined;
    this.path = [];
    this.clearing.value = false;
    this.stalled = 0;
    this.stopInput();
  };

  private stopInput() {
    if (this.driving) {
      usePlayerStore().setForward(this.driving, {
        front: false,
        left: false,
        right: false,
        back: false,
        isMoving: false,
        sprint: false,
      });
      this.driving = undefined;
    }
  }

  private tick() {
    const buildings = useBuildingStore();
    const site = this.preview();
    const now = performance.now();
    if (this.fadeAt && now >= this.fadeAt) this.cancel();
    if (!this.followPan()) this.focus = undefined;
    const automatic = site?.overlap || site?.outside ? site : undefined;
    if (!automatic) this.blocked = undefined;
    if (!this.manual && !this.focus && !automatic && !this.driving && !this.search) return;
    const app = useAppStore();
    const id = usePlayerStore().selfPlayerId;
    const foot = id && this.scene.getMeshByName('playerFoot_' + id);
    if (
      !foot ||
      !buildings.worldBuild ||
      buildings.isPlacementPending ||
      buildings.isBuildModeActive ||
      app.menuOpen ||
      app.mapOpen ||
      app.isWorldLoading ||
      document.hidden
    )
      return this.cancel();

    const current = foot.position;
    if (
      !this.manual &&
      automatic &&
      this.blocked &&
      distance(this.blocked, automatic) < 0.3 &&
      !this.focus
    )
      return;
    if (site?.overlap) this.focus = undefined;
    const target = this.manual ?? (site?.overlap ? site : (this.focus ?? automatic));
    if (!target) return this.cancel();
    const origin = WorldManager.getTerrainOrigin();
    const local = (p: Point2) => ({ x: p.x + origin.x, z: p.z + origin.z });
    const from = WorldManager.toTerrain(current);
    const finish = (state: 'blocked' | 'arrived') => {
      const end = state === 'blocked' ? local(target) : { x: from.x, z: from.z };
      this.blocked = automatic && { x: automatic.x, z: automatic.z };
      this.cancel();
      this.status.value = state;
      this.trail.show(from, [end], state);
      this.fadeAt = now + (state === 'blocked' ? 3200 : 650);
    };
    const fail = () => finish('blocked');
    if (distance(target, current) < (this.manual ? 0.24 : target === automatic ? 0 : 2))
      return finish('arrived');
    const clearing = !!site?.overlap;
    const changed =
      !this.destination ||
      distance(this.destination, target) > 0.5 ||
      this.clearing.value !== clearing;
    if (
      !this.ground ||
      (!this.search && now >= this.refreshAt) ||
      this.clearing.value !== clearing ||
      (changed && target === automatic)
    ) {
      this.ground = walkingGround(this.scene, true);
      this.refreshAt = now + 250;
      // A standing operator can already be inside an oversized navigation envelope.
      // Permit outward steps only. The real collider still governs each step.
      const margin = TAP_PROFILE.radius + TAP_PROFILE.clearance;
      this.ground.obstacles = this.ground.obstacles.map((o) => {
        const available = distance(from, o) - margin;
        return !o.box && available > 0 && available < o.radius
          ? { ...o, radius: Math.max(0, available - 1e-5) }
          : o;
      });
      if (site && !site.overlap) {
        this.ground.obstacles = [
          ...this.ground.obstacles,
          {
            id: 'preview',
            ...local(site),
            radius: site.radius - margin,
          },
        ];
      }
      if (changed) {
        const look = clearing && this.scene.activeCamera?.getForwardRay().direction;
        this.search = runnerSteps(
          { x: from.x, y: from.y, z: from.z },
          local(target),
          this.ground,
          site && { ...site, ...local(site) },
          look ? { x: look.z, z: -look.x } : undefined,
          !!this.manual
        );
        this.destination = { ...target };
        this.clearing.value = clearing;
        this.previous = undefined;
        this.stalled = 0;
      }
    }
    if (this.search) {
      // Bound both elapsed time and work even on a coarse clock. A fresh click
      // discards the old frontier instead of waiting for an impossible route.
      const deadline = performance.now() + 2;
      for (let i = 0; i < 32; i++) {
        const result = this.search.next();
        if (result.done) {
          this.search = undefined;
          this.path = result.value;
          if (!this.path.length) return fail();
          break;
        }
        if (performance.now() >= deadline) break;
      }
      if (this.search) {
        this.stopInput();
        this.status.value = 'planning';
        this.trail.show(from, [local(target)], 'planning');
        return;
      }
    }
    if (this.previous && distance(this.previous, current) < 0.003)
      this.stalled += Math.min(100, this.scene.getEngine().getDeltaTime());
    else this.stalled = 0;
    if (this.stalled > 700) return fail();
    this.previous = { x: current.x, z: current.z };
    while (this.path.length && distance(from, this.path[0]) < 0.24) this.path.shift();
    const next = this.path[0];
    if (!next) return finish('arrived');
    const dx = next.x - from.x,
      dz = next.z - from.z;
    const scale = Math.min(1, 0.6 / Math.hypot(dx, dz));
    if (!segmentClear(from, { x: from.x + dx * scale, z: from.z + dz * scale }, this.ground))
      return fail();
    this.status.value = 'walking';
    this.trail.show(from, this.path, 'walking');
    foot.rotation.y = Math.atan2(dx, dz);
    foot.computeWorldMatrix(true);
    this.driving = id;
    usePlayerStore().setForward(id, {
      front: true,
      left: false,
      right: false,
      back: false,
      isMoving: true,
      sprint: false,
    });
  }

  dispose() {
    this.cancel();
    this.trail.dispose();
    window.removeEventListener('blur', this.blur);
    this.scene.onBeforeAnimationsObservable.remove(this.observer);
  }
}
