import { Mesh, type PBRMaterial, type Scene, Vector3 } from '@babylonjs/core';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { Aluminium } from '@/models/inventory/items';
import type { ResourceNode } from '@/stores/terrainStore';
import { IronSpawner } from './IronSpawner';
import { createProceduralIronOreMesh } from './ProceduralRockBuilder';
import { aluminiumMaterial } from './AluminiumMaterial';
import alea from 'alea';

/** Common surface mineral: hand pickups bridge the first silicon-free wind generator. */
export class AluminiumSpawner extends IronSpawner {
  private mineralMaterial: PBRMaterial | null = null;
  private readonly rendering: boolean;
  constructor(scene: Scene, mode: 'render' | 'data' = 'render') {
    // Aluminium is procedural only: no iron GLBs, deferred physics polling or asset fetches.
    super(scene, 'data');
    this.rendering = mode === 'render';
  }
  getResourceType() {
    return 'aluminium';
  }
  calculateProbability() {
    return 1;
  }
  getMinimumCount() {
    return 4;
  }
  getMaximumCount() {
    return 8;
  }
  protected createResourceItem(quantity: number) {
    return new Aluminium(quantity);
  }
  protected createResourceNode(
    chunkX: number,
    chunkY: number,
    index: number,
    width: number,
    height: number,
    seed: string,
    noise3D: (x: number, y: number, z: number) => number
  ): ResourceNode {
    const node = super.createResourceNode(chunkX, chunkY, index, width, height, seed, noise3D);
    // Two deterministic loose pieces in every chunk, even when other rolls make deposits.
    if (index < 2) {
      node.loose = true;
      node.quantity = 1;
      node.z = 0;
    }
    return node;
  }
  async spawn(node: ResourceNode, position: Vector3): Promise<Mesh | null> {
    if (!this.rendering || node.mined || node.quantity < 1 || this.scene.isDisposed) return null;
    const size = node.loose ? 0.32 : 0.65 + Math.min(1, node.quantity / 120) * 0.8;
    const mesh = createProceduralIronOreMesh('resource_' + node.nodeId, this.scene, {
      size,
      seed: node.nodeId,
      subdivisions: node.loose ? 2 : 3,
      flattenBottom: true,
    });
    // Broad layered chunks read differently from the taller rusty iron meteorites.
    mesh.scaling.set(1.25, 0.7, 0.85);
    mesh.rotation.y = alea(node.nodeId)() * Math.PI * 2;
    this.mineralMaterial ??= aluminiumMaterial(this.scene);
    mesh.material = this.mineralMaterial;
    mesh.position.copyFrom(position);
    mesh.computeWorldMatrix(true);
    mesh.position.y +=
      position.y - mesh.getBoundingInfo().boundingBox.minimumWorld.y - (node.loose ? 0.025 : 0.12);
    mesh.computeWorldMatrix(true);
    mesh.metadata = {
      isResource: true,
      resourceId: node.nodeId,
      resourceType: 'aluminium',
      chunkId: node.nodeId.split('_').slice(1, 3).join('_'),
      isInteractable: true,
      isLoose: node.loose,
      minBaseY: mesh.getBoundingInfo().boundingBox.minimum.y,
      chipCount: 0,
    };
    mesh.receiveShadows = true;
    mesh.isPickable = true;
    if (!node.loose) {
      mesh.checkCollisions = true;
      globalThis.collisions?.appendCollisionByMeshes([mesh]);
      mesh.isVisible = true;
      mesh.isPickable = true;
    }
    registerObjectShadow(mesh);
    mesh.onDisposeObservable.addOnce(() => {
      const list = globalThis.collisions?.listCollisions;
      const index = list?.indexOf(mesh) ?? -1;
      if (list && index >= 0) list.splice(index, 1);
    });
    return mesh;
  }
  dispose() {
    this.mineralMaterial?.dispose(true, true);
    this.mineralMaterial = null;
    super.dispose();
  }
}
