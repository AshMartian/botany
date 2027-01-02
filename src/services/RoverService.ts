import { geologyBounds } from '@/models/terrain/GeologyRegistration';
import { projectTerrain, unprojectTerrain, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { toRaw } from 'vue';
import { boreLanding } from './BorerDeck';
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
export function sceneGroundNavigation(
  scene: Scene,
  withObstacles = true,
  floorReference?: () => number
): ProductionNavigation {
  const production = useProductionStore();
  const origin = WorldManager.getSpatialOrigin(),
    chart = origin.chart,
    planeOrigin = projectTerrain(origin, chart),
    obstacles: GroundObstacle[] = [];
  const project = (point: { x: number; z: number }) => {
    const p = projectTerrain(point, chart);
    if (chart === 'raster') p.x += Math.round((planeOrigin.x - p.x) / PLANET_WIDTH) * PLANET_WIDTH;
    return p;
  };
  const unproject = (point: { x: number; z: number }) => unprojectTerrain(point, chart);
  const global = (p: { x: number; z: number }) =>
    unproject({ x: p.x + planeOrigin.x, z: p.z + planeOrigin.z });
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
        !mesh.metadata?.isResource ||
        !mesh.isEnabled() ||
        !mesh.isVisible ||
        mesh.metadata.isLoose ||
        mesh.getTotalVertices() === 0
      )
        continue;
      mesh.computeWorldMatrix(true);
      const box = mesh.getBoundingInfo().boundingBox;
      obstacles.push({
        id: mesh.id,
        y: box.centerWorld.y,
        ...global(box.centerWorld),
        radius: Math.hypot(box.extendSizeWorld.x, box.extendSizeWorld.z),
      });
    }
    const player = scene.getMeshByName('playerFoot_' + usePlayerStore().selfPlayerId);
    if (player)
      obstacles.push({
        id: 'player',
        y: player.position.y,
        ...global(player.position),
        radius: 0.65,
      });
    for (const root of scene.transformNodes) {
      if (root.metadata?.resident && root.isEnabled()) {
        const p = root.getAbsolutePosition();
        obstacles.push({ id: root.id, y: p.y, ...global(p), radius: 0.55 });
      }
    }
  }
  // A path can sample the same sector thousands of times. Index the immutable
  // ledger once per snapshot, including during the render worker handoff.
  let cachedLedger: typeof production.data.excavation;
  let coverage: ReturnType<typeof geologyBounds>[] = [];
  let fallbackSurfaces: Mesh[] | undefined;
  let landings: NonNullable<ReturnType<typeof boreLanding>>[] | undefined;
  return {
    engineOrigin: origin,
    ground: {
      frame: { id: `${chart}:${origin.x}:${origin.z}`, project, unproject },
      obstacles,
      roads: toRaw(production.data.roads),
      loaded: (point) =>
        (() => {
          const e = WorldManager.toEngine(new Vector3(point.x, 0, point.z));
          return window.terrainManager?.sampleHeightAtEngine(e.x, e.z)?.y !== undefined;
        })(),
      sample: (point) => {
        const currentOrigin = WorldManager.getSpatialOrigin();
        if (
          currentOrigin.chart !== chart ||
          currentOrigin.x !== origin.x ||
          currentOrigin.z !== origin.z
        )
          return null;
        const engine = WorldManager.toEngine(new Vector3(point.x, 0, point.z));
        const x = engine.x,
          z = engine.z,
          terrainPoint = engineToOre(engine);
        const top = window.terrainManager?.sampleHeightAtEngine(x, z)?.y;
        if (top === undefined) return null;
        const frame = activeOreFrame();
        const patches = (scene.metadata?.excavationSurfaces ??
          (fallbackSurfaces ??= scene.meshes.filter(
            (m) => m.metadata?.volumetricTerrain
          ) as Mesh[])) as Mesh[];
        const nearby = patches.filter((m) => {
          if (m.isDisposed() || !m.isEnabled() || !m.isVisible) return false;
          const b = m.getBoundingInfo().boundingBox;
          return (
            x >= b.minimumWorld.x &&
            x <= b.maximumWorld.x &&
            z >= b.minimumWorld.z &&
            z <= b.maximumWorld.z
          );
        });
        const ledger = toRaw(production.data).excavation;
        if (cachedLedger !== ledger) {
          cachedLedger = ledger;
          coverage = Object.values(ledger?.patches ?? {})
            .filter(
              (p) =>
                ((p.frame ?? 'raster') === frame || p.registration) &&
                (!p.cuts?.length || p.cuts.some((c) => !c.backfilled) || p.settlements?.length)
            )
            .map((p) => geologyBounds(p, frame));
        }
        const covered =
          !nearby.length &&
          coverage.some((b) => {
            const px =
              frame === 'raster'
                ? terrainPoint.x -
                  Math.round((terrainPoint.x - (b.minX + b.maxX) / 2) / PLANET_WIDTH) * PLANET_WIDTH
                : terrainPoint.x;
            return (
              px >= b.minX && px <= b.maxX && terrainPoint.z >= b.minZ && terrainPoint.z <= b.maxZ
            );
          });
        if (!nearby.length && !covered) return top;
        if (frame === 'raster') {
          landings ??= Object.values(toRaw(production.data).units).flatMap((u) => {
            const deck = u.borer && boreLanding(u.borer);
            return deck ? [deck] : [];
          });
          for (const deck of landings) {
            const y = deck.height(terrainPoint.x, terrainPoint.z, top);
            if (y !== undefined && (!floorReference || y <= floorReference() + 1.2)) return y;
          }
        }
        // A road solver must see an open quarry's real floor, not the old heightfield.
        let highest: number | null = null;
        const ray = new Ray(
          new Vector3(x, floorReference ? floorReference() + 1.2 : top + 4, z),
          Vector3.Down(),
          floorReference ? 64 : 40
        );
        for (const mesh of nearby) {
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
    const sites = toRaw(buildings.placedBuildings);
    const units = toRaw(production.data).units;
    if (!displays.size && !sites.some((s) => s.blueprintId === 'hauler_01' && units[s.id]?.motion))
      return;
    const world = navigation(),
      dt = Math.min(1, scene.getEngine().getDeltaTime() / 1000);
    const frame = world.ground.frame,
      ground = frame ? localGround(world.ground) : world.ground,
      planeOrigin = frame ? frame.project(world.engineOrigin) : world.engineOrigin;
    const live = new Set<string>();
    for (const site of sites) {
      if (site.blueprintId !== 'hauler_01') continue;
      const unit = units[site.id],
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
      const cached = displays.get(site.id)?.root;
      const root =
        cached && !cached.isDisposed()
          ? cached
          : scene.getTransformNodeByName(`placed_${site.id}_root`);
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
      // A vertical ground ray sees the tunnel roof. The drive trace follows
      // the laid floor at the recorded elevation even while backing up.
      const inBore = visual.borePitch !== undefined;
      const pose = inBore
        ? { pitch: visual.borePitch ?? 0, y: visual.world.y, roll: 0 }
        : groundPose(visual.world, visual.heading, surface);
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
            -(
              visual.odometer -
              2 * visual.reverseTravel +
              side * visual.heading * ROVER_DRIVE.trackHalfWidth
            ) / ROVER_WHEEL_RADIUS;
          mesh.metadata.roverWheelRadius = ROVER_WHEEL_RADIUS;
          const restY = (mesh.metadata.roverWheelRestY ??= mesh.position.y);
          const limit = 0.12;
          mesh.position.y = restY;
          // Limited visual suspension supports the middle axle on convex ground.
          // Re-sample after vertical travel because a tilted body also shifts x/z.
          for (let i = 0; !inBore && i < 2; i++) {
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
        inBore,
        onRoad:
          !inBore &&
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
