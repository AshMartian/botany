import { gainExperience } from '@/services/Experience';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import type { ReportResourceChange } from '@/services/ActionFeedback';
import type { AbstractMesh } from '@babylonjs/core';
import {
  Vector3,
  Scene,
  Mesh,
  PBRMaterial,
  Color4,
  ParticleSystem,
  RawTexture,
} from '@babylonjs/core';
import type { ResourceNode, VertexProperties } from '@/stores/terrainStore';
import { addVentPool } from '../SurfaceWater';
import { Spawner } from '../Spawner';
import { Water } from '@/models/inventory/items/resources/Water';
import alea from 'alea';
import {
  createProceduralIceVentMaterial,
  createProceduralIceVentMesh,
} from './ProceduralRockBuilder';

// Soft, feathered vapour. The legacy white quad left square edges over dark water.
function mistTexture(scene: Scene) {
  const n = 32;
  const data = new Uint8Array(n * n * 4).fill(255);
  for (let i = 0; i < n * n; i++) {
    const x = ((i % n) + 0.5) / 16 - 1;
    const y = (Math.floor(i / n) + 0.5) / 16 - 1;
    data[4 * i + 3] = Math.round(185 * Math.max(0, 1 - x * x - y * y) ** 3);
  }
  const texture = RawTexture.CreateRGBATexture(data, n, n, scene, true, false);
  texture.hasAlpha = true;
  return texture;
}

/**
 * WaterSpawner handles the spawning and management of water resource nodes
 */
export class WaterSpawner extends Spawner {
  private particleSystems: Map<string, ParticleSystem> = new Map();
  private sharedIceVentMaterial: PBRMaterial | null = null;

  constructor(scene: Scene) {
    super(scene);
    // Water doesn't use a prefab model, it uses particles instead
  }

  getResourceType(): string {
    return 'water';
  }

  calculateProbability(chunkX: number, chunkY: number, noiseValue: number): number {
    // Water is more rare, 5% base chance up to 20% based on noise
    return 0.05 + noiseValue * 0.15;
  }

  getMinimumCount(): number {
    return 0; // Not all chunks need water
  }

  getMaximumCount(): number {
    return 2; // Maximum 2 water sources per chunk
  }

  /**
   * Create a single water resource node
   */
  protected createResourceNode(
    chunkX: number,
    chunkY: number,
    index: number,
    width: number,
    height: number,
    seed: string,
    noise3D: (x: number, y: number, z: number) => number
  ): ResourceNode {
    const rng = alea(`${seed}_${this.getResourceType()}_${index}`);

    // Position within chunk - ensure edge padding
    const padding = 15; // Larger padding for water sources
    const posX = padding + rng() * (width - padding * 2);
    const posY = padding + rng() * (height - padding * 2);

    // Use noise for height and other properties
    const noiseVal =
      noise3D(chunkX + posX / width, chunkY + posY / height, index * 0.1) * 0.5 + 0.5;

    // Water sources are closer to the ground
    const posZ = -2 + noiseVal * 4; // Water sources are typically in depressions

    // Determine quantity (water is never loose)
    const quantity = 100 + Math.floor(rng() * 400); // 100-500 units of water

    // Create node ID
    const nodeId = `${this.getResourceType()}_${chunkX}_${chunkY}_${index}`;

    // Create and return the resource node
    return {
      nodeId,
      type: this.getResourceType(),
      quantity,
      x: posX,
      y: posY,
      z: posZ,
      mined: false,
      loose: false, // Water is never loose
    };
  }

  /**
   * Apply water effects to surrounding terrain vertices
   */
  applyResourceEffects(
    defaultVertexData: VertexProperties,
    node: ResourceNode,
    width: number,
    height: number
  ): void {
    // Water sources increase moisture in surrounding terrain
    const radius = 10; // Affect terrain within 10 units
    const intensity = node.quantity / 500; // More water = stronger effect

    // Update vertex properties within radius
    for (
      let x = Math.max(0, Math.floor(node.x - radius));
      x < Math.min(width, Math.ceil(node.x + radius));
      x++
    ) {
      for (
        let y = Math.max(0, Math.floor(node.y - radius));
        y < Math.min(height, Math.ceil(node.y + radius));
        y++
      ) {
        const distance = Math.sqrt(Math.pow(x - node.x, 2) + Math.pow(y - node.y, 2));
        if (distance <= radius) {
          const factor = (1 - distance / radius) * intensity;
          defaultVertexData.moisture = Math.min(1, defaultVertexData.moisture + factor * 0.3);
        }
      }
    }
  }

  async spawn(node: ResourceNode, position: Vector3): Promise<Mesh | null> {
    try {
      // Scale the frosted ice-vent mound subtly with available water quantity
      const moundSize = 0.75 + Math.min(1, node.quantity / 500) * 0.55;
      const mesh = createProceduralIceVentMesh(`resource_${node.nodeId}`, this.scene, {
        size: moundSize,
        seed: node.nodeId,
        subdivisions: 4,
      });

      // Reuse one shared translucent frosted icy PBR material across all water vents
      if (!this.sharedIceVentMaterial) {
        this.sharedIceVentMaterial = createProceduralIceVentMaterial(
          this.scene,
          'water_ice_vent_shared_material',
          1.8
        );
      }
      mesh.material = this.sharedIceVentMaterial;

      // Apply deterministic yaw and subtle tilt before measuring world bounds
      const rng = alea(node.nodeId);
      mesh.rotation.y = rng() * Math.PI * 2;
      mesh.rotation.x = (rng() - 0.5) * 0.14;
      mesh.rotation.z = (rng() - 0.5) * 0.14;

      // The final two rings are a buried skirt. Align the waterline to
      // the surface datum so a tilted vent cannot lift its apron clear.
      mesh.position.copyFrom(position);
      mesh.position.y -= 0.016 * moundSize;
      mesh.computeWorldMatrix(true);

      addVentPool(mesh, moundSize);

      // Create water vapor/mist particles rising from the central crater vent
      // The busiest vent emits 44/s with a 1.2 s maximum lifetime.
      const particleSystem = new ParticleSystem(`water_particles_${node.nodeId}`, 56, this.scene);
      // The default additive ONE/ONE blend ignores the texture's soft alpha mask.
      particleSystem.blendMode = ParticleSystem.BLENDMODE_STANDARD;
      particleSystem.particleTexture = mistTexture(this.scene);
      mesh.onDisposeObservable.addOnce(() => {
        if (this.particleSystems.get(node.nodeId) === particleSystem) {
          this.particleSystems.delete(node.nodeId);
          particleSystem.dispose();
        }
      });

      // Colors
      particleSystem.color1 = new Color4(0.76, 0.86, 1.0, 0.22);
      particleSystem.color2 = new Color4(0.68, 0.79, 0.94, 0.12);
      particleSystem.colorDead = new Color4(0.8, 0.89, 0.98, 0.0);

      // Size and lifetime
      particleSystem.minSize = 0.1;
      particleSystem.maxSize = 0.3;
      particleSystem.minLifeTime = 0.3;
      particleSystem.maxLifeTime = 1.2;

      // Emission from the vent opening near the top of the ice mound
      particleSystem.emitter = mesh;
      particleSystem.emitRate = 44;
      particleSystem.minEmitBox = new Vector3(-0.15, 0.33 * moundSize, -0.15);
      particleSystem.maxEmitBox = new Vector3(0.15, 0.365 * moundSize, 0.15);

      // Gravity and speed
      particleSystem.gravity = new Vector3(0.11, -0.25, 0);
      particleSystem.direction1 = new Vector3(-0.5, 1, -0.5);
      particleSystem.direction2 = new Vector3(0.5, 1, 0.5);
      particleSystem.minEmitPower = 0.24;
      particleSystem.maxEmitPower = 0.55;

      // Start the particle system
      particleSystem.start();
      this.particleSystems.set(node.nodeId, particleSystem);

      // Set interaction metadata
      mesh.metadata = {
        isResource: true,
        resourceId: node.nodeId,
        resourceType: node.type,
        chunkId: node.nodeId.split('_').slice(1, 3).join('_'),
        isInteractable: true,
        isLoose: false,
      };

      mesh.receiveShadows = true;
      registerObjectShadow(mesh);
      mesh.isPickable = true;
      return mesh;
    } catch (error) {
      console.error(`Error spawning water node ${node.nodeId}:`, error);
      return null;
    }
  }

  protected async handleResourceInteraction(
    node: ResourceNode,
    playerId: string,
    _mesh?: AbstractMesh,
    _hitPoint?: Vector3,
    report?: ReportResourceChange
  ): Promise<boolean> {
    // Create water item (5-10 units per collection)
    const waterAmount = 5 + Math.floor(Math.random() * 6);
    const water = new Water(waterAmount);

    // Add to player inventory
    if ((await this.inventoryStore.addItem(playerId, water.serialize())) !== waterAmount)
      return false;
    report?.([{ itemId: water.id, delta: waterAmount }]);
    gainExperience({ source: 'terrain.water', amount: 1 });

    return true;
  }

  updateMesh(mesh: Mesh, node: ResourceNode): void {
    if (mesh) {
      // Update particle emission rate based on quantity
      const particleSystem = this.scene.getParticleSystemByID(`water_particles_${node.nodeId}`);
      if (particleSystem) {
        particleSystem.emitRate = 14 + Math.min(30, node.quantity * 0.06);
      }
    }
  }

  dispose(): void {
    // Clean up all particle systems
    for (const particleSystem of this.particleSystems.values()) {
      particleSystem.dispose();
    }
    this.particleSystems.clear();
    if (this.sharedIceVentMaterial) {
      this.sharedIceVentMaterial.dispose(true, true);
      this.sharedIceVentMaterial = null;
    }
    super.dispose();
  }
}
