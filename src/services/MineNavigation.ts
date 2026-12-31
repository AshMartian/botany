import { Ray, Vector3, type Mesh, type Scene } from '@babylonjs/core';
import type { QuarryPlan } from '@/models/terrain/QuarryPlan';
import {
  minePathPoint,
  mineSurfacePath,
  mineEntrance,
  mineLiftCost,
  mineFeederPath,
  mineLiftPoint,
  MINE_SECTION,
} from '@/models/terrain/MinePath';
import {
  conveyorLimits,
  conveyorConflict,
  conveyorIntersects,
  conveyorLayouts,
} from '@/models/building/ConveyorGeometry';
import { addStructure, type Obstacle } from '@/models/building/StructureObstacles';
import { conveyorSites } from '@/models/machines/ConveyorNetwork';
import type { ProductionSite, ProductionState } from '@/models/machines/Production';
import { terrCWorkSite } from '@/models/machines/TerrCLocal';
import { useBuildingStore } from '@/stores/buildingStore';
import { engineToOre, orePointToEngine } from '@/models/terrain/OreCoordinates';
import WorldManager from '@/models/terrain/WorldManager';
import type { WorldPoint } from '@/models/machines/Spatial';
import { quarryAtWorkface } from './QuarryView';

export function mineWorldPoint(plan: QuarryPlan, distance: number): WorldPoint {
  const active = quarryAtWorkface(plan, engineToOre({ x: 0, y: 0, z: 0 }));
  const p = orePointToEngine(minePathPoint(active, distance));
  if (distance <= mineEntrance(active))
    p.y = globalThis.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? p.y;
  const q = WorldManager.toGlobal(new Vector3(p.x, p.y, p.z));
  return { x: q.x, y: q.y, z: q.z };
}
export function mineRigClear(scene: Scene, point: WorldPoint, height: number) {
  const p = WorldManager.toEngine(new Vector3(point.x, point.y, point.z));
  const meshes = (scene.metadata?.excavationSurfaces ??
    scene.meshes.filter((m) => m.metadata?.volumetricTerrain)) as Mesh[];
  for (const [x, z] of [
    [0, 0],
    [1.7, 0],
    [-1.7, 0],
    [0, 1.7],
    [0, -1.7],
  ]) {
    const ray = new Ray(new Vector3(p.x + x, p.y + 0.25, p.z + z), Vector3.Up(), height - 0.25);
    for (const mesh of meshes) {
      if (!mesh.isEnabled() || !mesh.isVisible || mesh.isDisposed()) continue;
      const b = mesh.getBoundingInfo().boundingBox;
      if (
        p.x + x < b.minimumWorld.x ||
        p.x + x > b.maximumWorld.x ||
        p.z + z < b.minimumWorld.z ||
        p.z + z > b.maximumWorld.z
      )
        continue;
      mesh.computeWorldMatrix(true);
      if (ray.intersectsMesh(mesh, false).hit) return false;
    }
  }
  return true;
}
/** Convert a generated route to checked manual breadcrumbs when the player takes over. */
export function mineManualTrail(plan: QuarryPlan, distance: number) {
  const points: WorldPoint[] = [];
  for (let s = 0; s < distance; s += 2.5) points.push(mineWorldPoint(plan, s));
  points.push(mineWorldPoint(plan, distance));
  return points;
}

/** Survey a normal graded feeder before taking payment. Saved offsets survive rebases. */
export function mineLiftSurvey(plan: QuarryPlan) {
  if (plan.mine?.pattern !== 'spiral')
    return { issue: 'Choose a spiral mine before planning its lift.', headRise: 0, feeder: [], sections: 0, cost: { Iron: 0, Wire: 0 } };
  const active = quarryAtWorkface(plan, engineToOre({ x: 0, y: 0, z: 0 })),
    path = mineSurfacePath(active);
  const feeder: Array<{ x: number; y: number; z: number }> = [];
  const yaw = (active.yaw * Math.PI) / 180;
  const failed = (issue: string) => ({
    issue,
    headRise: 0,
    feeder: [],
    ...mineLiftCost(plan.mine!.depth),
  });
  for (let i = 1; i < path.length; i++) {
    const a = path[i - 1],
      b = path[i],
      steps = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z));
    for (let j = 0; j <= steps; j++) {
      if (i > 1 && j === 0) continue;
      const t = j / (steps || 1),
        p = orePointToEngine({ x: a.x + (b.x - a.x) * t, y: 0, z: a.z + (b.z - a.z) * t });
      const y = globalThis.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y;
      if (y === undefined) return failed('Load the lift and surface feeder before building.');
      const dx = a.x + (b.x - a.x) * t - active.base.x,
        dz = a.z + (b.z - a.z) * t - active.base.z;
      const last = i === path.length - 1 && j === steps;
      if (last && Math.abs(y - active.surfaceY) > 0.35)
        return failed('Level the ground at home before building the lift.');
      const point = {
        x: dx * Math.cos(yaw) - dz * Math.sin(yaw),
        y: last ? 0.29 : y - active.surfaceY + 0.8,
        z: dx * Math.sin(yaw) + dz * Math.cos(yaw),
      };
      const previous = feeder.at(-1);
      if (
        previous &&
        Math.abs(point.y - previous.y) >
          conveyorLimits.incline * Math.hypot(point.x - previous.x, point.z - previous.z) + 1e-6
      )
        return failed('Level the surface feeder route before building the lift.');
      feeder.push(point);
    }
  }
  const headRise = feeder[0].y - 0.8;
  if (Math.abs(headRise) > 16 || plan.mine!.depth + headRise < 4)
    return failed('Choose a level service-core site for this lift.');
  return { issue: '', headRise, feeder, ...mineLiftCost(plan.mine!.depth, headRise) };
}
export function mineLiftPlacementIssue(plan: QuarryPlan) {
  return mineLiftSurvey(plan).issue;
}
/** New obstructions stop physical parcels; accepted loads never disappear. */
export function mineLiftRouteIssue(
  scene: Scene | undefined,
  home: ProductionSite,
  state: ProductionState
) {
  const unit = state.units[home.id],
    lift = unit?.mine?.lift,
    plan = unit?.quarryPlan;
  if (!lift || !plan) return '';
  const active = quarryAtWorkface(plan, engineToOre({ x: 0, y: 0, z: 0 }));
  const path = mineFeederPath(active, lift).map(orePointToEngine);
  for (const p of path) {
    const native = globalThis.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y;
    if (native === undefined) return 'Load the surface feeder to move lift cargo.';
    if (native > p.y - 0.19) return 'Surface feeder buried · clear the ground around its deck.';
  }
  const sites = useBuildingStore().placedBuildings,
    boxes: Obstacle[] = [];
  for (const site of sites) {
    if (site.id === home.id) continue;
    const placed = terrCWorkSite(site, state.units[site.id], WorldManager.getSpatialOrigin());
    addStructure(boxes, placed);
  }
  if (boxes.some((b) => conveyorIntersects(path, b)))
    return 'Structure blocks the surface feeder · move it clear.';
  const origin = WorldManager.getSpatialOrigin(),
    lines = state.lines ?? [],
    decks = conveyorLayouts([...sites, ...conveyorSites(state, origin)], lines, { origin });
  for (const line of lines) {
    if (line.kind !== 'belt') continue;
    const deck = decks.get(line.id);
    if (!deck) continue;
    const shared = line.from === home.id || line.to === home.id ? [path[path.length - 1]] : [];
    if (conveyorConflict(path, deck.path, shared))
      return 'Conveyor crosses the surface feeder · move or raise the crossing.';
  }
  for (const [id, other] of Object.entries(state.units)) {
    if (id === home.id || !other.mine?.lift || !other.quarryPlan) continue;
    const otherPlan = quarryAtWorkface(other.quarryPlan, engineToOre({ x: 0, y: 0, z: 0 }));
    if (conveyorConflict(path, mineFeederPath(otherPlan, other.mine.lift).map(orePointToEngine)))
      return 'Another mine feeder crosses this route · keep the decks clear.';
  }
  if (scene && lift.built) {
    const bottom = orePointToEngine(
      mineLiftPoint(active, lift.built * MINE_SECTION - (lift.headRise ?? 0))
    );
    const meshes = (scene.metadata?.excavationSurfaces ??
      scene.meshes.filter((m) => m.metadata?.volumetricTerrain)) as Mesh[];
    for (const mesh of meshes) {
      if (mesh.isDisposed() || !mesh.isEnabled() || !mesh.isVisible) continue;
      const b = mesh.getBoundingInfo().boundingBox;
      if (
        bottom.x < b.minimumWorld.x ||
        bottom.x > b.maximumWorld.x ||
        bottom.z < b.minimumWorld.z ||
        bottom.z > b.maximumWorld.z
      )
        continue;
      mesh.computeWorldMatrix(true);
      if (
        new Ray(
          new Vector3(bottom.x, bottom.y + 0.2, bottom.z),
          Vector3.Up(),
          lift.built * MINE_SECTION - 0.2
        ).intersectsMesh(mesh, false).hit
      )
        return 'Lift shaft obstructed · clear the shaft before resuming cargo.';
    }
  }
  return '';
}
