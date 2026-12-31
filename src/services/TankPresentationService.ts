import { pendingWater } from '@/models/machines/UtilityTransfers';
import { tankCapacity } from '@/models/building/StructureUpgrades';
import { toRaw } from 'vue';
import { gaugeInstances } from './GaugeInstances';
import { Color3, MeshBuilder, StandardMaterial, TransformNode, type Scene } from '@babylonjs/core';
import { TANK } from '@/models/machines/Irrigation';
import { tankPresentation, type TankPresentation } from '@/models/machines/TankPresentation';
import { useBuildingStore } from '@/stores/buildingStore';
import { useColonyStore } from '@/stores/colonyStore';
import { useProductionStore } from '@/stores/productionStore';

function buildDisplay(root: TransformNode) {
  const scene = root.getScene();
  const dark = new StandardMaterial(root.name + '_track', scene);
  dark.diffuseColor = Color3.FromHexString('#122331');
  dark.specularColor = Color3.Black();
  const water = new StandardMaterial(root.name + '_water', scene);
  water.diffuseColor = Color3.FromHexString('#72d7f2');
  water.emissiveColor = water.diffuseColor.scale(0.3);
  water.specularColor = Color3.Black();
  for (const side of [-1, 1]) {
    const backing = MeshBuilder.CreateBox(
      root.name + '_track_' + side,
      { width: 0.12, height: 1.56, depth: 0.02 },
      scene
    );
    backing.parent = root;
    backing.position.set(0, 1.38, side * 1.365);
    backing.material = dark;
    backing.isPickable = false;
    const fill = MeshBuilder.CreateBox(
      root.name + '_fill_' + side,
      { width: 0.08, height: 1.5, depth: 0.012 },
      scene
    );
    fill.parent = root;
    fill.position.set(0, 1.38, side * 1.385);
    fill.material = water;
    fill.isPickable = false;
    fill.metadata = { tankGauge: true, side };
  }
  root.onDisposeObservable.addOnce(() => {
    dark.dispose();
    water.dispose();
  });
}
/** A read-only sight gauge covers the vessel's previous permanently-full blue strip. */
export function createTankDisplay(parent: TransformNode) {
  const root = gaugeInstances(parent, 'tank_display', buildDisplay);
  const bars = root.getChildMeshes().filter((m) => m.metadata?.tankGauge);
  return {
    root,
    update(snapshot: TankPresentation) {
      root.metadata = { presentationOnly: true, unit: 'litres', ...snapshot };
      for (const bar of bars) {
        bar.setEnabled(snapshot.fill > 0);
        bar.scaling.y = Math.max(0.0001, snapshot.fill);
        bar.position.y = 0.63 + (1.5 * snapshot.fill) / 2;
      }
    },
  };
}
const started = new WeakSet<Scene>();
/** No changes to water stocks, receipts, outbox, reservations or simulation clocks. */
export function startTankPresentation(scene: Scene) {
  if (started.has(scene)) return;
  started.add(scene);
  const buildings = useBuildingStore(),
    colony = useColonyStore(),
    production = useProductionStore();
  const displays = new Map<
    string,
    {
      parent: TransformNode;
      display: ReturnType<typeof createTankDisplay>;
      signature: string;
    }
  >();
  // Refresh immediately, then offset gauge work within the 200 ms cycle.
  let elapsed: number | undefined;
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (scene.isDisposed || document.hidden) return;
    if (elapsed === undefined) elapsed = 0.15;
    else {
      elapsed += scene.getEngine().getDeltaTime() / 1000;
      if (elapsed < 0.2) return;
      elapsed %= 0.2;
    }
    const live = new Set<string>();
    for (const site of toRaw(buildings.placedBuildings)) {
      if (site.blueprintId !== TANK) continue;
      const cached = displays.get(site.id)?.parent;
      const parent =
        cached && !cached.isDisposed()
          ? cached
          : scene.getTransformNodeByName(`placed_${site.id}_root`);
      if (!parent || parent.isDisposed()) continue;
      live.add(site.id);
      let entry = displays.get(site.id);
      if (!entry || entry.parent !== parent) {
        if (entry && !entry.display.root.isDisposed()) entry.display.root.dispose();
        entry = { parent, display: createTankDisplay(parent), signature: '' };
        displays.set(site.id, entry);
      }
      const snapshot = tankPresentation({
        id: site.id,
        capacity: tankCapacity(site),
        stored: colony.data.stored,
        credits: pendingWater(production.data),
        receipts: colony.data.waterReceipts,
      });
      const signature = JSON.stringify(snapshot);
      if (signature !== entry.signature) {
        entry.display.update(snapshot);
        entry.signature = signature;
      }
    }
    for (const [id, entry] of displays) {
      if (live.has(id)) continue;
      if (!entry.display.root.isDisposed()) entry.display.root.dispose();
      displays.delete(id);
    }
  });
  const stop = () => {
    if (observer) scene.onBeforeRenderObservable.remove(observer);
    for (const { display } of displays.values())
      if (!display.root.isDisposed()) display.root.dispose();
    displays.clear();
    started.delete(scene);
  };
  scene.onDisposeObservable.addOnce(stop);
  return stop;
}
