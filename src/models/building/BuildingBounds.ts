import { AbstractMesh, type Scene, type TransformNode, Vector3 } from '@babylonjs/core';

interface Bounds {
  root: TransformNode;
  radius: number;
  frame: number;
  visible: boolean;
  lightPass: number;
  lit: boolean;
}

// New equipment, cargo, vehicles, mutable foundations and unregistered meshes
// retain Babylon's usual path. Only the following fixed structures are eligible.
const anchored = new Set([
  'solar_array',
  'wind_turbine',
  'power_pylon',
  'storage_depot',
  'water_tank',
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
const installed = new WeakSet<Scene>();

/** Use a single conservative envelope per installation, relative to its live
 * anchor so it follows world rebases and foundation height changes. */
export function registerBuildingBounds(
  root: TransformNode,
  meshes: readonly AbstractMesh[],
  preset?: string
) {
  if (!preset || !anchored.has(preset) || root.parent) return;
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
    // Center acceptance retains Babylon's full box test near the frustum edges.
    if (mesh.cullingStrategy === AbstractMesh.CULLINGSTRATEGY_STANDARD)
      mesh.cullingStrategy = AbstractMesh.CULLINGSTRATEGY_OPTIMISTIC_INCLUSION;
  }
  // Two metres of extra travel enclose the full sliding door stroke.
  // The rotating turbine has a 6.18 m hub and a 2.45 m rotor radius.
  group.radius += 2;
  if (preset === 'wind_turbine') group.radius = Math.max(group.radius, 10);
  const scene = root.getScene();
  if (!installed.has(scene)) install(scene);
}

export function outsideBuilding(mesh: AbstractMesh, origin: Vector3, length: number) {
  const group = buildings.get(mesh);
  if (!group) return false;
  const limit = group.radius + length;
  return Vector3.DistanceSquared(origin, group.root.position) > limit * limit;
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

function install(scene: Scene) {
  installed.add(scene);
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
    if (!selecting || all.length < 256 || scene.skipFrustumClipping || !scene.frustumPlanes?.length)
      return all;
    const planes = scene.frustumPlanes;
    let count = 0;
    for (let i = 0; i < all.length; i++) {
      const mesh = all.data[i];
      const group = buildings.get(mesh);
      if (group) {
        if (group.frame !== frame) {
          group.frame = frame;
          group.visible = true;
          for (const plane of planes) {
            if (plane.dotCoordinate(group.root.position) < -group.radius) {
              group.visible = false;
              break;
            }
          }
        }
        if (!group.visible && !mesh.alwaysSelectAsActiveMesh) continue;
      }
      results.data[count++] = mesh;
    }
    results.length = count;
    return results;
  };
}
