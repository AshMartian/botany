import { toRaw } from 'vue';
import { gaugeInstances } from './GaugeInstances';
import {
  Color3,
  Mesh,
  MeshBuilder,
  StandardMaterial,
  TransformNode,
  type Scene,
} from '@babylonjs/core';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import {
  STORAGE_GROUPS,
  storagePresentation,
  type StoragePresentation,
} from '@/models/machines/StoragePresentation';

function buildDisplay(root: TransformNode) {
  const scene = root.getScene();
  const materials = new Map<string, StandardMaterial>();
  const material = (hex: string) => {
    const existing = materials.get(hex);
    if (existing) return existing;
    const m = new StandardMaterial(root.name + '_' + hex.slice(1), scene);
    m.diffuseColor = Color3.FromHexString(hex);
    m.emissiveColor = m.diffuseColor.scale(0.3);
    m.specularColor = Color3.Black();
    materials.set(hex, m);
    return m;
  };
  const box = (
    name: string,
    x: number,
    y: number,
    z: number,
    width: number,
    height: number,
    hex: string
  ) => {
    const mesh = MeshBuilder.CreateBox(
      root.name + '_' + name,
      { width, height, depth: 0.012 },
      scene
    );
    mesh.position.set(x, y, z);
    mesh.parent = root;
    mesh.material = material(hex);
    // An instrument is not a new collision or interaction target.
    mesh.isPickable = false;
    return mesh;
  };
  for (const side of [-1, 1]) {
    const z = side * 1.11;
    // Single-bar display is occupancy, with 25/50/75% marks; three bars show composition.
    box('capacity_back_' + side, -0.85, 0.79, z, 0.67, 0.29, '#122331');
    box('capacity_track_' + side, -0.85, 0.79, z + side * 0.014, 0.59, 0.12, '#3f5460');
    const fill = box('capacity_fill_' + side, -0.85, 0.79, z + side * 0.028, 0.59, 0.12, '#72d7f2');
    fill.metadata = { storageGauge: 'capacity', side };
    for (const tick of [-0.25, 0, 0.25])
      box(
        'tick_' + side + '_' + tick,
        -0.85 + 0.59 * tick,
        0.79,
        z + side * 0.042,
        0.008,
        0.14,
        '#122331'
      );
    box('groups_back_' + side, 0.85, 0.79, z, 0.67, 0.29, '#122331');
    STORAGE_GROUPS.forEach((group, index) => {
      const y = 0.875 - index * 0.085;
      box(group.id + '_track_' + side, 0.85, y, z + side * 0.014, 0.59, 0.052, '#3f5460');
      const mesh = box(
        group.id + '_fill_' + side,
        0.85,
        y,
        z + side * 0.028,
        0.59,
        0.052,
        group.color
      );
      mesh.metadata = { storageGauge: group.id, side };
    });
  }
  // Merge backgrounds/ticks locally before attaching to a placed/rebased building.
  // Two static batches and eight changing bars cap a zone's extra draws at ten.
  for (const m of materials.values()) {
    const staticParts = root
      .getChildMeshes()
      .filter(
        (mesh): mesh is Mesh =>
          mesh instanceof Mesh && mesh.material === m && !mesh.metadata?.storageGauge
      );
    if (staticParts.length < 2) continue;
    const batch = Mesh.MergeMeshes(staticParts, true, true);
    if (batch) {
      batch.parent = root;
      batch.isPickable = false;
    }
  }
  root.onDisposeObservable.addOnce(() => materials.forEach((m) => m.dispose()));
}
/** External instrument panels on sealed crates. Both faces show the whole zone, not extra stock. */
export function createStorageDisplay(parent: TransformNode) {
  const root = gaugeInstances(parent, 'storage_display', buildDisplay);
  root.metadata = { presentationOnly: true, inventoryScope: 'whole-zone' };
  const bars = root.getChildMeshes().filter((m) => m.metadata?.storageGauge);
  const fillBars = bars.filter((m) => m.metadata.storageGauge === 'capacity');
  const groupBars = bars
    .filter((m) => m.metadata.storageGauge !== 'capacity')
    .map((mesh) => ({
      mesh,
      index: STORAGE_GROUPS.findIndex((group) => group.id === mesh.metadata.storageGauge),
      side: mesh.metadata.side,
    }));
  const setBar = (mesh: TransformNode, center: number, fraction: number, side: number) => {
    mesh.setEnabled(fraction > 0);
    mesh.scaling.x = Math.max(0.0001, fraction);
    // Read left-to-right when looking at either side of the structure.
    mesh.position.x = center + (side * (0.59 * (1 - fraction))) / 2;
  };
  return {
    root,
    update(snapshot: StoragePresentation) {
      root.metadata = {
        ...root.metadata,
        used: snapshot.used,
        capacity: snapshot.capacity,
        free: snapshot.free,
        fill: snapshot.fill,
        overflow: snapshot.overflow,
        groups: snapshot.groups.map(({ id, quantity }) => ({ id, quantity })),
      };
      for (const fill of fillBars) setBar(fill, -0.85, snapshot.fill, fill.metadata.side);
      for (const { mesh, index, side } of groupBars)
        setBar(mesh, 0.85, snapshot.groups[index].fill, side);
    },
  };
}
const started = new WeakSet<Scene>();
/** Render adapter only. Authoritative stock and custody remain in production transactions. */
export function startStoragePresentation(scene: Scene) {
  if (started.has(scene)) return;
  started.add(scene);
  const buildings = useBuildingStore(),
    production = useProductionStore();
  const displays = new Map<
    string,
    { parent: TransformNode; display: ReturnType<typeof createStorageDisplay>; signature: string }
  >();
  // Refresh immediately, then offset gauge work within the 200 ms cycle.
  let elapsed: number | undefined;
  const observer = scene.onBeforeRenderObservable.add(() => {
    if (scene.isDisposed || document.hidden) return;
    if (elapsed === undefined) elapsed = 0.05;
    else {
      elapsed += scene.getEngine().getDeltaTime() / 1000;
      if (elapsed < 0.2) return;
      elapsed %= 0.2;
    }
    const live = new Set<string>();
    for (const site of toRaw(buildings.placedBuildings)) {
      if (site.blueprintId !== 'storage_depot_01') continue;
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
        entry = { parent, display: createStorageDisplay(parent), signature: '' };
        displays.set(site.id, entry);
      }
      // The external gauge shows buffered stock only; no path/flight work each frame.
      const signature = JSON.stringify([
        production.ready,
        toRaw(production.data).units[site.id]?.stock,
      ]);
      if (signature !== entry.signature) {
        const snapshot = storagePresentation(site, toRaw(production.data));
        entry.display.root.setEnabled(production.ready);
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
