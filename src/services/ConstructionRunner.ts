import type { Scene } from '@babylonjs/core';
import { ref } from 'vue';
import { distance } from '@/models/building/SitePlan';
import {
  planGroundRoute,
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
}

/** Approach from the nearest side. Try alternate stances before paying for a detour. */
export function runnerPath(
  from: WorldPoint,
  focus: Point2,
  ground: GroundEnvironment,
  site?: Site,
  side?: Point2
) {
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
    if (!segmentClear(p, p, ground)) continue;
    if (segmentClear(from, p, ground)) return [p];
    candidates.push(p);
  }
  const budget = { remaining: 120 };
  for (const p of candidates) {
    const route = planGroundRoute(from, p, ground, budget);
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

  constructor(
    private scene: Scene,
    private preview: () => Site | undefined,
    private followPan: () => boolean = () => true
  ) {
    this.observer = scene.onBeforeAnimationsObservable.add(() => this.tick(), -1, true);
    window.addEventListener('blur', this.blur);
  }

  private blur = () => {
    this.blocked = this.preview();
    this.cancel();
  };

  pan = (point?: Point2) => {
    if (!point) return this.cancel();
    this.focus = this.followPan() ? point : undefined;
    this.blocked = undefined;
  };

  private cancel = () => {
    this.focus = this.destination = this.previous = undefined;
    this.ground = undefined;
    this.path = [];
    this.clearing.value = false;
    this.stalled = 0;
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
  };

  private tick() {
    const buildings = useBuildingStore();
    const site = this.preview();
    // Inspection never resumes a pan started while building. A real preview
    // can still request the existing movement needed to clear its footprint.
    if (!this.followPan()) this.focus = undefined;
    if (!site?.overlap) this.blocked = undefined;
    if (!this.focus && !site?.overlap && !this.driving) return;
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
    if (site?.overlap) {
      if (this.blocked && distance(this.blocked, site) < 0.3) return;
      this.focus = undefined;
    }
    const target = site?.overlap ? site : this.focus;
    if (!target || (!site?.overlap && distance(target, current) < 2)) return this.cancel();
    const now = performance.now();
    const origin = WorldManager.getTerrainOrigin();
    const local = (p: Point2) => ({ x: p.x + origin.x, z: p.z + origin.z });
    const from = WorldManager.toTerrain(current);
    const fail = () => {
      this.blocked = site && { x: site.x, z: site.z };
      this.cancel();
    };
    if (!this.ground || now >= this.refreshAt || this.clearing.value !== !!site?.overlap) {
      this.ground = walkingGround(this.scene);
      this.refreshAt = now + 250;
      // A standing operator can already be inside an oversized navigation envelope.
      // Permit outward steps only. The real collider still governs each step.
      const margin = TAP_PROFILE.radius + TAP_PROFILE.clearance;
      this.ground.obstacles = this.ground.obstacles.map((o) => {
        const available = distance(from, o) - margin;
        return available > 0 && available < o.radius ? { ...o, radius: available } : o;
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
      if (
        !this.destination ||
        distance(this.destination, target) > 0.5 ||
        this.clearing.value !== !!site?.overlap
      ) {
        const look = site?.overlap && this.scene.activeCamera?.getForwardRay().direction;
        this.path = runnerPath(
          { x: from.x, y: from.y, z: from.z },
          local(target),
          this.ground,
          site && { ...site, ...local(site) },
          look ? { x: look.z, z: -look.x } : undefined
        );
        if (!this.path.length) return fail();
        this.destination = target;
        this.clearing.value = !!site?.overlap;
      }
    }
    if (this.previous && distance(this.previous, current) < 0.003)
      this.stalled += Math.min(100, this.scene.getEngine().getDeltaTime());
    else this.stalled = 0;
    if (this.stalled > 700) return fail();
    this.previous = { x: current.x, z: current.z };
    while (this.path.length && distance(from, this.path[0]) < 0.24) this.path.shift();
    const next = this.path[0];
    if (!next) return this.cancel();
    const dx = next.x - from.x,
      dz = next.z - from.z;
    const scale = Math.min(1, 0.6 / Math.hypot(dx, dz));
    if (!segmentClear(from, { x: from.x + dx * scale, z: from.z + dz * scale }, this.ground))
      return fail();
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
    window.removeEventListener('blur', this.blur);
    this.scene.onBeforeAnimationsObservable.remove(this.observer);
  }
}
