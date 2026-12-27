import { toRaw } from 'vue';
import { pilotedExcavator } from '@/models/machines/ExcavatorDrive';
import { roadSurface } from '@/models/machines/RoadDriving';
import { updateCargo } from '@/models/building/RoverCargo';
import { Ray } from '@babylonjs/core';
import { activeOreFrame, engineToOre } from '@/models/terrain/OreCoordinates';
import { type Mesh, Quaternion, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import { useProductionStore } from '@/stores/productionStore';
import { useBuildingStore } from '@/stores/buildingStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useAppStore } from '@/stores/appStore';
import WorldManager from '@/models/terrain/WorldManager';
import {
  groundPose,
  localGround,
  ROVER_DRIVE,
  type GroundObstacle,
} from '@/models/machines/GroundNavigation';
import type { ProductionNavigation } from '@/models/machines/Production';
import {
  advanceRoverVisual,
  createRoverVisual,
  ROVER_WHEEL_RADIUS,
  type RoverVisualMotion,
} from './RoverVisualMotion';

/** Adapter only: pathfinding and haul jobs consume this without depending on Babylon. */
export function sceneGroundNavigation(scene: Scene, withObstacles = true): ProductionNavigation {
  const origin = WorldManager.getGlobalPlayerPosition(),
    obstacles: GroundObstacle[] = [];
  if (withObstacles) {
    // Keep the original anchor reserved for cancellation and also avoid
    // the moving hull at its live location between the two saved stops.
    const pilot = pilotedExcavator.value;
    const rig = pilot && scene.getTransformNodeByName(`placed_${pilot}_root`);
    if (pilot && rig) {
      obstacles.push({
        id: pilot,
        mobile: true,
        radius: 2,
        x: rig.position.x + origin.x,
        y: rig.position.y,
        z: rig.position.z + origin.z,
      });
    }
    for (const mesh of scene.meshes) {
      if (
        !mesh.isEnabled() ||
        !mesh.isVisible ||
        !mesh.metadata?.isResource ||
        mesh.metadata.isLoose ||
        mesh.getTotalVertices() === 0
      )
        continue;
      mesh.computeWorldMatrix(true);
      const box = mesh.getBoundingInfo().boundingBox;
      obstacles.push({
        id: mesh.id,
        y: box.centerWorld.y,
        x: box.centerWorld.x + origin.x,
        z: box.centerWorld.z + origin.z,
        radius: Math.hypot(box.extendSizeWorld.x, box.extendSizeWorld.z),
      });
    }
    const player = scene.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
    if (player)
      obstacles.push({
        id: 'player',
        y: player.position.y,
        x: player.position.x + origin.x,
        z: player.position.z + origin.z,
        radius: 0.65,
      });
    for (const root of scene.transformNodes) {
      if (root.metadata?.resident && root.isEnabled()) {
        const p = root.getAbsolutePosition();
        obstacles.push({ id: root.id, y: p.y, x: p.x + origin.x, z: p.z + origin.z, radius: 0.55 });
      }
    }
  }
  return {
    engineOrigin: { x: origin.x, z: origin.z },
    ground: {
      obstacles,
      roads: toRaw(useProductionStore().data.roads),
      loaded: (point) =>
        window.terrainManager?.sampleHeightAtEngine(point.x - origin.x, point.z - origin.z)?.y !==
        undefined,
      sample: (point) => {
        const engine = WorldManager.toEngine(new Vector3(point.x, 0, point.z));
        const x = engine.x,
          z = engine.z,
          terrainPoint = engineToOre(engine);
        const top = window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
        if (top === undefined) return null;
        const patches = Object.values(useProductionStore().data.excavation?.patches ?? {}).filter(
          (p) =>
            (p.frame ?? 'raster') === activeOreFrame() &&
            terrainPoint.x >= p.origin.x &&
            terrainPoint.x <= p.origin.x + p.width &&
            terrainPoint.z >= p.origin.z &&
            terrainPoint.z <= p.origin.z + p.depth
        );
        if (!patches.length) return top;
        // A road solver must see an open quarry's real floor, not the old heightfield.
        let highest: number | null = null;
        const ray = new Ray(new Vector3(x, top + 4, z), Vector3.Down(), 40);
        for (const patch of patches) {
          const mesh = scene.getMeshByName(`volumetric-terrain:${patch.key}`);
          if (!mesh?.isEnabled()) continue;
          mesh.computeWorldMatrix(true);
          const hit = ray.intersectsMesh(mesh, false);
          if (hit.hit && hit.pickedPoint)
            highest = Math.max(highest ?? -Infinity, hit.pickedPoint.y);
        }
        return highest;
      },
    },
  };
}
interface DisplayState {
  root: TransformNode;
  motion: RoverVisualMotion;
  cargo?: Mesh;
  frame?: string;
}
const started = new WeakSet<Scene>();
/** Render committed mobile state. No cargo, movement or production is granted by rendering. */
export function startRovers(scene: Scene, navigation = () => sceneGroundNavigation(scene, false)) {
  if (started.has(scene)) return;
  started.add(scene);
  const production = useProductionStore(),
    buildings = useBuildingStore(),
    displays = new Map<string, DisplayState>();
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (scene.isDisposed || document.hidden || useAppStore().mapOpen) return;
    const world = navigation(),
      dt = Math.min(1, scene.getEngine().getDeltaTime() / 1000);
    const frame = world.ground.frame,
      ground = frame ? localGround(world.ground) : world.ground,
      planeOrigin = frame ? frame.project(world.engineOrigin) : world.engineOrigin;
    const live = new Set<string>();
    for (const site of buildings.placedBuildings) {
      if (site.blueprintId !== 'hauler_01') continue;
      const unit = production.data.units[site.id],
        motion = unit?.motion;
      if (!motion) continue;
      const target = frame
        ? {
            ...motion,
            position: { ...frame.project(motion.position), y: motion.position.y },
            path: motion.path.map((p) => ({ ...frame.project(p), y: p.y })),
            ...(motion.stepTrace
              ? {
                  stepTrace: {
                    ...motion.stepTrace,
                    points: motion.stepTrace.points.map((p) => ({
                      ...p,
                      position: { ...frame.project(p.position), y: p.position.y },
                    })),
                  },
                }
              : {}),
          }
        : motion;
      const root = scene.getTransformNodeByName(`placed_${site.id}_root`);
      if (!root || root.isDisposed()) continue;
      live.add(site.id);
      let display = displays.get(site.id);
      if (!display || display.root !== root) {
        display?.cargo?.dispose();
        display = { root, motion: createRoverVisual(target), frame: frame?.id };
        displays.set(site.id, display);
      }
      if (display.frame !== frame?.id) {
        display.motion = createRoverVisual(target);
        display.frame = frame?.id;
      }
      advanceRoverVisual(display.motion, target, dt);
      const visual = display.motion;
      // Solve suspension against the same deck as the powered drive. Choose
      // by elevation so a rover below an overpass stays on its own surface.
      const surface: typeof ground.sample = ground.roads?.edges.length
        ? (p) => roadSurface(ground.roads, p, visual.world.y, ground.sample) ?? ground.sample(p)
        : ground.sample;
      const pose = groundPose(visual.world, visual.heading, surface);
      root.setEnabled(!!pose);
      if (!pose) continue;
      root.position.set(visual.world.x - planeOrigin.x, pose.y, visual.world.z - planeOrigin.z);
      root.rotationQuaternion = Quaternion.FromEulerAngles(pose.pitch, visual.heading, pose.roll);
      root.computeWorldMatrix(true);
      const bodyUp = Vector3.TransformNormal(Vector3.Up(), root.getWorldMatrix()).normalize();
      for (const mesh of root.getChildMeshes())
        if (mesh.metadata?.roverWheel) {
          const side = Math.sign(mesh.position.x);
          mesh.rotation.x =
            -(visual.odometer + side * visual.heading * ROVER_DRIVE.trackHalfWidth) /
            ROVER_WHEEL_RADIUS;
          mesh.metadata.roverWheelRadius = ROVER_WHEEL_RADIUS;
          const restY = (mesh.metadata.roverWheelRestY ??= mesh.position.y);
          const limit = 0.12;
          mesh.position.y = restY;
          // Limited visual suspension supports the middle axle on convex ground.
          // Re-sample after vertical travel because a tilted body also shifts x/z.
          for (let i = 0; i < 2; i++) {
            mesh.computeWorldMatrix(true);
            const center = mesh.getAbsolutePosition();
            const terrainY = surface({
              x: center.x + planeOrigin.x,
              z: center.z + planeOrigin.z,
            });
            if (terrainY === null || bodyUp.y < 0.5) break;
            const axle = Vector3.TransformNormal(Vector3.Up(), mesh.getWorldMatrix()).normalize();
            const bottom =
              center.y - ROVER_WHEEL_RADIUS * Math.sqrt(Math.max(0, 1 - axle.y * axle.y));
            const offset = mesh.position.y - restY + (terrainY - bottom) / bodyUp.y;
            mesh.position.y = restY + Math.max(-limit, Math.min(limit, offset));
          }
          mesh.metadata.roverSuspensionOffset = mesh.position.y - restY;
          mesh.metadata.roverSuspensionLimit = limit;
        }
      display.cargo = updateCargo(root, site.id, display.cargo, unit.cargo);
      root.metadata = {
        ...root.metadata,
        isMobile: true,
        globalPosition: { ...motion.position },
        drivePhase: motion.phase,
        onRoad:
          roadSurface(ground.roads, visual.world, visual.world.y, ground.sample) !== undefined,
        renderedGlobalPosition: {
          ...(frame ? frame.unproject(visual.world) : visual.world),
          y: pose.y,
        },
        renderedMetricPosition: { ...visual.world, y: pose.y },
        renderedHeading: visual.heading,
        renderedOdometer: visual.odometer,
        renderedSpeedMps: visual.speed,
        renderedAngularVelocity: visual.angularVelocity,
        renderedTurnOdometer: visual.turnOdometer,
        renderedTraceSample: visual.traceSample,
        renderedTracePosition: {
          ...(frame ? frame.unproject(visual.world) : visual.world),
          y: pose.y,
        },
        renderedTraceHeading: visual.heading,
        renderedTraceSpeed: visual.speed,
        renderedTraceTime: visual.traceSample
          ? visual.traceSample.from.time + visual.traceSample.elapsed * visual.traceSample.timeScale
          : null,
        renderResyncCount: visual.resyncCount,
        renderResyncReason: visual.resyncReason,
        pendingVisualSeconds: visual.segments.reduce((n, s) => n + s.remaining / s.speed, 0),
      };
      root.computeWorldMatrix(true);
    }
    for (const [id, display] of displays)
      if (!live.has(id)) {
        display.cargo?.dispose();
        displays.delete(id);
      }
  });
  const stop = () => {
    if (observer) scene.onBeforeRenderObservable.remove(observer);
    for (const display of displays.values()) display.cargo?.dispose();
    displays.clear();
    started.delete(scene);
  };
  scene.onDisposeObservable.addOnce(stop);
  return stop;
}
