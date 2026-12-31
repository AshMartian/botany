import { watch } from 'vue';
import { useSurveyVisibility } from './SurveyVisibility';
import {
  Color3,
  Mesh,
  MeshBuilder,
  type PickingInfo,
  Ray,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { usePlayerStore } from '@/stores/playerStore';
import { activeOreFrame, oreToEngine } from '@/models/terrain/OreCoordinates';
import { oreWeightsAtPoint } from '@/models/terrain/OrePresentation';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import type { OreDeposit } from '@/models/terrain/UndergroundOre';
import { isOreItem } from '@/models/inventory/OreModels';
import { createOreRoverContents, createOreStorageContents } from './OreContentsPresentation';
export { oreWeightsAtPoint } from '@/models/terrain/OrePresentation';
const started = new WeakMap<Scene, OrePresentationService>();
/** getNormal() faces the ray even on ceilings; support needs the real triangle winding. */
function supportNormal(hit: PickingInfo): Vector3 | null {
  const mesh = hit.pickedMesh;
  const positions = mesh?.getVerticesData(VertexBuffer.PositionKind);
  if (!mesh || !positions || hit.faceId < 0) return null;
  const indices = mesh.getIndices();
  const triangle: Vector3[] = [];
  for (let corner = 0; corner < 3; corner++) {
    const index = indices?.length ? indices[hit.faceId * 3 + corner] : hit.faceId * 3 + corner;
    if (!Number.isInteger(index) || index < 0 || index * 3 + 2 >= positions.length) return null;
    triangle.push(
      Vector3.TransformCoordinates(Vector3.FromArray(positions, index * 3), mesh.getWorldMatrix())
    );
  }
  return Vector3.Cross(
    triangle[0].subtract(triangle[1]),
    triangle[2].subtract(triangle[1])
  ).normalize();
}
function surveyStake(scene: Scene, deposit: OreDeposit) {
  const root = new TransformNode(`ore-survey:${deposit.id}`, scene);
  root.metadata = { presentationOnly: true, oreBeacon: deposit.id, itemId: deposit.itemId };
  const metal = new StandardMaterial(root.name + '_metal', scene);
  metal.diffuseColor = Color3.FromHexString('#5d6d72');
  const marker = new StandardMaterial(root.name + '_marker', scene);
  marker.diffuseColor = Color3.FromHexString(deposit.itemId === 'iron_ore' ? '#bf5732' : '#eee1c1');
  marker.emissiveColor = marker.diffuseColor.scale(0.12);
  const base = MeshBuilder.CreateCylinder(
    root.name + '_foot',
    { diameter: 0.18, height: 0.035, tessellation: 8 },
    scene
  );
  base.position.y = 0.0175;
  const pole = MeshBuilder.CreateBox(
    root.name + '_post',
    { width: 0.028, height: 0.82, depth: 0.028 },
    scene
  );
  pole.position.y = 0.41;
  const flag = MeshBuilder.CreateBox(
    root.name + '_survey_flag',
    { width: 0.23, height: 0.18, depth: 0.025 },
    scene
  );
  flag.position.set(0.1, 0.76, 0);
  for (const mesh of [base, pole, flag]) {
    mesh.parent = root;
    mesh.material = mesh === flag ? marker : metal;
    mesh.isPickable = true;
    mesh.metadata = { presentationOnly: true, oreBeacon: deposit.id };
    mesh.checkCollisions = false;
  }
  root.onDisposeObservable.addOnce(() => {
    metal.dispose();
    marker.dispose();
  });
  return root;
}
/** Scene projection only. No discoveries, resource grants or stock reservations. */
export class OrePresentationService {
  private buildings = useBuildingStore();
  private production = useProductionStore();
  private beacons = new Map<string, TransformNode>();
  private contents = new Map<
    string,
    { parent: TransformNode; root: TransformNode; signature: string }
  >();
  private meshRevisions = new WeakMap<Mesh, string>();
  private signature = '';
  private revision = 0;
  private elapsed = 1;
  private survey = useSurveyVisibility();
  private stopSurvey: () => void;
  private observer;
  constructor(private scene: Scene) {
    this.stopSurvey = watch(this.survey.deposits, (shown) => {
      // Drop pickable flags on the same UI update as the contours. Re-acquire
      // the correct live terrain on the next frame when the scanner returns.
      if (!shown) this.clearBeacons();
      else this.elapsed = 1;
    });
    this.observer = scene.onBeforeRenderObservable.add(() => {
      this.elapsed += scene.getEngine().getDeltaTime() / 1000;
      if (this.elapsed < 0.25) return;
      this.elapsed = 0;
      this.refresh();
    });
    scene.onDisposeObservable.addOnce(() => this.dispose());
  }
  /** Public for deterministic scene QA; normal play refreshes at4Hz. */
  refresh() {
    if (this.scene.isDisposed) return;
    // Engine origin stays fixed while Terr-A walks. Display budgets follow the
    // actual local observer, not the origin used for geographic projection.
    const playerId = usePlayerStore().selfPlayerId;
    const foot = playerId ? this.scene.getMeshByName(`playerFoot_${playerId}`) : null;
    if (foot && !foot.isDisposed()) foot.computeWorldMatrix(true);
    const camera = this.scene.activeCamera;
    if (!foot && camera) camera.getViewMatrix(true);
    const candidate =
      foot && !foot.isDisposed() ? foot.getAbsolutePosition() : camera?.globalPosition;
    const focus =
      candidate && Number.isFinite(candidate.x) && Number.isFinite(candidate.z)
        ? candidate
        : Vector3.Zero();
    const deposits = this.production.ready
      ? Object.values(this.production.data.ore?.deposits ?? {})
      : [];
    const active = deposits.flatMap((deposit) => {
      if (deposit.spent >= deposit.capacity) return [];
      const center = oreToEngine(deposit);
      return center
        ? [{ ...deposit, center, surfaceY: deposit.surfaceY + center.y - deposit.center.y }]
        : [];
    });
    const signature = JSON.stringify([activeOreFrame(), active]);
    if (signature !== this.signature) {
      this.signature = signature;
      this.revision++;
    }
    // Only actual CSG faces carry ore tint; no solid ore geometry fills empty caves.
    for (const mesh of this.scene.meshes) {
      if (!(mesh instanceof Mesh) || !mesh.metadata?.volumetricTerrain || mesh.isDisposed())
        continue;
      const positions = mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!positions) continue;
      mesh.computeWorldMatrix(true);
      const matrix = mesh.getWorldMatrix(),
        key = `${this.revision}:${positions.length}:${matrix.asArray().join(',')}`;
      if (this.meshRevisions.get(mesh) === key) continue;
      const bounds = mesh.getBoundingInfo().boundingBox;
      const candidates = active.filter(
        (d) =>
          d.center.x + d.radius >= bounds.minimumWorld.x &&
          d.center.x - d.radius <= bounds.maximumWorld.x &&
          d.center.y + d.radius >= bounds.minimumWorld.y &&
          d.center.y - d.radius <= bounds.maximumWorld.y &&
          d.center.z + d.radius >= bounds.minimumWorld.z &&
          d.center.z - d.radius <= bounds.maximumWorld.z
      );
      const weights = new Float32Array((positions.length / 3) * 2),
        point = Vector3.Zero(),
        local = Vector3.Zero();
      for (let i = 0; i < positions.length; i += 3) {
        local.set(positions[i], positions[i + 1], positions[i + 2]);
        Vector3.TransformCoordinatesToRef(local, matrix, point);
        const values = oreWeightsAtPoint(candidates, point);
        weights[(i / 3) * 2] = values[0];
        weights[(i / 3) * 2 + 1] = values[1];
      }
      mesh.setVerticesData('tbOreWeights', weights, false, 2);
      this.meshRevisions.set(mesh, key);
    }
    const liveBeacons = new Set<string>();
    for (const deposit of this.survey.deposits.value ? active : []) {
      if (Math.hypot(deposit.center.x - focus.x, deposit.center.z - focus.z) > 96) continue;
      const hit = pickWorldRay(
        this.scene,
        new Ray(
          new Vector3(deposit.center.x, deposit.surfaceY + 2, deposit.center.z),
          Vector3.Down(),
          32
        ),
        (m) =>
          (m.metadata?.isTerrainChunk === true || m.metadata?.volumetricTerrain === true) &&
          m.isEnabled() &&
          m.isVisible &&
          m.visibility > 0
      );
      // Follow the nearest rendered ground down an open pit. Do not tunnel a
      // stake through an intact roof or plant one on a ceiling/vertical wall.
      const floor = hit?.pickedPoint;
      const normal = hit && supportNormal(hit);
      if (
        !floor ||
        !Number.isFinite(floor.y) ||
        !normal ||
        !Number.isFinite(normal.y) ||
        normal.y < 0.35
      )
        continue;
      liveBeacons.add(deposit.id);
      let beacon = this.beacons.get(deposit.id);
      if (!beacon || beacon.isDisposed()) {
        beacon = surveyStake(this.scene, deposit);
        this.beacons.set(deposit.id, beacon);
      }
      beacon.position.set(deposit.center.x, floor.y, deposit.center.z);
      const surveyFloorOffset = deposit.surfaceY - floor.y;
      beacon.metadata = {
        ...beacon.metadata,
        remaining: deposit.capacity - deposit.spent,
        surveyFloorOffset,
      };
      // Picked child meshes expose the same live, presentation-only reference.
      for (const mesh of beacon.getChildMeshes())
        mesh.metadata = { ...mesh.metadata, surveyFloorOffset };
    }
    for (const [id, root] of this.beacons)
      if (!liveBeacons.has(id)) {
        root.dispose();
        this.beacons.delete(id);
      }
    const liveContents = new Set<string>();
    if (this.production.ready)
      for (const site of this.buildings.placedBuildings) {
        if (site.blueprintId !== 'storage_depot_01' && site.blueprintId !== 'hauler_01') continue;
        const parent = this.scene.getTransformNodeByName(`placed_${site.id}_root`);
        if (!parent || parent.isDisposed()) continue;
        parent.computeWorldMatrix(true);
        const p = parent.getAbsolutePosition();
        if (Math.hypot(p.x - focus.x, p.z - focus.z) > 40) continue;
        const unit = this.production.data.units[site.id];
        const signature =
          site.blueprintId === 'storage_depot_01'
            ? JSON.stringify([unit?.stock.iron_ore ?? 0, unit?.stock.silica_ore ?? 0])
            : JSON.stringify(unit?.cargo ?? null);
        const hasOre =
          site.blueprintId === 'storage_depot_01'
            ? (unit?.stock.iron_ore ?? 0) > 0 || (unit?.stock.silica_ore ?? 0) > 0
            : !!unit?.cargo && isOreItem(unit.cargo.itemId) && unit.cargo.quantity > 0;
        if (!hasOre) continue;
        liveContents.add(site.id);
        let entry = this.contents.get(site.id);
        if (!entry || entry.parent !== parent || entry.signature !== signature) {
          entry?.root.dispose();
          const root =
            site.blueprintId === 'storage_depot_01'
              ? createOreStorageContents(parent, unit?.stock ?? {})
              : createOreRoverContents(parent, unit!.cargo!.itemId, unit!.cargo!.quantity);
          if (root) {
            entry = { parent, root, signature };
            this.contents.set(site.id, entry);
          }
        }
      }
    for (const [id, entry] of this.contents)
      if (!liveContents.has(id)) {
        entry.root.dispose();
        this.contents.delete(id);
      }
  }
  private clearBeacons() {
    for (const root of this.beacons.values()) root.dispose();
    this.beacons.clear();
  }
  dispose() {
    this.stopSurvey();
    if (this.observer) this.scene.onBeforeRenderObservable.remove(this.observer);
    this.clearBeacons();
    for (const entry of this.contents.values()) entry.root.dispose();
    this.contents.clear();
    started.delete(this.scene);
  }
}
export function startOrePresentation(scene: Scene) {
  let service = started.get(scene);
  if (!service) {
    service = new OrePresentationService(scene);
    started.set(scene, service);
  }
  return () => service!.dispose();
}
