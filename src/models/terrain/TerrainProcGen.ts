import { strike, collectResource, collectionReach } from '@/models/common/character/ToolMotion';
import { Vector3, Scene, Mesh, AbstractMesh, Ray } from '@babylonjs/core';
import { ResourceNode, useTerrainStore } from '@/stores/terrainStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { usePlayerStore } from '@/stores/playerStore';
import WorldManager from './WorldManager';
import { samplePolarBiome } from './PolarBiome';
import * as spawners from './spawners';
import { Spawner } from './Spawner';
import { pickWorldRay } from './TerrainRayPicker';
import { crosshairService, type InteractionHandler } from '@/services/CrosshairService';

interface NativeResources {
  id: string;
  owner: Mesh;
  meshes: Set<Mesh>;
  release(): void;
}

// Numeric visibility is a reversible flight fade. Only the native placement flag
// and enabled state determine whether this surface can own resources.
function activeSurface(mesh: AbstractMesh): boolean {
  return !mesh.isDisposed() && mesh.isEnabled() && mesh.isVisible;
}

/**
 * TerrainProcGen handles procedural generation of terrain features
 * and spawning of resources in the world.
 */
export default class TerrainProcGen {
  private scene: Scene;
  private resourceMeshes: Map<string, Mesh> = new Map();
  private readonly nativeResources = new Map<string, NativeResources>();
  private disposed = false;
  private terrainStore = useTerrainStore();
  private inventoryStore = useInventoryStore();
  private spawnerInstances: Map<string, Spawner> = new Map();
  private static readonly instances = new WeakMap<Scene, TerrainProcGen>();
  private handler?: InteractionHandler;
  private pendingResources = new WeakSet<AbstractMesh>();

  constructor(scene: Scene) {
    this.scene = scene;
    this.initializeSpawners();
    this.registerInteractionHandler();
  }

  /** Share spawners only inside their owning Babylon scene. */
  public static getInstance(scene: Scene = globalThis.scene): TerrainProcGen {
    const current = this.instances.get(scene);
    if (current) return current;
    const generator = new TerrainProcGen(scene);
    this.instances.set(scene, generator);
    scene.onDisposeObservable.addOnce(() => generator.dispose());
    return generator;
  }

  /**
   * Initialize all resource spawners
   */
  private initializeSpawners(): void {
    // Get all spawner classes (excluding the base Spawner class)
    const validSpawnerClasses = Object.values(spawners);

    // Create instances of each spawner
    for (const SpawnerClass of validSpawnerClasses) {
      try {
        const spawner = new SpawnerClass(this.scene);
        this.spawnerInstances.set(spawner.getResourceType(), spawner);
      } catch (error) {
        console.error(`Error initializing spawner ${SpawnerClass.name}:`, error);
      }
    }

    console.log(`TerrainProcGen: Initialized ${this.spawnerInstances.size} resource spawners`);
  }

  /**
   * Register interaction handler with CrosshairService
   */
  private registerInteractionHandler(): void {
    this.handler = {
      icon: 'collect',
      canInteract: (hit) => {
        return hit?.pickedMesh?.metadata?.isResource === true;
      },
      getInteractionText: (hit) => {
        const mesh = hit?.pickedMesh;
        if (!mesh?.metadata) return ['', ''];

        const { resourceType, isLoose } = mesh.metadata;
        if (
          !isLoose &&
          (resourceType === 'iron' || resourceType === 'aluminium') &&
          this.inventoryStore.loadout.hand?.id === 'pickaxe'
        )
          return [`Mine ${resourceType} · up to 2`, 'F'];
        const verb = isLoose ? 'Collect' : 'Mine';
        return [`${verb} ${resourceType}`, 'F'];
      },
      getActions: (hit) => {
        const [text] = this.handler?.getInteractionText?.(hit) ?? [''];
        const meta = hit?.pickedMesh?.metadata;
        const bonus =
          !meta?.isLoose &&
          (meta?.resourceType === 'iron' || meta?.resourceType === 'aluminium') &&
          this.inventoryStore.loadout.hand?.id === 'pickaxe';
        const handCollection =
          !this.inventoryStore.loadout.hand &&
          (meta?.isLoose || meta?.resourceType === 'iron' || meta?.resourceType === 'aluminium');
        const reason = handCollection && hit ? collectionReach(hit) : '';
        const item =
          meta?.resourceType && this.inventoryStore.createItemFromId(meta.resourceType, 1);
        const full = !!item && !this.inventoryStore.hasSpaceForItem(item);
        const blocked = full ? 'Inventory full' : reason;
        const pending = !!hit?.pickedMesh && this.pendingResources.has(hit.pickedMesh);
        return [
          {
            text: blocked ? blocked + ' · ' + text : text,
            key: 'F',
            icon: 'collect',
            resourceItemId: meta?.resourceType,
            resourceIntent: meta?.isLoose ? 'collect' : 'mine',
            displayText: blocked || (meta?.isLoose ? 'Collect' : 'Mine') + (bonus ? ' ≤2' : ''),
            disabled: pending || !!reason || full,
            cooldown: pending ? { readyAt: 0, durationMs: 0, pending: true } : undefined,
          },
        ];
      },
      onInteract: async (hit, _key, report) => {
        const mesh = hit?.pickedMesh;
        if (!mesh?.metadata?.resourceId || this.pendingResources.has(mesh)) return;

        const { resourceId, resourceType } = mesh.metadata;
        const spawner = this.spawnerInstances.get(resourceType);

        if (spawner) {
          this.pendingResources.add(mesh);
          try {
            const playerId = usePlayerStore().selfPlayerId || 'local_player';
            if (
              !this.inventoryStore.loadout.hand &&
              (mesh.metadata.isLoose || resourceType === 'iron' || resourceType === 'aluminium')
            ) {
              if (!hit || !(await collectResource(hit)) || this.inventoryStore.loadout.hand) return;
            }
            if (
              (resourceType === 'iron' || resourceType === 'aluminium') &&
              !mesh.metadata.isLoose &&
              this.inventoryStore.loadout.hand?.id === 'pickaxe'
            ) {
              if (
                !hit ||
                !(await strike(hit, 'Pick')) ||
                this.inventoryStore.loadout.hand?.id !== 'pickaxe'
              )
                return;
            }
            // Use the spawner's interaction handler
            await spawner.interactWithResource(
              resourceId,
              playerId,
              mesh,
              hit?.pickedPoint ?? undefined,
              report
            );
          } finally {
            this.pendingResources.delete(mesh);
          }
        }
      },
    };
    crosshairService.registerInteractionHandler(this.handler);
  }

  // Resource positions are engine-local. Track their lifetime without changing their parent.
  private bindSurface(id: string, owner: Mesh): NativeResources {
    const current = this.nativeResources.get(id);
    if (current?.owner === owner) return current;
    current?.release();

    const group: NativeResources = {
      id,
      owner,
      meshes: new Set(),
      release: () => {
        if (this.nativeResources.get(id) !== group) return;
        this.nativeResources.delete(id);
        disposal.remove(true);
        enabled.remove(true);
        for (const mesh of group.meshes) this.releaseMesh(mesh);
      },
    };
    const disposal = owner.onDisposeObservable.addOnce(group.release);
    const enabled = owner.onEffectiveEnabledStateChangedObservable.add((active) => {
      if (!active) group.release();
    });
    this.nativeResources.set(id, group);
    return group;
  }

  private canSpawn(group?: NativeResources): boolean {
    return (
      !this.disposed &&
      !this.scene.isDisposed &&
      (!group || (this.nativeResources.get(group.id) === group && activeSurface(group.owner)))
    );
  }

  /**
   * Process a terrain chunk - check if it exists in the store,
   * if not, generate new data and save it.
   */
  public async processChunk(x: number, y: number, owner?: Mesh): Promise<void> {
    try {
      if (!this.canSpawn() || (owner && !activeSurface(owner))) return;
      const group = owner ? this.bindSurface(`${x}_${y}`, owner) : undefined;
      // Get or create chunk data using the terrainStore
      const chunkData = await this.terrainStore.getOrCreateChunk(x, y);

      // After ensuring chunk data exists, spawn any unmined resources for this chunk
      await this.spawnResourceNodes(chunkData.resourceNodes, x, y, group);
    } catch (error) {
      console.error(`Failed to process chunk ${x},${y}:`, error);
    }
  }

  /**
   * Spawn resource meshes for a chunk's resource nodes
   */
  private async spawnResourceNodes(
    nodes: ResourceNode[],
    chunkX: number,
    chunkY: number,
    group?: NativeResources
  ): Promise<void> {
    // Filter for unmined nodes only
    const unminedNodes = nodes.filter((node) => !node.mined);

    for (const node of unminedNodes) {
      if (!this.canSpawn(group)) return;
      // Skip if already spawned
      if (this.resourceMeshes.has(node.nodeId)) continue;

      // Calculate global position
      const globalPos = new Vector3(
        chunkX * 128 + node.x, // X position within chunk
        node.z, // Z is height
        chunkY * 128 + node.y // Y position within chunk
      );
      // Polar surface ice uses the shared finite deposit ledger, including in old saves.
      // Keep legacy buried-ice vents outside the caps as a separate source.
      if (
        node.type === 'water' &&
        samplePolarBiome(WorldManager.terrainToGlobal(globalPos)).waterIce > 0.2
      )
        continue;

      // Convert to engine coordinates
      const enginePos = WorldManager.terrainToEngine(globalPos);

      try {
        await this.spawnResourceNode(node, enginePos, group);
      } catch (error) {
        console.error(`Failed to spawn resource node ${node.nodeId}:`, error);
      }
    }
  }

  /**
   * Spawn a single resource node in the world
   */
  private async spawnResourceNode(
    node: ResourceNode,
    position: Vector3,
    group?: NativeResources
  ): Promise<void> {
    // Get the appropriate spawner for this resource type
    const spawner = this.spawnerInstances.get(node.type);

    if (!spawner) {
      console.error(`No spawner found for resource type: ${node.type}`);
      return;
    }

    try {
      // First, perform raycast to find terrain height
      const rayStart = position.clone();
      rayStart.y = 1000; // Start from high up
      const ray = new Ray(rayStart, Vector3.Down(), 2000); // Ray length of 2000 units

      // Other native tiles can still overlap the origin while loading their material.
      const hit = pickWorldRay(
        this.scene,
        ray,
        (mesh) =>
          (!group || mesh === group.owner) &&
          mesh.metadata?.isTerrainChunk === true &&
          activeSurface(mesh)
      );

      if (!hit?.pickedPoint) {
        console.warn(`No terrain found for resource at position ${position.toString()}`);
        return;
      }

      // Calculate the final position based on resource type
      const finalPosition = hit.pickedPoint.clone();

      // Use the spawner to create the resource mesh at the correct height
      const mesh = await spawner.spawn(node, finalPosition);

      if (mesh) {
        if (!this.canSpawn(group) || this.resourceMeshes.has(node.nodeId) || mesh.isDisposed()) {
          this.releaseMesh(mesh);
          return;
        }
        group?.meshes.add(mesh);
        mesh.onDisposeObservable.addOnce(() => {
          group?.meshes.delete(mesh);
          if (this.resourceMeshes.get(node.nodeId) === mesh)
            this.resourceMeshes.delete(node.nodeId);
        });
        // Store reference to the mesh
        mesh.metadata = {
          ...mesh.metadata,
          nativeChunkId: group?.id,
        };
        this.resourceMeshes.set(node.nodeId, mesh);
      }
    } catch (error) {
      console.error(`Error spawning resource node: ${error}`);
    }
  }

  /**
   * Handle interaction with a resource node
   */
  public async interactWithNode(
    nodeId: string,
    playerId: string,
    mesh: AbstractMesh,
    hitPoint?: Vector3
  ): Promise<boolean> {
    if (!mesh.metadata) return false;

    const { resourceType } = mesh.metadata;
    const spawner = this.spawnerInstances.get(resourceType);

    if (spawner) {
      // Use the spawner's interaction handler
      return await spawner.interactWithResource(nodeId, playerId, mesh, hitPoint);
    }

    return false;
  }

  /**
   * Get a spawner instance by resource type
   */
  public getSpawner(resourceType: string): Spawner | undefined {
    return this.spawnerInstances.get(resourceType);
  }

  private releaseMesh(mesh: Mesh) {
    if (mesh.isDisposed()) return;
    mesh.metadata?.particleSystem?.dispose();
    if (mesh.parent?.name.includes('container')) mesh.parent.dispose();
    if (!mesh.isDisposed()) mesh.dispose();
  }

  public cleanupChunk(chunkX: number, chunkY: number): void {
    this.nativeResources.get(`${chunkX}_${chunkY}`)?.release();
  }

  public dispose(): void {
    this.disposed = true;
    if (TerrainProcGen.instances.get(this.scene) === this)
      TerrainProcGen.instances.delete(this.scene);
    if (this.handler) crosshairService.unregisterInteractionHandler(this.handler);
    this.handler = undefined;
    for (const group of this.nativeResources.values()) group.release();
    for (const mesh of this.resourceMeshes.values()) this.releaseMesh(mesh);
    this.resourceMeshes.clear();
    for (const spawner of this.spawnerInstances.values()) spawner.dispose();
    this.spawnerInstances.clear();
  }
}
