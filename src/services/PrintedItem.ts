import {
  MeshBuilder,
  PBRMaterial,
  Plane,
  TransformNode,
  Vector3,
  type Scene,
} from '@babylonjs/core';
import { ITEM_ICON_SPECS } from '@/models/inventory/ItemIconRegistry';
import Prefabs from '@/models/scene/Prefabs';

/** Presentation models use the same sources as the item icons, never live inventory entities. */
export async function createPrintedItem(itemId: string, scene: Scene): Promise<TransformNode> {
  const source = ITEM_ICON_SPECS.find(
    (s) => s.itemIds.includes(itemId) || s.fileStem === itemId
  )?.source;
  let model: TransformNode | undefined;
  if (source?.kind === 'studio-prop') {
    const { createStudioProp } = await import('@/tools/iconStudioModels');
    if (scene.isDisposed) throw Error('Print scene disposed');
    model = createStudioProp(source.propId, scene);
  } else if (source?.kind === 'procedural-building') {
    const { createProceduralBuilding } = await import(
      '@/models/building/ProceduralBuildingBuilder'
    );
    if (scene.isDisposed) throw Error('Print scene disposed');
    model = createProceduralBuilding(source.preset, 'printed_' + itemId, scene);
  } else if (source?.kind === 'prefab') {
    const container = await Prefabs.loadAssetContainer(source.prefabPath);
    if (scene.isDisposed) throw Error('Print scene disposed');
    if (container) {
      model = new TransformNode('printed_' + itemId, scene);
      const entries = container.instantiateModelsToScene((n) => 'printed_' + n, true, {
        doNotInstantiate: true,
      });
      for (const n of entries.rootNodes) n.parent = model;
      model.onDisposeObservable.addOnce(() => {
        for (const group of entries.animationGroups) group.dispose();
        for (const skeleton of entries.skeletons) skeleton.dispose();
      });
    }
  }
  if (!model) {
    model = new TransformNode('printed_' + itemId, scene);
    const billet = MeshBuilder.CreateBox(
      'print-billet',
      { width: 0.3, height: 0.18, depth: 0.23 },
      scene
    );
    billet.parent = model;
    billet.position.y = 0.09;
    const mat = new PBRMaterial('print-billet-material', scene);
    mat.albedoColor.set(0.5, 0.62, 0.69);
    mat.metallic = 0.65;
    mat.roughness = 0.4;
    billet.material = mat;
    model.metadata = { fallback: true };
  }
  const wrapper = new TransformNode('print_preview_' + itemId, scene);
  model.parent = wrapper;
  const { min, max } = model.getHierarchyBoundingVectors(true);
  const size = max.subtract(min);
  const scale = 0.42 / Math.max(size.x, size.y, size.z, 0.001);
  model.scaling.scaleInPlace(scale);
  model.position.set(
    (-(min.x + max.x) * scale) / 2,
    -min.y * scale,
    (-(min.z + max.z) * scale) / 2
  );
  wrapper.metadata = {
    itemId,
    height: size.y * scale,
    width: size.x * scale,
    depth: size.z * scale,
    fallback: !!model.metadata?.fallback,
  };
  const materials = new Set<PBRMaterial>();
  for (const mesh of wrapper.getChildMeshes()) {
    mesh.isPickable = false;
    mesh.checkCollisions = false;
    if (mesh.material instanceof PBRMaterial) materials.add(mesh.material);
    // Tiny printing sparks from a kit's own model are not part of its solid miniature.
    if (mesh.name.endsWith('_print_sparks')) mesh.setEnabled(false);
  }
  wrapper.onDisposeObservable.addOnce(() => {
    materials.forEach((m) => m.dispose(false, false));
  });
  return wrapper;
}

const layerNormal = Vector3.Up();
/** Slice the true geometry; never squash a finished object to fake layer growth. */
export function revealPrintedLayers(model: TransformNode, height: number) {
  model.computeWorldMatrix(true);
  const matrix = model.getWorldMatrix();
  const plane = Plane.FromPositionAndNormal(
    Vector3.TransformCoordinates(new Vector3(0, height, 0), matrix),
    Vector3.TransformNormal(layerNormal, matrix).normalize()
  );
  for (const mesh of model.getChildMeshes()) {
    if (mesh.material) mesh.material.clipPlane = plane;
  }
}
