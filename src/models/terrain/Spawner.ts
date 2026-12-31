import { Vector3, Scene, Mesh, SceneLoader, AbstractMesh } from '@babylonjs/core';
import { ResourceNode, useTerrainStore } from '@/stores/terrainStore';
import {
  planInventoryAddition,
  useInventoryStore,
  type TerrainExperience,
} from '@/stores/inventoryStore';
import type { IInventoryItem } from '@/models/inventory/InventoryItem';
import type { ReportResourceChange } from '@/services/ActionFeedback';

/**
 * Base abstract Spawner class that all specific spawners will extend.
 * Provides common functionality and required method signatures for spawners.
 */
const pendingMeshes = new WeakSet<AbstractMesh>();
export abstract class Spawner {
  protected scene: Scene;
  protected prefabPath = '';
  protected preloadedModel: Mesh | null = null;
  protected terrainStore = useTerrainStore();
  protected inventoryStore = useInventoryStore();

  constructor(scene: Scene) {
    this.scene = scene;
    this.initialize();
  }

  /**
   * Initialize the spawner and preload any required models
   */
  protected async initialize(): Promise<void> {
    if (this.prefabPath) {
      await this.preloadModel();
    }
  }

  /**
   * Preload the resource model for faster instantiation
   */
  protected async preloadModel(): Promise<void> {
    try {
      if (!this.prefabPath) return;

      const result = await SceneLoader.ImportMeshAsync('', this.prefabPath, '', this.scene);

      if (result.meshes[0]) {
        // Store reference to root mesh
        this.preloadedModel = result.meshes[0] as Mesh;

        // Hide the original model - we'll clone it when needed
        this.preloadedModel.setEnabled(false);

        console.log(`${this.constructor.name} model preloaded successfully`);
      }
    } catch (error) {
      console.warn(`Failed to preload model for ${this.constructor.name}:`, error);
      this.preloadedModel = null;
    }
  }

  /**
   * Returns the resource type that this spawner handles
   */
  abstract getResourceType(): string;

  /**
   * Spawn a resource node at the specified position
   * @param node The resource node data
   * @param position The world position
   * @returns The spawned mesh or null if failed
   */
  abstract spawn(node: ResourceNode, position: Vector3): Promise<Mesh | null>;

  /**
   * Update a resource mesh based on changes to the resource data
   * @param mesh The resource mesh to update
   * @param node The updated resource node data
   */
  updateMesh(mesh: AbstractMesh, node: ResourceNode): void {
    // Default implementation does nothing
    // Override in subclasses if resource mesh needs to be updated
  }

  /**
   * Handle player interaction with a resource node
   * @param nodeId The ID of the resource node
   * @param playerId The ID of the interacting player
   * @param mesh The mesh being interacted with
   * @param hitPoint Optional world-space raycast hit point for localized effects/chipping
   * @returns True if interaction was successful
   */
  public async interactWithResource(
    nodeId: string,
    playerId: string,
    mesh: AbstractMesh,
    hitPoint?: Vector3,
    report?: ReportResourceChange
  ): Promise<boolean> {
    return this.interactSharedResource(nodeId, playerId, mesh, hitPoint, report);
  }
  private async interactSharedResource(
    nodeId: string,
    playerId: string,
    mesh: AbstractMesh,
    hitPoint?: Vector3,
    report?: ReportResourceChange
  ): Promise<boolean> {
    const chunkId = mesh.metadata?.chunkId;
    if (
      !chunkId ||
      mesh.metadata?.resourceId !== nodeId ||
      mesh.isDisposed() ||
      pendingMeshes.has(mesh)
    )
      return false;
    pendingMeshes.add(mesh);
    let complete = false;
    try {
      const result = await this.inventoryStore.withExclusiveAccess(
        playerId,
        async (_commit, owned) => {
          const node = await this.terrainStore.savedResourceNode(chunkId, nodeId, owned.room);
          if (!node || node.type !== this.getResourceType() || mesh.isDisposed()) return;
          if (node.mined || node.quantity === 0) {
            this.disposeMesh(mesh);
            return;
          }
          const grant = this.planCollection(node);
          if (!grant) return;
          const { item, experience } = grant;
          const next = planInventoryAddition(
            this.inventoryStore.items,
            item,
            this.inventoryStore.maxInventorySize
          );
          if (next.added !== item.quantity) return;
          const saved = await this.inventoryStore.commitTerrainChange(
            owned,
            playerId,
            next.items,
            (recordChange) =>
              !mesh.isDisposed() &&
              this.terrainStore.consumeResourceNode(
                chunkId,
                node,
                next.added,
                recordChange,
                owned.room
              ),
            experience
          );
          if (!saved) return;
          const quantity = node.quantity - next.added;
          return { item, experience, node: { ...node, quantity, mined: quantity === 0 } };
        }
      );
      if (!result) return false;
      complete = true;
      const { item, node } = result;
      if (!mesh.isDisposed()) {
        this.onCollected?.(mesh, node, hitPoint);
        if (node.mined) this.disposeMesh(mesh);
        else this.updateMesh(mesh, node);
      }
      report?.([{ itemId: item.id, delta: item.quantity }]);
      return true;
    } catch (error) {
      console.warn(
        complete ? 'Resource collection feedback failed:' : 'Resource collection failed:',
        error
      );
      return complete;
    } finally {
      pendingMeshes.delete(mesh);
    }
  }

  protected abstract planCollection(node: ResourceNode):
    | {
        item: IInventoryItem;
        experience: TerrainExperience;
      }
    | undefined;

  protected onCollected?(mesh: AbstractMesh, node: ResourceNode, hitPoint?: Vector3): void;

  /**
   * Clean up a mesh when it's no longer needed
   */
  protected disposeMesh(mesh: AbstractMesh): void {
    if (mesh) {
      mesh.dispose();
    }
  }

  /**
   * Cleanup resources when disposed
   */
  dispose(): void {
    if (this.preloadedModel) {
      this.preloadedModel.dispose();
      this.preloadedModel = null;
    }
  }
}
