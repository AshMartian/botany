import { structureUpgrade } from '@/models/building/StructureUpgrades';
import { DOME, lineage, validLineage } from '@/models/biology/Biosphere';
import { animateBiosphere } from './BiosphereView';
import { homePlanters } from '@/models/biology/HomePlanters';
import { mountHomePlanters } from './HomePlanterView';
import { toRaw, watch } from 'vue';
import { registerBuildingBounds } from '@/models/building/BuildingBounds';
import { FactoryFloor } from '@/models/building/FactoryFloor';
import { arrangeStorage } from '@/models/building/StorageCargo';
import { createPlacedArcology } from '@/models/building/Arcology';
import { useProductionStore } from '@/stores/productionStore';
import { mountDomeFurniture } from './DomeFurnishingView';
import { arrangeHabitat } from '@/models/building/HabitatInterior';
import { useColonyStore } from '@/stores/colonyStore';
import { defaultLayout } from './CrewRoute';
import { Scene, Vector3, Quaternion, AbstractMesh, TransformNode } from '@babylonjs/core';
import { useBuildingStore, PlacedBuildingData } from '@/stores/buildingStore';
import { placedStructure } from './IndustrialInstances';
import WorldManager from '@/models/terrain/WorldManager';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';

export default class BuildingSpawnService {
  private static spawnedRoots = new Map<string, TransformNode>();
  private static pendingSpawns = new Map<string, symbol>();

  /** Rebase cached engine coordinates and meshes when prototype travel moves the world origin. */
  static rebaseBuildings(previousOrigin: Vector3): void {
    const origin = WorldManager.getGlobalPlayerPosition();
    for (const building of useBuildingStore().placedBuildings) {
      const position = building.globalPosition
        ? WorldManager.toEngine(
            new Vector3(
              building.globalPosition.x,
              building.globalPosition.y,
              building.globalPosition.z
            )
          )
        : new Vector3(
            building.position.x + previousOrigin.x - origin.x,
            building.position.y,
            building.position.z + previousOrigin.z - origin.z
          );
      building.position = { x: position.x, y: position.y, z: position.z };
      const root = this.spawnedRoots.get(building.id);
      if (root && !root.isDisposed()) {
        root.position.copyFrom(position);
        root.computeWorldMatrix(true);
        for (const mesh of root.getChildMeshes()) mesh.computeWorldMatrix(true);
      }
    }
  }

  private static repairLegacyAnchor(
    store: ReturnType<typeof useBuildingStore>,
    site: PlacedBuildingData
  ): boolean {
    if (site.anchorVersion === 2) return false;
    const foundation =
      site.blueprintId === 'terrain_pad_01'
        ? undefined
        : store.placedBuildings.find(
            (other) => other.id === site.foundationId && other.blueprintId === 'terrain_pad_01'
          );
    // Read a legacy foundation's support without marking it repaired: its own
    // mesh and durable record must be updated independently of save order.
    const base = foundation
      ? foundation.anchorVersion === 2
        ? foundation.position.y
        : window.terrainManager?.sampleHeightAtEngine(foundation.position.x, foundation.position.z)
            ?.y
      : window.terrainManager?.sampleHeightAtEngine(site.position.x, site.position.z)?.y;
    const height = base === undefined ? undefined : base + (foundation ? 0.32 : 0);
    if (height === undefined || !Number.isFinite(height)) return false;
    site.position.y = height;
    if (site.globalPosition) site.globalPosition.y = height;
    site.anchorVersion = 2;
    return true;
  }

  /** Repair distant legacy pivots after their support terrain becomes available. */
  static reconcileLegacyAnchors(): void {
    const store = useBuildingStore(),
      repaired: string[] = [];
    for (const site of store.placedBuildings) {
      if (!this.repairLegacyAnchor(store, site)) continue;
      repaired.push(site.id);
      const root = this.spawnedRoots.get(site.id);
      if (root && !root.isDisposed()) {
        root.position.y = site.position.y;
        root.computeWorldMatrix(true);
        for (const mesh of root.getChildMeshes()) mesh.computeWorldMatrix(true);
      }
    }
    if (repaired.length)
      void store
        .saveIrrigation(repaired)
        .catch((error) => console.warn('Could not save repaired building anchors', error));
  }

  static despawnSingleBuilding(scene: Scene, buildingId: string): void {
    this.pendingSpawns.delete(buildingId);
    const tracked = this.spawnedRoots.get(buildingId);
    if (tracked && !tracked.isDisposed()) {
      tracked.dispose(false, false);
    }
    this.spawnedRoots.delete(buildingId);
    const collisions = globalThis.collisions;
    if (collisions)
      collisions.listCollisions = collisions.listCollisions.filter(
        (mesh) => mesh.metadata?.buildingId !== buildingId || mesh.getScene() !== toRaw(scene)
      );

    // Fallback cleanup if any scene nodes carry matching buildingId metadata
    const matchingNodes = scene.transformNodes.filter(
      (node) => node.metadata?.type === 'placedBuilding' && node.metadata?.buildingId === buildingId
    );
    for (const node of matchingNodes) {
      if (!node.isDisposed()) {
        node.dispose(false, false);
      }
    }
    const matchingMeshes = scene.meshes.filter(
      (mesh) => mesh.metadata?.type === 'placedBuilding' && mesh.metadata?.buildingId === buildingId
    );
    for (const mesh of matchingMeshes) {
      if (!mesh.isDisposed()) {
        mesh.dispose(false, false);
      }
    }
  }

  static async spawnPlacedBuildings(
    scene: Scene,
    buildingStore: ReturnType<typeof useBuildingStore>
  ): Promise<void> {
    const buildingsToSpawn = buildingStore.placedBuildings;
    console.log(`Attempting to spawn ${buildingsToSpawn.length} saved buildings...`);
    await Promise.all(
      buildingsToSpawn.map((b) => this.spawnSingleBuilding(scene, buildingStore, b))
    );
    console.log('Finished initial spawning of placed buildings.');
  }

  static async spawnSingleBuilding(
    scene: Scene,
    buildingStore: ReturnType<typeof useBuildingStore>,
    buildingData: PlacedBuildingData
  ): Promise<void> {
    console.log(
      `  - Spawning: ${buildingData.blueprintId} (ID: ${buildingData.id}) at ${JSON.stringify(
        buildingData.position
      )}`
    );

    const blueprint = buildingStore.availableBlueprints.find(
      (bp) => bp.id === buildingData.blueprintId
    );
    if (!blueprint) {
      console.warn(
        `  - Could not find blueprint definition for ${buildingData.blueprintId}. Skipping.`
      );
      return;
    }

    scene = toRaw(scene);
    const existing = this.spawnedRoots.get(buildingData.id);
    if (existing && !existing.isDisposed() && existing.getScene() === scene) return;
    const token = Symbol(buildingData.id);
    this.pendingSpawns.set(buildingData.id, token);
    try {
      const modular =
        buildingData.blueprintId === 'industrial_factory_01' && buildingData.factoryLayout === 1;
      const instanceRoot = modular
        ? createPlacedArcology(scene, `placed_${buildingData.id}`, 'industrial_factory', true)
        : await placedStructure(
            {
              ...blueprint,
              floorPlan: buildingData.floorPlan,
              foundationFootprint: buildingData.foundationFootprint,
            },
            `placed_${buildingData.id}`,
            scene,
            buildingData.blueprintId === DOME
              ? buildingData.lineage && validLineage(buildingData.lineage)
                ? buildingData.lineage
                : lineage(buildingData.id)
              : undefined
          );
      if (scene.isDisposed || this.pendingSpawns.get(buildingData.id) !== token) {
        instanceRoot.dispose(false, false);
        return;
      }

      // Planet-anchored saves project into the current local terrain frame.
      if (buildingData.globalPosition) {
        const global = buildingData.globalPosition;
        const engine = WorldManager.toEngine(new Vector3(global.x, global.y, global.z));
        buildingData.position = { x: engine.x, y: engine.y, z: engine.z };
      }
      if (this.repairLegacyAnchor(buildingStore, buildingData)) {
        void buildingStore
          .saveIrrigation([buildingData.id])
          .catch((error) => console.warn('Could not save repaired building anchor', error));
      }
      instanceRoot.position = new Vector3(
        buildingData.position.x,
        buildingData.position.y,
        buildingData.position.z
      );

      if (!instanceRoot.rotationQuaternion) {
        instanceRoot.rotationQuaternion = Quaternion.Identity();
      }
      instanceRoot.rotationQuaternion.copyFromFloats(
        buildingData.rotation.x,
        buildingData.rotation.y,
        buildingData.rotation.z,
        buildingData.rotation.w
      );

      const buildingMetadata = {
        buildingId: buildingData.id,
        type: 'placedBuilding',
        blueprintId: buildingData.blueprintId,
      };

      instanceRoot.metadata = { ...instanceRoot.metadata, ...buildingMetadata };
      this.spawnedRoots.set(buildingData.id, instanceRoot);
      if (buildingData.blueprintId === 'habitat_dome_01') {
        const home = instanceRoot,
          colony = useColonyStore();
        const stop = watch(
          () => colony.data.layouts[buildingData.id] ?? defaultLayout,
          (layout) => arrangeHabitat(home, layout),
          { immediate: true }
        );
        home.onDisposeObservable.addOnce(() => stop());
        mountDomeFurniture(home, buildingData);
      }
      if (structureUpgrade(buildingData)) {
        const stop = watch(
          () =>
            structureUpgrade(
              buildingStore.placedBuildings.find((s) => s.id === buildingData.id) ?? buildingData
            ),
          (stage) => {
            if (stage) instanceRoot.scaling.set(stage.width, stage.height, stage.width);
          },
          { immediate: true }
        );
        instanceRoot.onDisposeObservable.addOnce(stop);
      }
      instanceRoot.setEnabled(true);

      // Ensure all intermediate nodes in the hierarchy are enabled
      for (const descendant of instanceRoot.getDescendants(false)) {
        descendant.setEnabled(true);
      }

      const meshesForCollision: AbstractMesh[] = [];
      if (instanceRoot instanceof AbstractMesh) {
        instanceRoot.isVisible = true;
        instanceRoot.isPickable = true;
        instanceRoot.receiveShadows = true;
        registerObjectShadow(instanceRoot);
        instanceRoot.checkCollisions = true;
        if (instanceRoot.getTotalVertices() > 0) {
          meshesForCollision.push(instanceRoot);
        }
      }

      const childMeshes = instanceRoot.getChildMeshes(false);
      for (const mesh of childMeshes) {
        mesh.setEnabled(true);
        mesh.isVisible = true;
        mesh.isPickable = true;
        mesh.receiveShadows = true;
        registerObjectShadow(mesh);
        mesh.checkCollisions = true;
        mesh.metadata = { ...(mesh.metadata || {}), ...buildingMetadata };
        if (mesh.metadata.decorative) {
          mesh.isPickable = mesh.checkCollisions = false;
        } else if (mesh.getTotalVertices() > 0) meshesForCollision.push(mesh);
      }

      // Compute world matrices on root and all children before registering collisions
      instanceRoot.computeWorldMatrix(true);
      for (const mesh of childMeshes) {
        mesh.computeWorldMatrix(true);
      }

      if (!blueprint.prefabPath)
        registerBuildingBounds(instanceRoot, meshesForCollision, blueprint.proceduralPreset);

      if (meshesForCollision.length > 0) {
        globalThis.collisions?.appendCollisionByMeshes(meshesForCollision, true);
        // Guarantee placed structure meshes remain enabled, visible, and interactive
        for (const mesh of meshesForCollision) {
          mesh.setEnabled(true);
          mesh.isVisible = true;
          mesh.isPickable = true;
          mesh.receiveShadows = true;
          mesh.checkCollisions = true;
        }
      }

      animateBiosphere(instanceRoot, buildingData);
      if (homePlanters(buildingData).length) {
        const production = useProductionStore();
        mountHomePlanters(instanceRoot, () => production.data.biology?.planters?.[buildingData.id]);
      }
      if (modular || buildingData.blueprintId === 'storage_depot_01') {
        const production = useProductionStore();
        const floor = modular ? new FactoryFloor(instanceRoot) : undefined;
        const stop = watch(
          () => production.data.units[buildingData.id],
          (unit) => {
            if (floor) floor.sync(toRaw(unit));
            else arrangeStorage(instanceRoot, toRaw(unit?.stock ?? {}));
          },
          { immediate: true }
        );
        instanceRoot.onDisposeObservable.addOnce(stop);
      }
      console.log(`  - Successfully spawned: ${buildingData.id} (${blueprint.name})`);
    } catch (error) {
      console.error(`  - Error spawning building ${buildingData.id} (${blueprint.name}):`, error);
    } finally {
      if (this.pendingSpawns.get(buildingData.id) === token)
        this.pendingSpawns.delete(buildingData.id);
    }
  }
}
