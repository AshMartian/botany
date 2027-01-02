import { followFloodlight } from './ColonyLighting';
import { mountFixture } from '@/models/scene/ColonyLights';
import { lampKw } from '@/models/machines/GrowLights';
import { localGrowLight, setGrowLights } from '@/models/building/GrowLamps';
import { growLightLevel } from '@/stores/growLights';
import type { RoomOwner } from './saves';
import { structureUpgrade } from '@/models/building/StructureUpgrades';
import * as requireTopology from '@/models/terrain/PlanetTopology';
import { DOME, lineage, validLineage } from '@/models/biology/Biosphere';
import { animateBiosphere } from './BiosphereView';
import { mountSoyHarvester } from '@/models/building/SoyHarvester';
import { homePlanters } from '@/models/biology/HomePlanters';
import { soyCups } from '@/models/biology/SoyView';
import { mountHomePlanters } from './HomePlanterView';
import { toRaw, watch, watchEffect } from 'vue';
import { registerBuildingBounds } from '@/models/building/BuildingBounds';
import { FactoryFloor } from '@/models/building/FactoryFloor';
import { syncPowerpack } from '@/models/building/PowerpackModel';
import { POWERPACK, powerpackModules } from '@/models/machines/Powerpack';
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

// Match retained sites once, leaving only removals. Room watchers need no
// visitor because the authoritative view alone spawns additions.
export function removedSites<T extends { id: string }>(
  previous: readonly T[],
  current: readonly T[],
  visit?: (site: T, prior?: T) => void
) {
  const prior = new Map(previous.map((site) => [site.id, site]));
  for (const site of current) {
    visit?.(site, prior.get(site.id));
    prior.delete(site.id);
  }
  return prior.keys();
}

export default class BuildingSpawnService {
  private static spawnedRoots = new Map<string, TransformNode>();
  private static pendingSpawns = new Map<string, symbol>();

  /** Version the known legacy local cap layout once; never invent an origin for unanchored saves. */
  static migrateCapAnchor(site: PlacedBuildingData): boolean {
    if (
      !site.globalPosition ||
      (site.surfaceFrameVersion === 2 && !site.legacyCapAnchor) ||
      site.legacyCapAnchor?.referenceOrigin
    )
      return false;
    const { chartAt, projectTerrain, unprojectTerrain } = requireTopology;
    const backup = site.legacyCapAnchor ?? {
      position: { ...site.position },
      globalPosition: { ...site.globalPosition },
    };
    const legacyOrigin = {
        x: backup.globalPosition.x - backup.position.x,
        z: backup.globalPosition.z - backup.position.z,
      },
      chart = chartAt(legacyOrigin);
    if (chart === 'raster' || Math.hypot(backup.position.x, backup.position.z) > 2048) return false;
    const pinned = useColonyStore().data.waterFrame?.origin;
    const reference = pinned && chartAt(pinned) === chart ? pinned : legacyOrigin;
    const origin = projectTerrain(reference, chart);
    const point = unprojectTerrain(
      {
        x: origin.x + backup.globalPosition.x - reference.x,
        z: origin.z + backup.globalPosition.z - reference.z,
      },
      chart
    );
    site.legacyCapAnchor = { ...backup, referenceOrigin: { ...reference } };
    site.globalPosition = { ...point, y: site.globalPosition.y };
    site.surfaceFrameVersion = 2;
    return true;
  }

  // Keep the same instances, interaction metadata and physics membership alive during a move.
  // Babylon updates child bounds lazily. A pick or rover ray can run before the next render.
  private static applyPose(root: TransformNode, data: PlacedBuildingData) {
    const { position, rotation } = data;
    root.position.copyFromFloats(position.x, position.y, position.z);
    root.rotationQuaternion ??= Quaternion.Identity();
    root.rotationQuaternion.copyFromFloats(rotation.x, rotation.y, rotation.z, rotation.w);
    root.computeWorldMatrix(true);
    for (const mesh of root.getChildMeshes()) mesh.computeWorldMatrix(true);
  }

  /** Rebase cached engine coordinates and meshes when prototype travel moves the world origin. */
  static rebaseBuildings(
    previousOrigin: Vector3,
    previousChart = requireTopology.chartAt(previousOrigin)
  ): void {
    for (const building of useBuildingStore().placedBuildings) {
      if (this.migrateCapAnchor(building))
        void useBuildingStore()
          .saveAnchor([building.id], 'chart')
          .catch((error) => console.warn('Cap anchor save failed', error));
      const { chartAt, projectTerrain, unprojectTerrain } = requireTopology;
      const old = projectTerrain(previousOrigin, previousChart);
      const legacy = unprojectTerrain(
        { x: old.x + building.position.x, z: old.z + building.position.z },
        previousChart
      );
      const anchor = building.globalPosition ?? { ...legacy, y: building.position.y };
      const position = WorldManager.toEngine(new Vector3(anchor.x, anchor.y, anchor.z));
      building.position = { x: position.x, y: position.y, z: position.z };
      const root = this.spawnedRoots.get(building.id);
      if (root && !root.isDisposed()) this.applyPose(root, building);
    }
  }

  /** Saved engine caches may belong to another chart until async mesh spawning completes. */
  private static activeSupportPosition(site: PlacedBuildingData): Vector3 | null {
    if (!site.globalPosition) {
      return new Vector3(site.position.x, site.position.y, site.position.z);
    }
    const chart = requireTopology.chartAt(site.globalPosition);
    if (chart !== WorldManager.terrainChart) return null;
    // The original rectangular cap address is not a registered projected anchor yet.
    if (chart !== 'raster' && site.surfaceFrameVersion !== 2) return null;
    const anchor = site.globalPosition;
    return WorldManager.toEngine(new Vector3(anchor.x, anchor.y, anchor.z));
  }

  private static repairLegacyAnchor(
    store: ReturnType<typeof useBuildingStore>,
    site: PlacedBuildingData
  ): boolean {
    if (site.anchorVersion === 2) return false;
    const position = this.activeSupportPosition(site);
    if (!position) return false;
    const foundation =
      site.blueprintId === 'terrain_pad_01'
        ? undefined
        : store.placedBuildings.find(
            (other) => other.id === site.foundationId && other.blueprintId === 'terrain_pad_01'
          );
    const support = foundation ? this.activeSupportPosition(foundation) : position;
    if (!support) return false;
    // Read a legacy foundation's support without marking it repaired: its own
    // mesh and durable record must be updated independently of save order.
    const base = foundation
      ? foundation.anchorVersion === 2
        ? foundation.position.y
        : window.terrainManager?.sampleHeightAtEngine(support.x, support.z)?.y
      : window.terrainManager?.sampleHeightAtEngine(position.x, position.z)?.y;
    const height = base === undefined ? undefined : base + (foundation ? 0.32 : 0);
    if (height === undefined || !Number.isFinite(height)) return false;
    site.position.y = height;
    if (site.globalPosition) site.globalPosition.y = height;
    site.anchorVersion = 2;
    return true;
  }

  /** Repair distant legacy pivots after their support terrain becomes available. */
  static reconcileLegacyAnchors(room?: RoomOwner): void {
    const store = useBuildingStore(),
      repaired: string[] = [];
    for (const site of store.placedBuildings) {
      if (!this.repairLegacyAnchor(store, site)) continue;
      repaired.push(site.id);
      const root = this.spawnedRoots.get(site.id);
      if (root && !root.isDisposed()) this.applyPose(root, site);
    }
    if (repaired.length)
      void store
        .saveAnchor(repaired, 'height', room)
        .catch((error) => console.warn('Could not save repaired building anchors', error));
  }

  /** Keep already anchored cap structures on the same resampled support used by walking/picking. */
  static reconcileCapGround(sample: (x: number, z: number) => { y: number } | null): void {
    if (WorldManager.terrainChart === 'raster') return;
    const store = useBuildingStore();
    const changed: string[] = [];
    const sites = [...store.placedBuildings].sort(
      (a, b) => Number(!!a.foundationId) - Number(!!b.foundationId)
    );
    for (const site of sites) {
      const position = this.activeSupportPosition(site);
      if (!position) continue;
      const foundation =
        site.foundationId && store.placedBuildings.find((b) => b.id === site.foundationId);
      if (foundation && !this.activeSupportPosition(foundation)) continue;
      const ground = sample(position.x, position.z);
      if (!ground || !Number.isFinite(ground.y)) continue;
      const y = foundation ? foundation.position.y + 0.32 : ground.y;
      if (Math.abs(site.position.y - y) < 0.001) continue;
      site.position.y = y;
      if (site.globalPosition) site.globalPosition.y = y;
      const root = this.spawnedRoots.get(site.id);
      if (root && !root.isDisposed()) {
        root.position.y = y;
        root.computeWorldMatrix(true);
      }
      changed.push(site.id);
    }
    if (changed.length)
      void store
        .saveAnchor(changed, 'height')
        .catch((error) => console.warn('Cap support save failed', error));
  }

  static despawnSingleBuilding(scene: Scene, buildingId: string): void {
    this.pendingSpawns.delete(buildingId);
    // Babylon clears metadata during disposal, so detach collision references first.
    const collisions = globalThis.collisions;
    if (collisions)
      collisions.listCollisions = collisions.listCollisions.filter(
        (mesh) => mesh.metadata?.buildingId !== buildingId || mesh.getScene() !== toRaw(scene)
      );

    const tracked = this.spawnedRoots.get(buildingId);
    if (tracked && !tracked.isDisposed()) {
      tracked.dispose(false, false);
    }
    this.spawnedRoots.delete(buildingId);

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
    buildingStore: ReturnType<typeof useBuildingStore>,
    readOnly = false
  ): Promise<void> {
    const buildingsToSpawn = buildingStore.placedBuildings;
    console.log(`Attempting to spawn ${buildingsToSpawn.length} saved buildings...`);
    await Promise.all(
      buildingsToSpawn.map((b) => this.spawnSingleBuilding(scene, buildingStore, b, readOnly))
    );
    console.log('Finished initial spawning of placed buildings.');
  }

  static async spawnSingleBuilding(
    scene: Scene,
    buildingStore: ReturnType<typeof useBuildingStore>,
    buildingData: PlacedBuildingData,
    readOnly = false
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
    if (existing && !existing.isDisposed() && existing.getScene() === scene) {
      this.applyPose(existing, buildingData);
      return;
    }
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

      if (this.migrateCapAnchor(buildingData) && !readOnly)
        void buildingStore.saveAnchor([buildingData.id], 'chart').catch(console.warn);
      // Planet-anchored saves project into the current local terrain frame.
      if (buildingData.globalPosition) {
        const global = buildingData.globalPosition;
        const engine = WorldManager.toEngine(new Vector3(global.x, global.y, global.z));
        buildingData.position = { x: engine.x, y: engine.y, z: engine.z };
      }
      if (this.repairLegacyAnchor(buildingStore, buildingData) && !readOnly) {
        void buildingStore
          .saveAnchor([buildingData.id], 'height')
          .catch((error) => console.warn('Could not save repaired building anchor', error));
      }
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
        mountDomeFurniture(
          home,
          () => buildingStore.sitesById?.get(buildingData.id) ?? buildingData
        );
      }
      if (structureUpgrade(buildingData)) {
        const stop = watch(
          () => structureUpgrade(buildingStore.sitesById?.get(buildingData.id) ?? buildingData),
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
        localGrowLight(instanceRoot, mesh);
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
      this.applyPose(instanceRoot, buildingData);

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
      const planters = homePlanters(buildingData);
      if (lampKw(buildingData.blueprintId)) {
        const mount = mountFixture(instanceRoot, buildingData.id, buildingData.blueprintId);
        if (mount) followFloodlight(instanceRoot, buildingData, mount);
        else {
          const stop = watch(
            () => growLightLevel(buildingData.id),
            (level) => setGrowLights(instanceRoot, level),
            { immediate: true }
          );
          instanceRoot.onDisposeObservable.addOnce(stop);
        }
      }
      if (planters.length) {
        const production = useProductionStore();
        const plots = () => production.data.biology?.planters?.[buildingData.id];
        mountHomePlanters(instanceRoot, plots);
        if (buildingData.blueprintId === 'hydroponics_01') {
          const draw = mountSoyHarvester(instanceRoot);
          const stop = watchEffect(() => {
            const tray = production.data.soy?.[buildingData.id];
            draw(
              tray?.soil ? tray.progress : undefined,
              soyCups(tray?.planted ?? 0, plots()),
              tray?.harvests ?? 0
            );
          });
          instanceRoot.onDisposeObservable.addOnce(stop);
        }
      }
      if (buildingData.blueprintId === POWERPACK.host) {
        const production = useProductionStore();
        const unit = () => production.data.units[buildingData.id];
        const stop = watch(
          [() => powerpackModules(unit()), () => unit()?.reserveKwh],
          ([count, reserveKwh]) => {
            instanceRoot.metadata.powerpackModules = count;
            syncPowerpack(instanceRoot, { powerpackModules: count, reserveKwh }, (parts) => {
              for (const mesh of parts) {
                mesh.isPickable = mesh.checkCollisions = !mesh.metadata.decorative;
                registerObjectShadow(mesh);
              }
              const collisions = globalThis.collisions;
              if (!collisions) return;
              collisions.appendCollisionByMeshes(parts, true);
              // Reverting a stack must release the upper collision entries too.
              parts[0].onDisposeObservable.addOnce(() => {
                collisions.listCollisions = collisions.listCollisions.filter(
                  (m) => !parts.includes(m)
                );
              });
            });
          },
          { immediate: true }
        );
        instanceRoot.onDisposeObservable.addOnce(stop);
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
