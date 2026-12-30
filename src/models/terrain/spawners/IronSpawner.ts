import { registerDistancePickup } from '@/models/building/BuildingBounds';
import { detailSurface } from '@/models/scene/SurfaceMaterials';
import { gainExperience } from '@/services/Experience';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import type { ReportResourceChange } from '@/services/ActionFeedback';
import {
  AbstractMesh,
  Color4,
  LoadAssetContainerAsync,
  Mesh,
  ParticleSystem,
  PBRMaterial,
  PhysicsImpostor,
  RawTexture,
  Scene,
  SceneLoader,
  Texture,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import type { ResourceNode } from '@/stores/terrainStore';
import { surfaceResourceSize } from '../SurfaceResources';
import { Spawner } from '../Spawner';
import alea from 'alea';
import { Iron } from '@/models/inventory/items/resources/Iron';
import { useInventoryStore } from '@/stores/inventoryStore';
import {
  chipRockPositionsAtPoint,
  createProceduralIronOreMaterial,
  createProceduralIronOreMesh,
} from './ProceduralRockBuilder';

// The source remains the only physics body and resource target. Babylon
// selects the render geometry per camera, including the sun shadow pass.
export function attachIronDistanceModel(pickup: Mesh, source: Mesh) {
  if (!source.geometry || pickup.isDisposed() || pickup.hasLODLevels) return;
  const distant = new Mesh('iron_distance_' + pickup.name, pickup.getScene());
  source.geometry.applyToMesh(distant);
  distant.material = pickup.material;
  distant.receiveShadows = true;
  distant.isPickable = false;
  pickup.addLODLevel(24, distant);
  registerDistancePickup(pickup, distant, source);
  pickup.onDisposeObservable.addOnce(() => {
    pickup.removeLODLevel(distant);
    distant.dispose();
  });
}

/**
 * IronSpawner handles the spawning and management of iron resource nodes
 */
export class IronSpawner extends Spawner {
  private textureUrl = '/resources/graphics/textures/resources/iron.jpg';
  protected inventoryStore = useInventoryStore();
  private modelLoaded = false;
  private readonly distanceModel: Promise<Mesh | null>;
  private retired = false;
  private disposeDistance?: () => void;
  private sharedDepositMaterial: PBRMaterial | null = null;
  private sharedLooseFallbackMaterial: PBRMaterial | null = null;
  private sharedChipParticleTexture: RawTexture | null = null;
  private activeChipTimers: Set<number> = new Set();
  private meshesAwaitingPhysics: Array<{ mesh: Mesh; isLoose: boolean }> = [];
  private physicsCheckInterval: number | null = null;

  // Configure probabilities and quantities
  private PROBABILITY = {
    LOOSE_IRON: 0.8, // 80% chance for loose iron pieces
    DEPOSIT_MIN_QUANTITY: 30,
    DEPOSIT_MAX_QUANTITY: 120,
  };

  constructor(scene: Scene, mode: 'render' | 'data' = 'render') {
    super(scene);
    // The store creates a temporary generator for each new chunk. Only the
    // persistent scene spawner owns GLBs, ready observers and physics timers.
    if (mode === 'data') {
      this.distanceModel = Promise.resolve(null);
      return;
    }
    this.prefabPath = '/resources/graphics/prefabs/resources/iron.glb'; // Path to iron ore model

    // A small geometry-only asset loads independently. Slow or missing LODs
    // leave the authored model in place without delaying world startup.
    this.distanceModel = LoadAssetContainerAsync(
      '/resources/graphics/prefabs/resources/iron-distance.glb',
      scene
    )
      .then((container) => {
        if (this.retired || scene.isDisposed) {
          container.dispose();
          return null;
        }
        const model = container.meshes.find((m): m is Mesh => m instanceof Mesh && !!m.geometry);
        if (model) this.disposeDistance = () => container.dispose();
        else container.dispose();
        return model ?? null;
      })
      .catch(() => null);

    // Immediate model loading
    this.loadPrefabModel()
      .then(() => {
        this.modelLoaded = true;
        console.log('Iron prefab model loaded successfully, ready for spawning');
      })
      .catch((err) => {
        console.error('Failed to load iron prefab:', err);
      });

    // Start checking for physics engine - we'll apply physics once it's available
    this.startPhysicsCheck();

    // Also listen for scene ready event to ensure we apply physics once everything is loaded
    this.scene.onReadyObservable.addOnce(() => {
      console.log('Scene ready, checking for physics engine availability');
      this.applyDeferredPhysics();
    });
  }

  /**
   * Start an interval to check for physics engine initialization
   */
  private startPhysicsCheck() {
    // Clear any existing interval
    if (this.physicsCheckInterval !== null) {
      window.clearInterval(this.physicsCheckInterval);
    }

    // Check every second for physics engine
    this.physicsCheckInterval = window.setInterval(() => {
      if (this.scene.getPhysicsEngine()) {
        console.log('Physics engine detected, applying deferred physics to iron meshes');
        this.applyDeferredPhysics();

        // Clear the interval once physics is available
        if (this.physicsCheckInterval !== null) {
          window.clearInterval(this.physicsCheckInterval);
          this.physicsCheckInterval = null;
        }
      }
    }, 1000);
  }

  /**
   * Apply physics to all meshes that were created before physics was available
   */
  private applyDeferredPhysics() {
    if (!this.scene.getPhysicsEngine()) {
      console.log('Physics still not available, keeping meshes in queue');
      return;
    }

    console.log(`Applying deferred physics to ${this.meshesAwaitingPhysics.length} iron meshes`);

    this.meshesAwaitingPhysics.forEach((item) => {
      try {
        if (item.isLoose) {
          // For loose iron pieces - full physics with mass
          item.mesh.physicsImpostor = new PhysicsImpostor(
            item.mesh,
            PhysicsImpostor.ConvexHullImpostor,
            { mass: 1, friction: 0.5, restitution: 0.3 },
            this.scene
          );
        } else {
          // For fixed deposits - static physics for collision only
          item.mesh.physicsImpostor = new PhysicsImpostor(
            item.mesh,
            PhysicsImpostor.MeshImpostor,
            { mass: 0, friction: 0.8, restitution: 0.1 },
            this.scene
          );
        }
        console.log(`Successfully applied physics to iron mesh ${item.mesh.name}`);
      } catch (err) {
        console.error(`Failed to apply physics to mesh ${item.mesh.name}:`, err);
      }
    });

    // Clear the array after applying physics
    this.meshesAwaitingPhysics = [];
  }

  getResourceType() {
    return 'iron';
  }

  calculateProbability(chunkX: number, chunkY: number, noiseValue: number): number {
    // Base 50% chance, up to 40% based on noise value
    return 0.5 + noiseValue * 0.7;
  }

  getMinimumCount(): number {
    return 1; // At least 1 iron deposit per chunk
  }

  getMaximumCount(): number {
    return 5; // Maximum 5 iron deposits per chunk
  }

  /**
   * Create a single iron resource node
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
    const padding = 10; // Keep resources away from chunk edges
    const posX = padding + rng() * (width - padding * 2);
    const posY = padding + rng() * (height - padding * 2);

    // Iron deposits rise above the terrain

    // Generate a value between 0-1 to determine loose vs deposit
    const randomValue = rng();

    // Determine quantity and whether it's a loose piece
    // Use clearly defined probability constant
    const isLoose = randomValue < this.PROBABILITY.LOOSE_IRON;

    const posZ = isLoose ? 0 : 1; // Units above ground

    const quantity = isLoose
      ? 1 // Loose pieces always have quantity 1
      : this.PROBABILITY.DEPOSIT_MIN_QUANTITY +
        Math.floor(
          rng() * (this.PROBABILITY.DEPOSIT_MAX_QUANTITY - this.PROBABILITY.DEPOSIT_MIN_QUANTITY)
        );

    // Create node ID
    const nodeId = `${this.getResourceType()}_${chunkX}_${chunkY}_${index}`;

    // console.log(
    //   `Creating iron node: loose=${isLoose}, quantity=${quantity}, random=${randomValue}, threshold=${this.PROBABILITY.LOOSE_IRON}`
    // );

    // Create and return the resource node
    return {
      nodeId,
      type: this.getResourceType(),
      quantity,
      x: posX,
      y: posY,
      z: posZ,
      mined: false,
      loose: isLoose,
    };
  }

  /**
   * Generate all resource nodes for a chunk
   * @param chunkX The X coordinate of the chunk
   * @param chunkY The Y coordinate of the chunk
   * @param width Chunk width
   * @param height Chunk height
   * @param seed Seed string for consistent generation
   * @param noise2D 2D noise function for main resource probability
   * @param noise3D 3D noise function for detailed resource placement
   * @returns Array of resource nodes for the chunk
   */
  public generateResourceNodes(
    chunkX: number,
    chunkY: number,
    width: number,
    height: number,
    seed: string,
    noise2D: (x: number, y: number) => number,
    noise3D: (x: number, y: number, z: number) => number
  ): ResourceNode[] {
    const nodes: ResourceNode[] = [];
    const rng = alea(`${seed}_${this.getResourceType()}`);

    // Get the noise value for this chunk for resource probability
    const noiseValue = (noise2D(chunkX * 0.1, chunkY * 0.1) + 1) * 0.5; // normalize to 0-1

    // Calculate probability for this resource type
    const probability = this.calculateProbability(chunkX, chunkY, noiseValue);

    // Determine if this resource should spawn in this chunk
    if (rng() <= probability) {
      // Determine how many nodes to spawn
      const minCount = this.getMinimumCount();
      const maxCount = this.getMaximumCount();
      const count = minCount + Math.floor(rng() * (maxCount - minCount + 1));

      // Generate each node
      for (let i = 0; i < count; i++) {
        const node = this.createResourceNode(chunkX, chunkY, i, width, height, seed, noise3D);
        nodes.push(node);
      }
    }

    return nodes;
  }

  /**
   * Creates a procedurally generated jagged Martian iron meteorite/ore boulder mesh.
   * @param name Name of the mesh
   * @param size Base size of the mesh
   * @param seed Seed for deterministic randomization
   * @param isLoose Whether this is a small loose iron chunk (lower subdivisions, unflattened base)
   */
  private createProceduralIronMesh(
    name: string,
    size: number,
    seed: string,
    isLoose = false
  ): Mesh {
    return createProceduralIronOreMesh(name, this.scene, {
      size,
      seed,
      subdivisions: isLoose ? 2 : 3,
      flattenBottom: !isLoose,
    });
  }

  async preloadAssets(): Promise<void> {
    // Make sure to preload the model for loose pieces
    if (this.prefabPath && !this.modelLoaded) {
      try {
        console.log(`Preloading iron model from: ${this.prefabPath}`);
        await this.loadPrefabModel();
        this.modelLoaded = true;
      } catch (error) {
        console.error(`Failed to preload iron model: ${error}`);
      }
    }
  }

  /**
   * Loads the iron prefab model
   */
  private async loadPrefabModel(): Promise<void> {
    if (!this.prefabPath) return;

    try {
      // Parse the prefab path into root and filename parts for SceneLoader
      const pathParts = this.prefabPath.split('/');
      const filename = pathParts.pop() || '';
      const rootUrl = pathParts.join('/') + '/';

      console.log(`Loading model from rootUrl: ${rootUrl}, filename: ${filename}`);

      const result = await SceneLoader.ImportMeshAsync('', rootUrl, filename, this.scene);
      if (result.meshes && result.meshes.length > 0) {
        // Get the root mesh and cast it to Mesh type
        const rootMesh = result.meshes[0];

        // Find the actual mesh we want to use (often in a hierarchy)
        let targetMesh = null;

        // Look through all meshes to find one with geometry (not just a transform node)
        for (const mesh of result.meshes) {
          if (mesh.getTotalVertices() > 0) {
            targetMesh = mesh;
            break;
          }
        }

        this.preloadedModel = (targetMesh || rootMesh) as Mesh;

        // Make sure it exists before calling methods on it
        if (this.preloadedModel) {
          if (this.preloadedModel.material instanceof PBRMaterial)
            detailSurface(this.preloadedModel.material, 'stone');
          this.preloadedModel.setEnabled(false); // Hide the original model
          console.log(
            `Successfully loaded iron prefab from ${this.prefabPath} with ${this.preloadedModel.getTotalVertices()} vertices`
          );
        }
      } else {
        console.warn(`Loaded iron prefab but no meshes found`);
      }
    } catch (error) {
      console.error(`Error loading iron prefab model: ${error}`);
    }
  }

  async spawn(node: ResourceNode, position: Vector3): Promise<Mesh | null> {
    try {
      let mesh: Mesh;

      // Create or clone the mesh based on whether it's loose or not
      if (node.loose) {
        if (this.preloadedModel) {
          // Use the prefab model for loose pieces and detach from container parent
          mesh = this.preloadedModel.clone(`resource_${node.nodeId}`, null) as Mesh;
          mesh.parent = null;
          mesh.scaling.setAll(0.3); // Small scale for loose pieces
          mesh.setEnabled(true);
          void this.distanceModel.then((source) => {
            if (source && !this.retired) attachIronDistanceModel(mesh, source);
          });
        } else {
          // Fallback to procedural if prefab isn't available
          const size = 0.3;
          mesh = this.createProceduralIronMesh(`resource_${node.nodeId}`, size, node.nodeId, true);

          if (!this.sharedLooseFallbackMaterial) {
            this.sharedLooseFallbackMaterial = createProceduralIronOreMaterial(
              this.scene,
              'iron_loose_fallback_material',
              1.6
            );
          }
          mesh.material = this.sharedLooseFallbackMaterial;
        }
      } else {
        // Create procedural mesh for deposits
        const size = surfaceResourceSize(node);
        mesh = this.createProceduralIronMesh(`resource_${node.nodeId}`, size, node.nodeId, false);

        // Reuse one shared procedural PBRMaterial across all deposits
        if (!this.sharedDepositMaterial) {
          this.sharedDepositMaterial = createProceduralIronOreMaterial(
            this.scene,
            'iron_deposit_shared_material',
            2.2
          );
        }
        mesh.material = this.sharedDepositMaterial;
      }

      // Add random rotation before measuring world bounds so grounding is exact.
      // Deposits keep their flattened base mostly upright with subtle natural tilt.
      const rng = alea(node.nodeId);
      if (node.loose) {
        mesh.rotation.x = rng() * Math.PI * 2;
        mesh.rotation.y = rng() * Math.PI * 2;
        mesh.rotation.z = rng() * Math.PI * 2;
      } else {
        mesh.rotation.x = (rng() - 0.5) * 0.35;
        mesh.rotation.y = rng() * Math.PI * 2;
        mesh.rotation.z = (rng() - 0.5) * 0.35;
      }

      // Ground the mesh flush onto the terrain surface using its actual world bounding box
      const terrainHeight = position.y;
      mesh.position = position.clone();
      mesh.computeWorldMatrix(true);
      mesh.refreshBoundingInfo();
      const minWorldY = mesh.getBoundingInfo().boundingBox.minimumWorld.y;
      const embedDepth = node.loose ? 0.03 : 0.18;
      mesh.position.y += terrainHeight - minWorldY - embedDepth;
      mesh.computeWorldMatrix(true);

      // Check if physics is enabled before creating physics impostor
      if (!this.scene.getPhysicsEngine()) {
        console.log(
          `Physics not yet available, queueing physics for iron mesh resource_${node.nodeId}`
        );
        // Queue the mesh for physics to be applied later
        this.meshesAwaitingPhysics.push({
          mesh: mesh,
          isLoose: node.loose,
        });
      } else {
        try {
          // Add physics impostor based on type
          if (node.loose) {
            // For loose iron pieces - full physics with mass
            mesh.physicsImpostor = new PhysicsImpostor(
              mesh,
              PhysicsImpostor.ConvexHullImpostor,
              { mass: 1, friction: 0.5, restitution: 0.3 },
              this.scene
            );
          } else {
            // For fixed deposits - static physics for collision only
            mesh.physicsImpostor = new PhysicsImpostor(
              mesh,
              PhysicsImpostor.MeshImpostor,
              { mass: 0, friction: 0.8, restitution: 0.1 },
              this.scene
            );
          }
        } catch (err) {
          console.error('Failed to create physics impostor:', err);
        }
      }

      // Set interaction metadata
      const localMinBaseY = mesh.getBoundingInfo().boundingBox.minimum.y;
      mesh.metadata = {
        isResource: true,
        resourceId: node.nodeId,
        resourceType: this.getResourceType(),
        chunkId: node.nodeId.split('_').slice(1, 3).join('_'),
        isInteractable: true,
        isLoose: node.loose,
        minBaseY: localMinBaseY,
        chipCount: 0,
      };

      // Cast shadows & configure collisions for fixed deposits
      mesh.receiveShadows = true;
      registerObjectShadow(mesh);
      mesh.isPickable = true;

      if (!node.loose) {
        mesh.checkCollisions = true;
        globalThis.collisions?.appendCollisionByMeshes([mesh]);
        // appendCollisionByMeshes hides collision-only meshes and disables picking;
        // restore visibility and pickability so the deposit stays rendered and mineable.
        mesh.isVisible = true;
        mesh.isPickable = true;
      }

      // Ensure collision entries & physics impostors are always cleaned up on disposal
      mesh.onDisposeObservable.addOnce(() => {
        this.cleanupMeshCollision(mesh);
      });

      return mesh;
    } catch (error) {
      console.error(`Error spawning iron node ${node.nodeId}:`, error);
      return null;
    }
  }

  /**
   * Remove a deposit mesh from the global collision list and clean up physics state.
   */
  private cleanupMeshCollision(mesh: AbstractMesh): void {
    mesh.checkCollisions = false;
    mesh.isPickable = false;

    const collisionList = globalThis.collisions?.listCollisions;
    if (collisionList) {
      const idx = collisionList.indexOf(mesh);
      if (idx !== -1) {
        collisionList.splice(idx, 1);
      }
    }

    if (this.meshesAwaitingPhysics.length > 0) {
      this.meshesAwaitingPhysics = this.meshesAwaitingPhysics.filter((item) => item.mesh !== mesh);
    }

    if (mesh.physicsImpostor) {
      mesh.physicsImpostor.dispose();
      mesh.physicsImpostor = null;
    }
  }

  /**
   * Lazily creates a tiny procedural metallic speck texture for mining chip bursts.
   */
  private getChipParticleTexture(): RawTexture {
    if (this.sharedChipParticleTexture) {
      return this.sharedChipParticleTexture;
    }

    const size = 8;
    const data = new Uint8Array(size * size * 4);
    const center = (size - 1) / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = Math.abs(x - center) / center;
        const dy = Math.abs(y - center) / center;
        // Angular rock-shard silhouette
        const inside = dx + dy <= 1.25;
        const idx = (y * size + x) * 4;
        data[idx] = 235;
        data[idx + 1] = 228;
        data[idx + 2] = 220;
        data[idx + 3] = inside ? 255 : 0;
      }
    }

    this.sharedChipParticleTexture = RawTexture.CreateRGBATexture(
      data,
      size,
      size,
      this.scene,
      false,
      false,
      Texture.NEAREST_SAMPLINGMODE
    );
    this.sharedChipParticleTexture.name = 'iron_mining_chip_particle_tex';
    return this.sharedChipParticleTexture;
  }

  /**
   * Spawns a short-lived burst of metallic ore chips at the mining impact point.
   */
  private spawnMiningChipParticles(position: Vector3): void {
    try {
      const ps = new ParticleSystem(`iron_chip_burst_${Date.now()}`, 24, this.scene);
      ps.particleTexture = this.getChipParticleTexture();
      ps.emitter = position.clone();
      ps.minEmitBox = new Vector3(-0.05, -0.05, -0.05);
      ps.maxEmitBox = new Vector3(0.05, 0.05, 0.05);

      ps.color1 = new Color4(0.75, 0.78, 0.84, 1.0);
      ps.color2 = new Color4(0.62, 0.34, 0.22, 1.0);
      ps.colorDead = new Color4(0.35, 0.22, 0.16, 0.0);

      ps.minSize = 0.03;
      ps.maxSize = 0.08;
      ps.minLifeTime = 0.14;
      ps.maxLifeTime = 0.28;
      ps.emitRate = 220;
      ps.manualEmitCount = 18;

      ps.direction1 = new Vector3(-1.4, 1.2, -1.4);
      ps.direction2 = new Vector3(1.4, 2.6, 1.4);
      ps.minEmitPower = 1.2;
      ps.maxEmitPower = 2.8;
      ps.gravity = new Vector3(0, -9.8, 0);
      ps.updateSpeed = 0.016;
      ps.disposeOnStop = true;

      ps.start();

      const timerId = window.setTimeout(() => {
        this.activeChipTimers.delete(timerId);
        ps.stop();
        ps.dispose(false);
      }, 350);
      this.activeChipTimers.add(timerId);
    } catch (err) {
      console.warn('Failed to spawn iron mining chip particles:', err);
    }
  }

  /**
   * Carves a localized chip into a fixed iron deposit mesh in place without scaling or floating.
   */
  private chipDepositMesh(mesh: Mesh, node: ResourceNode, hitPoint?: Vector3): void {
    const rawPositions = mesh.getVerticesData(VertexBuffer.PositionKind);
    const indices = mesh.getIndices();
    if (!rawPositions || !indices) return;

    const positions =
      rawPositions instanceof Float32Array ? rawPositions : new Float32Array(rawPositions);

    mesh.computeWorldMatrix(true);
    const bbox = mesh.getBoundingInfo().boundingBox;

    let localHit: Vector3;
    if (hitPoint) {
      const invWorld = mesh.getWorldMatrix().clone().invert();
      localHit = Vector3.TransformCoordinates(hitPoint, invWorld);
    } else {
      localHit = new Vector3(bbox.maximum.x * 0.85, (bbox.minimum.y + bbox.maximum.y) * 0.55, 0);
    }

    const extent = bbox.extendSize.length();
    const chipRadius = Math.max(0.28, extent * 0.42);
    const chipDepth = Math.max(0.08, extent * 0.14);
    const minBaseY =
      typeof mesh.metadata?.minBaseY === 'number' ? mesh.metadata.minBaseY : bbox.minimum.y;

    const chipCount = (mesh.metadata?.chipCount ?? 0) + 1;
    if (mesh.metadata) {
      mesh.metadata.chipCount = chipCount;
    }

    const { modifiedCount, normals } = chipRockPositionsAtPoint({
      positions,
      indices,
      localHitPoint: { x: localHit.x, y: localHit.y, z: localHit.z },
      chipRadius,
      chipDepth,
      seed: `${node.nodeId}_chip_${chipCount}`,
      minBaseY,
    });

    if (modifiedCount > 0) {
      mesh.updateVerticesData(VertexBuffer.PositionKind, positions, false);
      mesh.updateVerticesData(VertexBuffer.NormalKind, normals, false);
      mesh.refreshBoundingInfo();
    }
  }

  /**
   * Handle mining or collecting iron resources
   */
  protected createResourceItem(quantity: number) {
    return new Iron(quantity);
  }

  protected async handleResourceInteraction(
    node: ResourceNode,
    playerId: string,
    mesh: AbstractMesh,
    hitPoint?: Vector3,
    report?: ReportResourceChange
  ): Promise<boolean> {
    // For loose iron, collect the whole item
    if (node.loose) {
      // Create iron item (1 piece)
      const iron = this.createResourceItem(1);

      // Add to player inventory
      if ((await this.inventoryStore.addItem(playerId, iron.serialize())) !== 1) return false;
      report?.([{ itemId: iron.id, delta: 1 }]);
      gainExperience({ source: 'terrain.iron', amount: 1 });

      // Mark as mined so it disappears
      node.mined = true;

      return true;
    } else {
      // Take only what fits and persist the actual depletion.
      if (node.quantity > 0) {
        const pick = this.inventoryStore.loadout.hand?.id === 'pickaxe';
        const room =
          this.inventoryStore.inventoryItemCount < this.inventoryStore.maxInventorySize
            ? 2
            : this.inventoryStore.items.reduce(
                (n, item) =>
                  item.id === this.getResourceType() ? n + item.maxStackSize - item.quantity : n,
                0
              );
        const mineAmount = Math.min(pick ? 2 : 1, node.quantity, room);
        if (mineAmount < 1) return false;
        const iron = this.createResourceItem(mineAmount);

        // Add to player inventory
        if ((await this.inventoryStore.addItem(playerId, iron.serialize())) !== mineAmount)
          return false;
        report?.([{ itemId: iron.id, delta: mineAmount }]);
        gainExperience({ source: 'terrain.iron', amount: mineAmount });

        // Reduce the deposit quantity
        node.quantity -= mineAmount;

        // Tactile metallic chip burst at the impact point
        this.spawnMiningChipParticles(hitPoint ?? mesh.getAbsolutePosition());

        console.log(
          `Mined ${this.getResourceType()} deposit, remaining quantity: ${node.quantity}`
        );

        if (node.quantity <= 0) {
          node.mined = true;
        } else if (mesh instanceof Mesh) {
          this.chipDepositMesh(mesh, node, hitPoint);
        }

        return true;
      }

      return false;
    }
  }

  protected async updateResourceState(node: ResourceNode, _playerId: string): Promise<number> {
    return node.loose ? 0 : Math.max(0, node.quantity);
  }

  /**
   * Update the mesh to reflect current node state without shrinking or floating fixed deposits.
   */
  updateMesh(mesh: Mesh, node: ResourceNode): void {
    // Hide mesh if fully mined
    if (node.mined) {
      mesh.setEnabled(false);
    }
  }

  protected disposeMesh(mesh: AbstractMesh): void {
    this.cleanupMeshCollision(mesh);
    super.disposeMesh(mesh);
  }

  // Cleanup resources on dispose
  dispose() {
    this.retired = true;
    this.disposeDistance?.();
    this.disposeDistance = undefined;
    if (this.physicsCheckInterval !== null) {
      window.clearInterval(this.physicsCheckInterval);
      this.physicsCheckInterval = null;
    }
    for (const timerId of this.activeChipTimers) {
      window.clearTimeout(timerId);
    }
    this.activeChipTimers.clear();
    if (this.sharedChipParticleTexture) {
      this.sharedChipParticleTexture.dispose();
      this.sharedChipParticleTexture = null;
    }
    if (this.sharedDepositMaterial) {
      this.sharedDepositMaterial.dispose(true, true);
      this.sharedDepositMaterial = null;
    }
    if (this.sharedLooseFallbackMaterial) {
      this.sharedLooseFallbackMaterial.dispose(true, true);
      this.sharedLooseFallbackMaterial = null;
    }
    super.dispose();
  }
}
