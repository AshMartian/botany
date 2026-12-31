import { localGrowLight } from '@/models/building/GrowLamps';
import type { TransformNode } from '@babylonjs/core';
import { watch } from 'vue';
import type { PlacedBuildingData } from '@/stores/buildingStore';
import { domeFloorY, domeItems, domeScale } from '@/models/building/DomeFurniture';
import { createFurnishing } from '@/models/building/ModularTower';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';

// HabitatLOD toggles the opaque shell when its shared interior opens or closes.
// Keep custom pieces out of that shared template and away from distant homes.
export function mountDomeFurniture(root: TransformNode, current: () => PlacedBuildingData) {
  const shell = root.getChildMeshes().find((m) => m.metadata?.glazedHabitat);
  const models: TransformNode[] = [];
  function refresh() {
    for (const model of models) model.dispose();
    models.length = 0;
    if (root.isDisposed() || shell?.isEnabled(false)) return;
    const site = current();
    for (const [index, item] of domeItems(site).entries()) {
      const model = createFurnishing(
        root.getScene(),
        item.kind,
        root.name + '_furniture_' + index,
        item.settings
      );
      model.parent = root;
      model.position.set(item.x, domeFloorY, item.z);
      model.rotation.y = (item.turn * Math.PI) / 2;
      model.scaling.setAll(domeScale);
      for (const mesh of model.getChildMeshes()) {
        localGrowLight(root, mesh);
        // These pieces occupy protected alcoves. They provide neither production
        // plots nor new collision surfaces in the crew's walking lanes.
        mesh.metadata = {
          buildingId: site.id,
          blueprintId: site.blueprintId,
          decorative: true,
          domeFurniture: true,
          domeIndex: index,
        };
        mesh.isPickable = mesh.checkCollisions = false;
        mesh.receiveShadows = true;
        mesh.computeWorldMatrix(true);
        registerObjectShadow(mesh);
      }
      models.push(model);
    }
  }
  const stop = watch(() => current().domeFurniture, refresh, { immediate: true });
  const observer = shell?.onEnabledStateChangedObservable.add(refresh);
  root.onDisposeObservable.addOnce(() => {
    stop();
    observer?.remove();
  });
}
