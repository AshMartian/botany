import { climateActive, climateAt } from '@/models/MarsClimate';
import WorldManager from '@/models/terrain/WorldManager';
import type { Lineage } from '@/models/biology/Biosphere';
import { toRaw } from 'vue';
import { InstancedMesh, Mesh, Scene, TransformNode } from '@babylonjs/core';
import type { IBuildObject } from '@/models/building/BuildObject';
import { createBuildingModel } from '@/models/building/BuildingModel';

// Same geometry and local mechanisms, independent placement and picking identities.
// Moving vehicles, interiors, previews and imported assets have separate lifecycles.
const shared = new Set([
  'solar_array',
  'wind_turbine',
  'power_pylon',
  'floodlight',
  'storage_depot',
  'water_tank',
  'pipe_joint',
  'landing_pad',
  'water_extractor',
  'moss_seeder',
  'hydroponics',
  'rover_pad',
  'polar_harvester',
  'air_terminal',
  'carbon_vault',
  'solar_mirror',
]);
// Share the template's frame interval, but each site samples its own wind.
// Integrating the change in angle avoids a snap when the weather changes.
type Rotor = { root: TransformNode; speed: number; next: number };
const rotors = new WeakMap<TransformNode, Map<TransformNode, Rotor>>();
function followRotor(clock: TransformNode, hub: TransformNode, root: TransformNode) {
  let followers = rotors.get(clock);
  if (!followers) {
    const hubs = new Map<TransformNode, Rotor>();
    rotors.set(clock, hubs);
    followers = hubs;
    const tick = clock.getScene().onBeforeRenderObservable;
    let previous = clock.rotation.z;
    const observer = tick.add(() => {
      const delta = clock.rotation.z - previous;
      previous = clock.rotation.z;
      const now = performance.now();
      for (const [placed, site] of hubs) {
        if (now >= site.next) {
          site.next = now + 800;
          site.speed = climateActive()
            ? 1.65 * Math.cbrt(climateAt(WorldManager.toGlobal(site.root.position)).windFactor)
            : 1;
        }
        placed.rotation.z += delta * site.speed;
      }
    });
    clock.onDisposeObservable.addOnce(() => tick.remove(observer));
  }
  followers.set(hub, { root, speed: 0, next: 0 });
  hub.onDisposeObservable.addOnce(() => rotors.get(clock)?.delete(hub));
}

const templates = new WeakMap<Scene, Map<string, Promise<TransformNode>>>();
export async function placedStructure(
  blueprint: IBuildObject,
  prefix: string,
  scene: Scene,
  lineage?: Lineage
) {
  const type = blueprint.proceduralPreset;
  if (!type || blueprint.prefabPath || !shared.has(type))
    return createBuildingModel(blueprint, prefix, scene, lineage);
  scene = toRaw(scene);
  let models = templates.get(scene);
  if (!models) {
    models = new Map();
    templates.set(scene, models);
    scene.onDisposeObservable.addOnce(() => templates.delete(scene));
  }
  const label = 'master_' + type;
  let template = models.get(type);
  if (!template) {
    template = createBuildingModel(blueprint, label, scene).then((model) => {
      for (const m of model.getChildMeshes()) {
        m.isVisible = false;
        m.isPickable = false;
        if (m instanceof InstancedMesh) m.sourceMesh.receiveShadows = true;
        else m.receiveShadows = true;
      }
      return model;
    });
    models.set(type, template);
  }
  let original: TransformNode;
  try {
    original = await template;
  } catch (error) {
    if (models.get(type) === template) models.delete(type);
    throw error;
  }
  const root = new TransformNode(prefix + '_root', scene);
  root.metadata = { ...original.metadata };
  function copy(source: TransformNode, parent: TransformNode) {
    for (const child of source.getChildren(undefined, true)) {
      if (!(child instanceof TransformNode)) continue;
      const name = child.name.replace(label, prefix);
      // Transparent glass keeps per-object sorting.
      const node =
        child instanceof Mesh
          ? child.material && (child.material.alpha < 1 || child.material.metadata?.growLamp)
            ? child.clone(name, parent, true)
            : child.createInstance(name)
          : child instanceof InstancedMesh
            ? child.sourceMesh.createInstance(name)
            : new TransformNode(name, scene);
      node.parent = parent;
      node.position.copyFrom(child.position);
      node.scaling.copyFrom(child.scaling);
      node.rotationQuaternion = child.rotationQuaternion?.clone() ?? null;
      // The unloaded template owns the one scene clock driving all turbine hubs.
      node.rotation.copyFrom(child.rotation);
      if (child.name.endsWith('_rotorHub')) followRotor(child, node, root);
      if (child.metadata) node.metadata = { ...child.metadata };
      copy(child, node);
    }
  }
  copy(original, root);
  return root;
}
