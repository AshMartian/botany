import { previewFloodlight } from './FloodlightModel';
import { syncPowerpack } from './PowerpackModel';
import { printArmFor } from './ProductionRig';
import { modularTower } from './ModularTower';
import type { Lineage } from '../biology/Biosphere';
import { buildArcology, createPlacedArcology } from './Arcology';
import { createConfiguredFoundation } from './ConfiguredFoundation';
import { createPlacedHabitat } from './HabitatLOD';
import { detailModel } from '@/models/scene/SurfaceMaterials';
import { AbstractMesh, Material, Scene, TransformNode } from '@babylonjs/core';
import type { IBuildObject } from './BuildObject';
import { createProceduralBuilding } from './ProceduralBuildingBuilder';
import Prefabs from '@/models/scene/Prefabs';

/** One model path for the preview, newly placed structures and restored saves.
 * The returned origin is the supporting surface, independent of asset pivots.
 */
export async function createBuildingModel(
  blueprint: IBuildObject,
  prefix: string,
  scene: Scene,
  lineage?: Lineage
): Promise<TransformNode> {
  const type = blueprint.proceduralPreset;
  if (type === 'industrial_factory' && blueprint.previewFactoryExpansion && prefix.startsWith('ghost_')) {
    const root = new TransformNode(prefix + '_root', scene);
    root.metadata = { modelSource: 'procedural' };
    buildArcology(root, prefix, type, undefined, true, blueprint.previewFactoryExpansion);
    return root;
  }
  if (type === 'residential_tower' && blueprint.floorPlan)
    return modularTower(scene, prefix, blueprint.floorPlan);
  if (
    !blueprint.prefabPath &&
    prefix.startsWith('placed_') &&
    (type === 'habitat_dome' || type === 'commons')
  ) {
    return createPlacedHabitat(scene, type, prefix);
  }
  if (
    !blueprint.prefabPath &&
    prefix.startsWith('placed_') &&
    (type === 'residential_tower' || type === 'industrial_factory')
  ) {
    return createPlacedArcology(scene, prefix, type);
  }
  let root: TransformNode | undefined;
  if (blueprint.prefabPath?.trim()) {
    const container = await Prefabs.loadAssetContainer(blueprint.prefabPath);
    if (scene.isDisposed) throw new Error('Building scene was disposed during loading.');
    if (container) {
      try {
        const entries = container.instantiateModelsToScene((name) => `${prefix}_${name}`, true, {
          doNotInstantiate: true,
        });
        const roots = entries.rootNodes.filter(
          (node): node is TransformNode => node instanceof TransformNode
        );
        if (
          roots.length &&
          roots.some(
            (node) =>
              node.getChildMeshes().some((m) => m.getTotalVertices() > 0) ||
              (node instanceof AbstractMesh && node.getTotalVertices() > 0)
          )
        ) {
          root = new TransformNode(`${prefix}_root`, scene);
          for (const node of roots) node.parent = root;
          root.onDisposeObservable.addOnce(() => {
            for (const group of entries.animationGroups) group.dispose();
            for (const skeleton of entries.skeletons) skeleton.dispose();
          });
          root.metadata = { modelSource: 'prefab' };
        } else entries.dispose();
      } catch (error) {
        console.warn(`Unable to instantiate ${blueprint.name}; using its procedural model.`, error);
      }
    }
  }
  if (!root) {
    root =
      blueprint.id === 'terrain_pad_01' && blueprint.foundationFootprint
        ? createConfiguredFoundation(blueprint.foundationFootprint, prefix, scene)
        : createProceduralBuilding(blueprint.proceduralPreset ?? 'generic', prefix, scene, lineage);
    root.metadata = { modelSource: 'procedural' };
  }

  if (type === 'powerpack' && blueprint.previewPowerpackModules && prefix.startsWith('ghost_'))
    syncPowerpack(root, { powerpackModules: blueprint.previewPowerpackModules });
  if (type === 'replicator') printArmFor(root);
  const materials = new Set<Material>();
  let bottom = Infinity;
  for (const mesh of root.getChildMeshes()) {
    if (root.metadata.modelSource === 'prefab') detailModel(mesh, true);
    mesh.computeWorldMatrix(true);
    if (mesh.getTotalVertices() > 0)
      bottom = Math.min(bottom, mesh.getBoundingInfo().boundingBox.minimumWorld.y);
    if (mesh.material) materials.add(mesh.material);
  }
  if (Number.isFinite(bottom)) {
    for (const node of root.getChildren()) {
      if (node instanceof TransformNode) node.position.y -= bottom;
    }
  }
  // Cloned materials still share the cached prefab's textures. Dispose materials,
  // never those textures, when a preview is cancelled or a building dismantled.
  root.onDisposeObservable.addOnce(() =>
    materials.forEach((material) => material.dispose(false, false))
  );
  // Turntables also render ghosts, but only world placement needs the throw guide.
  if (type === 'floodlight' && prefix.startsWith('ghost_' + blueprint.id + '_'))
    previewFloodlight(root);
  if (blueprint.previewScale && prefix.startsWith('ghost_'))
    root.scaling.set(
      blueprint.previewScale.width,
      blueprint.previewScale.height,
      blueprint.previewScale.width
    );
  return root;
}
