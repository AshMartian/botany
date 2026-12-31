import { DistrictBatches, type DistrictSite } from './DistrictBatches';
import { AbstractMesh, type Mesh, type Scene, type TransformNode, Vector3 } from '@babylonjs/core';

interface Bounds extends DistrictSite {
  root: TransformNode;
  radius: number;
  frame: number;
  visible: boolean;
  rayPass?: number;
  missed?: boolean;
  lightPass: number;
  lit: boolean;
}

// New equipment, cargo, vehicles, mutable foundations and unregistered meshes
// retain Babylon's usual path. Only the following fixed structures are eligible.
const anchored = new Set([
  'status_mount',
  'solar_array',
  'wind_turbine',
  'street_light',
  'power_pylon',
  'storage_depot',
  'pipe_joint',
  'landing_pad',
  'water_extractor',
  'moss_seeder',
  'hydroponics',
  'rover_pad',
  'polar_harvester',
  'industrial_factory',
  'residential_tower',
  'habitat_dome',
  'mycelium_dome',
  'commons',
]);
const buildings = new WeakMap<AbstractMesh, Bounds>();
const installed = new WeakMap<Scene, DistrictBatches>();

/** Use a single conservative envelope per installation, relative to its live
 * anchor so it follows world rebases and foundation height changes. */
export function registerBuildingBounds(
  root: TransformNode,
  meshes: readonly AbstractMesh[],
  preset?: string
) {
  if (!preset || !anchored.has(preset) || root.parent) return;
  const scene = root.getScene();
  const district = installed.get(scene) ?? install(scene);
  queryPlans.delete(scene);
  const group: Bounds = { root, radius: 0, frame: -1, visible: true, lightPass: -1, lit: true };
  for (const mesh of meshes) {
    if (mesh.hasThinInstances || mesh.skeleton || mesh.billboardMode || mesh.infiniteDistance)
      continue;
    const sphere = mesh.getBoundingInfo().boundingSphere;
    group.radius = Math.max(
      group.radius,
      Vector3.Distance(root.position, sphere.centerWorld) + sphere.radiusWorld
    );
    buildings.set(mesh, group);
    district.register(mesh);
    // Center acceptance retains Babylon's full box test near the frustum edges.
    if (mesh.cullingStrategy === AbstractMesh.CULLINGSTRATEGY_STANDARD)
      mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_OPTIMISTIC_INCLUSION;
  }
  // Two metres of extra travel enclose the full sliding door stroke.
  // The rotating turbine has a 6.18 m hub and a 2.45 m rotor radius.
  group.radius += 2;
  if (preset === 'wind_turbine') group.radius = Math.max(group.radius, 10);
}

// Babylon visits every scene mesh for every ray. Most of a district consists
// of fixed structures whose parts were appended together. Test each run once
// and retain original order, including loose objects between building parts.
// Cache membership only. Recompute all distances against the live anchors.
interface Run {
  start: number;
  end: number;
  group?: Bounds;
}
const queryPlans = new WeakMap<Scene, { length: number; runs: Run[] }>();
function planFor(scene: Scene) {
  const meshes = scene.meshes;
  const old = queryPlans.get(scene);
  if (old?.length === meshes.length) return old.runs;
  const runs: Run[] = [];
  let last: Run | undefined;
  for (let i = 0; i < meshes.length; i++) {
    const group = buildings.get(meshes[i]);
    if (!last || last.group !== group) {
      last = { start: i, end: i + 1, group };
      runs.push(last);
    } else last.end++;
  }
  queryPlans.set(scene, { length: meshes.length, runs });
  return runs;
}

export function districtRayScene(
  scene: Scene,
  origin: Vector3,
  direction: Vector3,
  length: number
) {
  if (!installed.has(scene) || scene.meshes.length < 256) return null;
  const inRange = buildingRayTest(origin, direction, length);
  const selected: AbstractMesh[] = [];
  const meshes = scene.meshes;
  for (const run of planFor(scene)) {
    if (run.group && !inRange(meshes[run.start])) continue;
    for (let i = run.start; i < run.end; i++) selected.push(meshes[i]);
  }
  // Babylon's picker reads the camera and ordered mesh list from its receiver.
  // Do not replace scene.meshes, even temporarily. Nested picks stay independent.
  const view = Object.create(scene) as Scene;
  Object.defineProperty(view, 'meshes', { value: selected });
  return view;
}

// Footing, camera and interaction rays share one finite-segment test per
// building, even when the station has dozens of individually pickable parts.
let rayPass = 0;
export function buildingRayTest(origin: Vector3, direction: Vector3, length: number) {
  const current = ++rayPass;
  return (mesh: AbstractMesh) => {
    const group = buildings.get(mesh);
    if (!group) return true;
    if (group.rayPass !== current) {
      group.rayPass = current;
      const center = group.root.position;
      const x = center.x - origin.x,
        y = center.y - origin.y,
        z = center.z - origin.z;
      const t = Math.max(0, Math.min(length, x * direction.x + y * direction.y + z * direction.z));
      group.missed =
        (x - t * direction.x) ** 2 + (y - t * direction.y) ** 2 + (z - t * direction.z) ** 2 >
        group.radius ** 2;
    }
    return !group.missed;
  };
}

let pass = 0;
export function buildingShadowTest(intersects: (center: Vector3, radius: number) => boolean) {
  const current = ++pass;
  return (mesh: AbstractMesh) => {
    const group = buildings.get(mesh);
    if (!group) return true;
    if (group.lightPass !== current) {
      group.lightPass = current;
      group.lit = intersects(group.root.position, group.radius);
    }
    return group.lit;
  };
}

export function registerDistancePickup(mesh: Mesh, lod: Mesh, source: Mesh) {
  const scene = mesh.getScene();
  (installed.get(scene) ?? install(scene)).registerPickup(mesh, lod, source);
}

function install(scene: Scene) {
  const district = new DistrictBatches(scene);
  installed.set(scene, district);
  // Adds append synchronously (detected by length). Removes must invalidate
  // even when a replacement at the same length arrives before the next ray.
  scene.onMeshRemovedObservable.add(() => queryPlans.delete(scene));
  const original = scene.getActiveMeshCandidates;
  const results: ReturnType<Scene['getActiveMeshCandidates']> = { data: [], length: 0 };
  let frame = 0,
    selecting = false;
  scene.onBeforeActiveMeshesEvaluationObservable.add(() => {
    frame++;
    selecting = true;
  });
  scene.onAfterActiveMeshesEvaluationObservable.add(() => {
    selecting = false;
    results.data.length = 0;
  });
  // Only prune the primary selection. The sun keeps its own caster list
  // and offscreen buildings still cast shadows into the view.
  scene.getActiveMeshCandidates = () => {
    const all = original.call(scene);
    if (!selecting) return all;
    const enabled =
      all.length >= 256 && !scene.skipFrustumClipping && !!scene.frustumPlanes?.length;
    district.begin(enabled);
    if (!enabled) return all;
    const planes = scene.frustumPlanes;
    let count = 0;
    for (let i = 0; i < all.length; i++) {
      const mesh = all.data[i];
      // Utility batches mask their source parts. Hidden instances have
      // no children to activate for rendering, unlike their master meshes.
      // Leave triggers and custom LOD callbacks on Babylon's normal path.
      if (
        ((mesh.layerMask === 0 && mesh.isWorldMatrixFrozen) ||
          (!mesh.isVisible && mesh.isAnInstance)) &&
        !scene.customLODSelector &&
        !mesh.actionManager
      )
        continue;
      const group = buildings.get(mesh);
      if (group) {
        if (group.frame !== frame) {
          group.frame = frame;
          const side = district.classify(group, group.root.position, group.radius, planes, frame);
          group.visible = side >= 0;
          group.inside = side === 1;
        }
        if (!group.visible && !mesh.alwaysSelectAsActiveMesh) continue;
        if (district.collect(mesh, !!group.inside, planes)) continue;
      } else if (mesh.metadata?.districtBatch || district.collectPickup(mesh, planes)) continue;
      results.data[count++] = mesh;
    }
    results.length = district.finish(results.data, count);
    return results;
  };
  return district;
}
