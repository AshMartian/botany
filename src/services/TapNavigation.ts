import { interiorTarget, isRoomMesh } from './InteriorTarget';
import { isPlayerViewMesh } from '@/models/scene/ViewRay';
import { localGround } from '@/models/machines/GroundNavigation';
import {
  Color3,
  MeshBuilder,
  Vector3,
  type AbstractMesh,
  type LinesMesh,
  type Node,
  type PickingInfo,
  type Scene,
} from '@babylonjs/core';
import { reactive } from 'vue';
import {
  planGroundRoute,
  planDockRoute,
  segmentClear,
  type GroundEnvironment,
  type GroundRoute,
} from '@/models/machines/GroundNavigation';
import { usePlayerStore, type Forward } from '@/stores/playerStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { collectionMotion } from '@/models/common/character/ActionMotion';
import { useBuildingStore } from '@/stores/buildingStore';
import { useMachineStore } from '@/stores/machineStore';
import { isGameplayInputBlocked } from '@/models/playerSelf/ControllerJoystick';
import WorldManager from '@/models/terrain/WorldManager';
import { sceneGroundNavigation } from './RoverService';
import { obstacles } from './DistrictObstacles';
import { useProductionStore } from '@/stores/productionStore';
import { crosshairService, isTapPickup } from './CrosshairService';

type Point = { x: number; y: number; z: number };
export interface TapTarget {
  point: Point;
  buildingId?: string;
  blueprintId?: string;
  mesh?: AbstractMesh;
  hit?: PickingInfo;
}
export function walkingGround(scene: Scene, preciseBuildings = false): GroundEnvironment {
  const env = localGround(sceneGroundNavigation(scene).ground);
  const origin = WorldManager.getTerrainOrigin();
  const foot = scene.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
  const units = preciseBuildings ? useProductionStore().data.units : undefined;
  const boxes = obstacles(
    useBuildingStore().placedBuildings,
    [],
    undefined,
    units ? (id) => units[id]?.expanded ?? false : undefined
  );
  return {
    ...env,
    profile: TAP_PROFILE,
    roads: undefined,
    obstacles: [
      ...env.obstacles.filter((o) => o.id !== 'player'),
      ...boxes
        .filter((b) => !foot || b.bottom < foot.position.y + 1.8)
        .map((b) => ({
          id: b.id,
          x: b.x + origin.x,
          z: b.z + origin.z,
          radius: Math.hypot(b.halfX, b.halfZ),
          box: preciseBuildings ? { halfX: b.halfX, halfZ: b.halfZ, yaw: b.yaw } : undefined,
        })),
    ],
  };
}
export const TAP_PROFILE = { radius: 0.45, clearance: 0.15, speed: 3, maxGrade: 0.55 };
/** Scene.pick already divides by hardware scaling. Supply its expected screen units once. */
export function tapPickCoordinates(
  x: number,
  y: number,
  rect: { left: number; top: number; width: number; height: number },
  renderWidth: number,
  renderHeight: number,
  scaling: number
) {
  return {
    x: ((x - rect.left) * renderWidth * scaling) / rect.width,
    y: ((y - rect.top) * renderHeight * scaling) / rect.height,
  };
}
/** Metadata can live on an indicator child or its placed-building parent. */
export function tappedTarget(hit: PickingInfo | null): TapTarget | null {
  if (!hit?.hit || !hit.pickedPoint || !hit.pickedMesh) return null;
  // A loose object may be parented to the room for positioning only.
  let node: Node | null = isTapPickup(hit.pickedMesh) ? null : hit.pickedMesh;
  while (node) {
    const metadata = node.metadata?.station ?? node.metadata;
    if (
      metadata?.type === 'placedBuilding' &&
      typeof metadata.buildingId === 'string' &&
      typeof metadata.blueprintId === 'string'
    )
      return {
        point: hit.pickedPoint.clone(),
        buildingId: metadata.buildingId,
        blueprintId: metadata.blueprintId,
        mesh: hit.pickedMesh,
        hit,
      };
    node = node.parent;
  }
  // Unknown entities are safe walk targets. Their tool actions are never invoked here.
  return { point: hit.pickedPoint.clone(), mesh: hit.pickedMesh, hit };
}
export function tapForward(dx: number, dz: number, yaw: number): Forward {
  const angle = Math.atan2(dx, dz) - yaw;
  return {
    front: Math.cos(angle) > 0.38,
    back: Math.cos(angle) < -0.38,
    right: Math.sin(angle) > 0.38,
    left: Math.sin(angle) < -0.38,
    isMoving: true,
    sprint: false,
    walk: Math.hypot(dx, dz) < 2,
  };
}
const sessions = new WeakMap<Scene, TapNavigation>();
export function tapNavigation(scene: Scene): TapNavigation {
  let navigation = sessions.get(scene);
  if (!navigation) {
    navigation = new TapNavigation(scene);
    sessions.set(scene, navigation);
  }
  return navigation;
}

/** Drives ordinary movement inputs. Collision and gravity retain ownership of the player. */
export class TapNavigation {
  readonly state = reactive({ active: false, status: '' });
  private route: GroundRoute | null = null;
  private target: TapTarget | null = null;
  private index = 1;
  private line?: LinesMesh;
  private previous?: Vector3;
  private stuck = 0;
  private listeners = new AbortController();
  private observer;
  private nextEnvironment = 0;
  private cachedEnvironment?: GroundEnvironment;
  constructor(private scene: Scene) {
    this.observer = scene.onBeforeAnimationsObservable.add(() => this.tick());
    if (typeof window !== 'undefined') {
      window.addEventListener(
        'keydown',
        (e) => {
          if (/^(Key[WASD]|Space|Arrow)/.test(e.code)) this.cancel();
        },
        { signal: this.listeners.signal, capture: true }
      );
      window.addEventListener('blur', () => this.cancel(), { signal: this.listeners.signal });
    }
    scene.onDisposeObservable.addOnce(() => this.dispose());
  }
  cancel(message = '', stopMovement = true) {
    const moving = this.state.active;
    this.state.active = false;
    this.state.status = message;
    this.route = null;
    this.target = null;
    this.previous = undefined;
    this.stuck = 0;
    this.line?.dispose();
    this.line = undefined;
    if (moving && stopMovement) this.stop();
  }
  private stop() {
    const player = usePlayerStore();
    if (player.selfPlayerId)
      player.setForward(player.selfPlayerId, {
        front: false,
        back: false,
        left: false,
        right: false,
        isMoving: false,
        sprint: false,
      });
  }
  tap(clientX: number, clientY: number): boolean {
    if (isGameplayInputBlocked()) return false;
    const engine = this.scene.getEngine(),
      rect = engine.getRenderingCanvasClientRect();
    if (!rect?.width || !rect.height || !this.scene.activeCamera) return false;
    const p = tapPickCoordinates(
      clientX,
      clientY,
      rect,
      engine.getRenderWidth(),
      engine.getRenderHeight(),
      engine.getHardwareScalingLevel()
    );
    const playerId = usePlayerStore().selfPlayerId;
    const pickable = (m: AbstractMesh) =>
      m.isEnabled() &&
      m.isVisible &&
      m.isPickable &&
      !isPlayerViewMesh(m, playerId) &&
      !m.name.startsWith('player') &&
      !m.name.startsWith('Terr-A') &&
      !m.name.startsWith('character') &&
      !m.metadata?.tapNavigation;
    const direct = this.scene.pick(p.x, p.y, pickable);
    let hit = interiorTarget(direct, (ray) => this.scene.pickWithRay(ray, pickable));
    if (direct?.hit && !hit) {
      // Keep an ordinary floor tap available for walking, never as a console.
      if (direct.pickedPoint && direct.pickedMesh && (direct.getNormal(true, false)?.y ?? 0) > 0.7)
        return this.go({ point: direct.pickedPoint.clone(), mesh: direct.pickedMesh, hit: direct });
      return false;
    }
    // An articulated machine can have empty space between its visible parts.
    // Treat a tap inside that machine's own bounds as selecting it, unless a
    // nearer surface occludes it. The choice still uses this tap's ray.
    if (!tappedTarget(hit)?.buildingId && !isTapPickup(hit?.pickedMesh)) {
      const building = this.scene.pickWithBoundingInfo(
        p.x,
        p.y,
        (m) =>
          m.isEnabled() &&
          m.isVisible &&
          m.isPickable &&
          !isRoomMesh(m) &&
          (m.metadata?.station?.type === 'placedBuilding' || m.metadata?.type === 'placedBuilding')
      );
      if (building?.hit && (!hit?.hit || building.distance <= hit.distance + 0.05)) {
        building.pickedPoint ??=
          building.pickedMesh?.getBoundingInfo().boundingBox.centerWorld.clone() ??
          hit?.pickedPoint ??
          null;
        hit = building;
      }
    }
    const target = tappedTarget(hit);
    if (!target) {
      this.cancel('No reachable ground at that point.');
      return false;
    }
    return this.go(target);
  }
  private environment(force = false): GroundEnvironment {
    const now = performance.now();
    if (!force && now < this.nextEnvironment && this.cachedEnvironment)
      return this.cachedEnvironment;
    this.nextEnvironment = now + 250;
    return (this.cachedEnvironment = walkingGround(this.scene));
  }
  private foot() {
    return this.scene.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
  }
  go(target: TapTarget): boolean {
    this.cancel();
    const foot = this.foot();
    if (!foot || isGameplayInputBlocked()) return false;
    const origin = WorldManager.toTerrain(foot.position),
      destination = WorldManager.toTerrain(
        new Vector3(target.point.x, target.point.y, target.point.z)
      );
    const from = { x: origin.x, y: origin.y, z: origin.z };
    const to = { x: destination.x, y: destination.y, z: destination.z };
    if (Vector3.Distance(origin, destination) > 80) {
      this.state.status = 'Choose a destination within 80 m.';
      return false;
    }
    const env = this.environment(true);
    let route: GroundRoute;
    if (target.buildingId) {
      const site = useBuildingStore().placedBuildings.find((s) => s.id === target.buildingId);
      if (!site) {
        this.state.status = 'That structure is no longer available.';
        return false;
      }
      const center = WorldManager.toTerrain(
        new Vector3(site.position.x, site.position.y, site.position.z)
      );
      const radius = Math.max(
        0.5,
        ...env.obstacles
          .filter((o) => o.id === site.id)
          .map((o) => Math.hypot(o.x - center.x, o.z - center.z) + o.radius)
      );
      route = planDockRoute(from, { x: center.x, z: center.z, radius }, env);
    } else if (isTapPickup(target.mesh)) {
      if (!useInventoryStore().loadout.hand) {
        const length = Math.hypot(from.x - to.x, from.z - to.z);
        const standOff = collectionMotion.approachM;
        const awayX = length ? (from.x - to.x) / length : -Math.sin(foot.rotation.y);
        const awayZ = length ? (from.z - to.z) / length : -Math.cos(foot.rotation.y);
        route = planGroundRoute(
          from,
          {
            x: to.x + awayX * standOff,
            y: to.y,
            z: to.z + awayZ * standOff,
          },
          env
        );
      } else route = planDockRoute(from, { x: to.x, z: to.z, radius: 0.3 }, env);
    } else route = planGroundRoute(from, to, env);
    if (route.status !== 'ready') {
      this.state.status =
        route.status === 'unloaded'
          ? 'Destination terrain is not loaded.'
          : 'No safe walking route. Try a closer approach.';
      return false;
    }
    this.route = route;
    this.target = target;
    this.index = 1;
    this.state.active = true;
    this.state.status = target.buildingId ? 'Walking to structure…' : 'Walking…';
    this.showRoute();
    return true;
  }
  private showRoute() {
    if (!this.route) return;
    const points = this.route.points.map((p) =>
      WorldManager.terrainToEngine(new Vector3(p.x, p.y + 0.12, p.z))
    );
    if (points.length < 2) return;
    this.line = MeshBuilder.CreateLines('tap-navigation-route', { points }, this.scene);
    this.line.color = new Color3(0.4, 0.95, 0.85);
    this.line.isPickable = false;
    this.line.metadata = { tapNavigation: true };
  }
  tick() {
    if (!this.state.active || !this.route || !this.target) return;
    if (isGameplayInputBlocked() || useMachineStore().workshop) {
      this.cancel();
      return;
    }
    const foot = this.foot();
    if (!foot) {
      this.cancel();
      return;
    }
    const position = WorldManager.toTerrain(foot.position);
    const waypoint = this.route.points[this.index];
    if (!waypoint) {
      this.arrive();
      return;
    }
    const dx = waypoint.x - position.x,
      dz = waypoint.z - position.z;
    const collecting = isTapPickup(this.target.mesh) && !useInventoryStore().loadout.hand;
    const last = this.index === this.route.points.length - 1;
    if (Math.hypot(dx, dz) < (collecting && last ? collectionMotion.arrivalToleranceM : 0.5)) {
      this.index++;
      if (this.index >= this.route.points.length) this.arrive();
      return;
    }
    if (this.previous && Vector3.Distance(position, this.previous) < 0.004)
      this.stuck += Math.min(0.1, this.scene.getEngine().getDeltaTime() / 1000);
    else this.stuck = 0;
    this.previous = position.clone();
    if (this.stuck > 1.5) {
      this.cancel('Walking blocked. Choose another approach.');
      return;
    }
    // Revalidate the next short sweep as moving traffic or terrain edits can obstruct it.
    const length = Math.hypot(dx, dz),
      step = Math.min(0.8, length);
    if (
      !segmentClear(
        position,
        { x: position.x + (dx / length) * step, z: position.z + (dz / length) * step },
        this.environment()
      )
    ) {
      this.cancel('Walking route changed. Tap a new destination.');
      return;
    }
    const player = usePlayerStore();
    if (player.selfPlayerId)
      player.setForward(player.selfPlayerId, tapForward(dx, dz, foot.rotation.y));
  }
  private arrive() {
    const target = this.target,
      foot = this.foot();
    this.cancel('Arrived.');
    if (!target || !foot) return;
    if (!target.buildingId) {
      if (target.hit && isTapPickup(target.mesh)) crosshairService.pickupTapped(target.hit);
      return;
    }
    const site = useBuildingStore().placedBuildings.find(
      (s) => s.id === target.buildingId && s.blueprintId === target.blueprintId
    );
    if (!site || target.mesh?.isDisposed()) return;
    target.mesh?.computeWorldMatrix(true);
    const box = target.mesh?.getBoundingInfo().boundingBox;
    const p = foot.position;
    const distance = box
      ? Math.hypot(
          Math.max(box.minimumWorld.x - p.x, 0, p.x - box.maximumWorld.x),
          Math.max(box.minimumWorld.y - (p.y + 1), 0, p.y + 1 - box.maximumWorld.y),
          Math.max(box.minimumWorld.z - p.z, 0, p.z - box.maximumWorld.z)
        )
      : Vector3.Distance(p, new Vector3(site.position.x, site.position.y, site.position.z));
    if (distance > 3.5 || Math.abs(site.position.y - p.y) > 2) {
      this.state.status = 'Arrived near structure. Move closer to inspect.';
      return;
    }
    useMachineStore().openMachine(site.id, site.blueprintId);
  }
  dispose() {
    this.cancel();
    this.listeners.abort();
    this.scene.onBeforeAnimationsObservable.remove(this.observer);
    sessions.delete(this.scene);
  }
}
