import { localPosition } from '@/models/machines/Spatial';
import { coatedMetal } from '@/models/scene/SurfaceMaterials';
import { MeshBuilder, Scene } from '@babylonjs/core';
import { useProductionStore } from '@/stores/productionStore';
import { useRecoveryStore } from '@/stores/recoveryStore';
import WorldManager from '@/models/terrain/WorldManager';
import crosshair, { type InteractionHandler } from './CrosshairService';
const started = new WeakSet<Scene>();
export function startRecovery(scene: Scene) {
  if (started.has(scene)) return;
  started.add(scene);
  const material = coatedMetal(scene, 'reclaimed-materials', '#e8ad44');
  const kitMaterial = coatedMetal(scene, 'packed-structure', '#4dbada');
  const boxes = new Map<string, ReturnType<typeof MeshBuilder.CreateBox>>();
  const handler: InteractionHandler = {
    icon: 'collect',
    priority: 9,
    canInteract: (hit) => !!hit?.pickedMesh?.metadata?.recoveryId,
    getInteractionText: (hit) => [
      hit?.pickedMesh?.metadata?.packed
        ? 'Collect packed structure'
        : 'Collect reclaimed materials',
      'F',
      9,
    ],
    onInteract: (hit, key) => {
      if (key && key.toUpperCase() !== 'F') return;
      const id = hit?.pickedMesh?.metadata?.recoveryId;
      if (id) void useRecoveryStore().collect(id);
    },
  };
  crosshair.registerInteractionHandler(handler);
  const observer = scene.onBeforeRenderObservable.add(() => {
    const origin = WorldManager.getSpatialOrigin(),
      claims = Object.values(useProductionStore().data.recovery ?? {}),
      live = new Set<string>();
    for (const claim of claims) {
      if (claim.phase !== 'ready' || (!claim.kit && !Object.keys(claim.stock).length)) continue;
      live.add(claim.id);
      let box = boxes.get(claim.id);
      if (!box) {
        box = MeshBuilder.CreateBox(
          'recovery_' + claim.id,
          { width: 1, height: 0.55, depth: 0.85 },
          scene
        );
        box.material = claim.kit ? kitMaterial : material;
        box.metadata = { recoveryId: claim.id, packed: !!claim.kit };
        boxes.set(claim.id, box);
      }
      const { x, z } = localPosition(claim.position, origin),
        height = window.terrainManager?.sampleHeightAtEngine(x, z);
      box.setEnabled(!!height);
      if (height) box.position.set(x, height.y + 0.275, z);
    }
    for (const [id, box] of boxes)
      if (!live.has(id)) {
        box.dispose();
        boxes.delete(id);
      }
  });
  scene.onDisposeObservable.addOnce(() => {
    if (observer) scene.onBeforeRenderObservable.remove(observer);
    crosshair.unregisterInteractionHandler(handler);
    boxes.clear();
    material.dispose();
    kitMaterial.dispose();
    started.delete(scene);
  });
}
