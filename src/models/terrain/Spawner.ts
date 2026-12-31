import { Vector3, Scene, Mesh, SceneLoader, AbstractMesh } from '@babylonjs/core';
import { ResourceNode, useTerrainStore } from '@/stores/terrainStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import type { ReportResourceChange } from '@/services/ActionFeedback';
import { withSharedMutation } from '@/services/shared/SharedClient';

/**
 * Base abstract Spawner class that all specific spawners will extend.
 * Provides common functionality and required method signatures for spawners.
 */
const pendingNodes = new WeakSet<ResourceNode>();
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
    return withSharedMutation(() => this.interactSharedResource(nodeId,playerId,mesh,hitPoint,report));
  }
  private async interactSharedResource(
    nodeId: string,
    playerId: string,
    mesh: AbstractMesh,
    hitPoint?: Vector3,
    report?: ReportResourceChange
  ): Promise<boolean> {
    if (!mesh.metadata) return false;

    const { chunkId } = mesh.metadata;
    const node = await this.terrainStore.getResourceNode(chunkId, nodeId);

    if (!node || node.mined || pendingNodes.has(node)) return false;
    pendingNodes.add(node);
    try {
      // Handle the interaction based on the resource type
      const success = await this.handleResourceInteraction(node, playerId, mesh, hitPoint, report);

      if (success) {
        // Update the resource node state
        const remainingQuantity = await this.updateResourceState(node, playerId);

        if (remainingQuantity <= 0) {
          // Resource is fully depleted
          await this.terrainStore.mineResourceNode(chunkId, nodeId);
          this.disposeMesh(mesh);
        } else {
          await this.terrainStore.updateResourceNode(chunkId, nodeId, {
            quantity: remainingQuantity,
          });
          // Update the mesh to reflect new quantity
          this.updateMesh(mesh, { ...node, quantity: remainingQuantity });
        }

        return true;
      }

      return false;
    } finally {
      pendingNodes.delete(node);
    }
  }

  /**
   * Handle the actual resource collection logic
   * Override this in resource-specific spawners
   */
  protected abstract handleResourceInteraction(
    node: ResourceNode,
    playerId: string,
    mesh: AbstractMesh,
    hitPoint?: Vector3,
    report?: ReportResourceChange
  ): Promise<boolean>;

  /**
   * Update the resource state after an interaction
   * Override this in resource-specific spawners if needed
   */
  protected async updateResourceState(node: ResourceNode, playerId: string): Promise<number> {
    // Default implementation reduces quantity by 1 for loose items, 5 for deposits
    return Math.max(0, node.quantity - (node.loose ? 1 : 5));
  }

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
