import { structureUpgrade } from '@/models/building/StructureUpgrades';
import BuildingSpawnService from '@/services/BuildingSpawnService';
import { chartAt, frameHeadingDelta, normalizeGeographic, projectTerrain } from './PlanetTopology';
import type { PreparedFlightTerrain } from '@/services/PioneerFlightTerrain';
import { computed } from 'vue';
import { useBuildingStore } from '@/stores/buildingStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { foundationRadius } from '@/models/building/FoundationFootprint';
import performanceService from '@/services/PerformanceService';
import {
  Vector3,
  Ray,
  Scene as BabylonScene,
  MeshBuilder,
  Color3,
  StandardMaterial,
  VertexBuffer,
  Mesh,
} from '@babylonjs/core';
import TerrainChunk from './TerrainChunk';
import WorldManager from './WorldManager';
import TerrainProcGen from './TerrainProcGen';
import { sampleGridHeightTriangle, rayMarchHeightfield } from './TerrainHeightSampler';
import { stitchTerrainNormalEdges, type TerrainNormalPatch } from './TerrainNormals';

declare global {
  // eslint-disable-next-line no-var -- TypeScript globalThis augmentation requires var.
  var terrainManager: TerrainManager | undefined;
  interface Window {
    terrainManager?: TerrainManager;
    playerController?: {
      teleportTo: (x: number, z: number) => void;
      enableControls: () => void;
    };
  }
}

export interface TerrainUpdateOptions {
  /** Load neighbours in the current chart, without rebasing a live inertial ship. */
  fixedTangentFrame?: boolean;
}

export interface TerrainChunkDTO {
  x: number;
  y: number;
  heightmap: ArrayBuffer; // Compressed Int16Array
  textureSeed: number;
  noiseSeed: number;
  checksum: number;
}

// Complete concentric neighbourhoods. A fixed prefix of a square loop
// previously filled one side first and left exposed skirts on the other.
export function terrainNeighborhood(
  x: number,
  y: number,
  radius: number,
  chart: 'raster' | 'north' | 'south' = 'raster'
) {
  const candidates = [];
  for (let dx = -radius; dx <= radius; dx++)
    for (let dy = -radius; dy <= radius; dy++) {
      const d = dx * dx + dy * dy;
      if (d > Math.max(2, radius * radius) || (chart === 'raster' && (y + dy < 0 || y + dy >= 72)))
        continue;
      candidates.push({ x: x + dx, y: y + dy, d });
    }
  return candidates.sort((a, b) => a.d - b.d);
}

export default class TerrainManager {
  // Core chunk storage
  public loadedChunks: Map<string, TerrainChunk>;
  public get loadingChunkCount(): number {
    return this.loadingChunks.size;
  }
  private loadingChunks: Set<string>; // Tracks chunks currently in the loadChunk process
  private fullyLoadedChunks: Set<string> = new Set(); // Tracks chunks confirmed ready via markChunkLoaded
  private targetChunksToLoad: Set<string> = new Set(); // Used during initialization

  // Scene reference and configuration
  private scene: BabylonScene;
  private chunkSize: number;
  private renderDistance: number;
  private qualityRefresh = false;

  // Read only static footprint coordinates. Production ticks and moving
  // vehicles must not rebuild the geology around every visible patch.
  private readonly rockExclusions = computed(() =>
    useBuildingStore()
      .placedBuildings.filter((site) => site.blueprintId !== 'hauler_01')
      .map((site) => ({
        x: site.position.x,
        z: site.position.z,
        bay:
          site.blueprintId === 'industrial_factory_01'
            ? Math.atan2(2 * site.rotation.y * site.rotation.w, 1 - 2 * site.rotation.y ** 2)
            : undefined,
        radius:
          (site.foundationFootprint
            ? foundationRadius(site.foundationFootprint)
            : (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2) *
              (structureUpgrade(site)?.width ?? 1)) + 1.25,
      }))
  );

  public setRenderDistance(distance: number): void {
    if (!Number.isFinite(distance)) return;
    const next = Math.max(1, Math.min(3, Math.round(distance)));
    if (next !== this.renderDistance) {
      this.renderDistance = next;
      this.qualityRefresh = true;
    }
  }

  // Tracking state
  private lastPlayerChunkX = -999;
  private lastPlayerChunkY = -999;
  private initialized = false;
  private _isTeleporting = false;
  public debugMode = false; // Enable for visualization

  // Performance and safety limits
  private maxConcurrentChunks = 50;
  private loadGeneration = 0;
  private chunkLoadThrottleTime = 200; // ms between chunk batches
  private lastUpdateTime = 0; // Track last update time
  private debugVerbose = false; // Control verbose logging

  // Lock to prevent concurrent updates
  private loadingLock = false;

  // Scratch vector for allocation-free O(1) height sampling
  private sampleEnginePosScratch = Vector3.Zero();

  private readonly procGen: TerrainProcGen;
  private resetVersion = 0;
  // Includes canceled in-flight work, preventing repeated aborts from exceeding two generators.
  private flightRegionWork: Promise<void> = Promise.resolve();
  private regularNativeChunks = new Set<TerrainChunk>();
  private stagedNativeChunks = new Set<TerrainChunk>();
  private flightReservedSlots = 0;
  private committedResources: {
    key: string;
    x: number;
    z: number;
    chunk: TerrainChunk;
    reset: number;
  }[] = [];
  private resourceWorkers = 0;
  private resourceTimer?: ReturnType<typeof setTimeout>;

  private clearCommittedResources(): void {
    this.committedResources = [];
    clearTimeout(this.resourceTimer);
    this.resourceTimer = undefined;
  }

  /** Commit remains synchronous. Only published native chunks may enter this queue;
   * ProcGen also checks owner disposal before each spawn and after asynchronous spawning. */
  private scheduleCommittedResources(): void {
    if (
      this.resourceTimer !== undefined ||
      !this.committedResources.length ||
      this.scene.isDisposed
    )
      return;
    this.resourceTimer = setTimeout(() => {
      this.resourceTimer = undefined;
      if (this.scene.isDisposed) {
        this.clearCommittedResources();
        return;
      }
      while (this.resourceWorkers < 2 && this.committedResources.length) {
        const job = this.committedResources.shift()!;
        const mesh = job.chunk.getMesh();
        if (
          job.reset !== this.resetVersion ||
          this.loadedChunks.get(job.key) !== job.chunk ||
          !mesh ||
          mesh.isDisposed() ||
          !mesh.isEnabled() ||
          !job.chunk.isFullyReady()
        )
          continue;
        this.resourceWorkers++;
        void this.procGen
          .processChunk(job.x, job.z, mesh)
          .catch((error) => {
            console.error('Failed to process committed flight terrain', error);
          })
          .finally(() => {
            this.resourceWorkers--;
            this.scheduleCommittedResources();
          });
      }
    }, 0);
  }

  private regularResidentCount(): number {
    // Includes retired-generation IO after clear/rebase; loaded/loading collections alone
    // lose these jobs, and a loaded chunk may still be processing procedural scenery.
    const resident = new Set(this.loadedChunks.values());
    for (const chunk of this.regularNativeChunks) resident.add(chunk);
    return resident.size;
  }

  public get nativeChunkBudget() {
    return {
      resident: this.regularResidentCount() + this.stagedNativeChunks.size,
      reserved: this.flightReservedSlots,
      capacity: this.maxConcurrentChunks,
    };
  }

  private trackRegularChunk(chunk: TerrainChunk): void {
    this.regularNativeChunks.add(chunk);
    chunk.getMesh()?.onDisposeObservable.addOnce(() => this.regularNativeChunks.delete(chunk));
  }

  private reserveFlightCapacity(count: number): void {
    const origin = WorldManager.getGlobalPlayerPosition();
    const center = WorldManager.getChunkCoordinates(origin);
    const cx = this.lastPlayerChunkX === -999 ? center.x : this.lastPlayerChunkX;
    const cz = this.lastPlayerChunkY === -999 ? center.y : this.lastPlayerChunkY;
    // Keep the full useful active neighbourhood, not just the central collision patch.
    const keep = this.renderDistance + 1;
    const irrelevant = [...this.loadedChunks]
      .map(([key, chunk]) => {
        const [x, z] = key.split('_').map(Number);
        return { key, chunk, distance: Math.max(Math.abs(x - cx), Math.abs(z - cz)) };
      })
      .filter(
        ({ key, chunk, distance }) =>
          distance > keep && chunk.isFullyReady() && !this.loadingChunks.has(key)
      )
      .sort((a, b) => b.distance - a.distance);
    for (const { key, chunk } of irrelevant) {
      if (
        this.regularResidentCount() + this.flightReservedSlots + count <=
        this.maxConcurrentChunks
      )
        break;
      chunk.dispose();
      this.loadedChunks.delete(key);
      this.fullyLoadedChunks.delete(key);
    }
    if (this.regularResidentCount() + this.flightReservedSlots + count > this.maxConcurrentChunks)
      throw Object.assign(
        new Error('Native terrain budget is occupied by active coverage or pending loads'),
        { name: 'TerrainCapacityError' }
      );
    this.flightReservedSlots += count;
  }

  constructor(scene: BabylonScene, chunkSize = 128, renderDistance = 3) {
    this.scene = scene;
    this.loadedChunks = new Map();
    this.loadingChunks = new Set();
    this.chunkSize = chunkSize;
    this.renderDistance = renderDistance;

    this.procGen = TerrainProcGen.getInstance(scene);
    scene.onDisposeObservable.addOnce(() => this.clearCommittedResources());

    console.log(
      `TerrainManager initialized with chunk size ${chunkSize} and render distance ${renderDistance}`
    );
  }

  /**
   * Initialize terrain at a specific global position
   */
  public async initialize(
    globalPosition: Vector3 = WorldManager.getGlobalPlayerPosition()
  ): Promise<void> {
    await this.clearAllChunks();
    WorldManager.setGlobalPlayerPosition(globalPosition);

    const { x: chunkX, y: chunkY } = WorldManager.getChunkCoordinates(globalPosition);

    // Load the center chunk synchronously before player spawning begins
    await this.loadChunk(chunkX, chunkY);

    this.lastPlayerChunkX = chunkX;
    this.lastPlayerChunkY = chunkY;
    this.initialized = true;
    console.log(`Terrain initialized with center chunk (${chunkX}, ${chunkY}) ready.`);
  }

  /** Prepare native collision without touching WorldManager, an actor or a save.
   * Explicit charts and disabled meshes isolate generation from the active surface. */
  public prepareFlightRegion(
    point: { x: number; y?: number; z: number },
    signal?: AbortSignal
  ): Promise<PreparedFlightTerrain> {
    const canceled = () => {
      if (signal?.aborted || this.scene.isDisposed)
        throw Object.assign(new Error('Flight terrain preparation canceled'), {
          name: 'AbortError',
        });
    };
    const prepare = async (): Promise<PreparedFlightTerrain> => {
      canceled();
      if (![point.x, point.y ?? 0, point.z].every(Number.isFinite))
        throw new RangeError('Invalid flight terrain address');
      const geographic = normalizeGeographic(point);
      const address = Object.freeze({ ...geographic, y: point.y ?? 0 });
      const chart = chartAt(address),
        center = projectTerrain(address, chart);
      const cx = Math.floor(center.x / this.chunkSize),
        cz = Math.floor(center.z / this.chunkSize);
      const pending = terrainNeighborhood(cx, cz, 1, chart);
      const chunks = new Map<string, TerrainChunk>();
      let committed = false,
        disposed = false;
      let reservation = 0;
      const releaseReservation = () => {
        this.flightReservedSlots -= reservation;
        reservation = 0;
      };
      const dispose = () => {
        if (committed || disposed) return;
        disposed = true;
        for (const chunk of chunks.values()) {
          chunk.dispose();
          this.stagedNativeChunks.delete(chunk);
        }
        chunks.clear();
        releaseReservation();
      };
      try {
        this.reserveFlightCapacity(pending.length);
        reservation = pending.length;
        for (let i = 0; i < pending.length; i += 2) {
          canceled();
          // Wait for both generators even after failure, so a retry cannot overlap them.
          const batch = await Promise.allSettled(
            pending.slice(i, i + 2).map(async ({ x, y }) => {
              const chunk = new TerrainChunk(x, y, this.chunkSize, this.scene, {
                chart,
                staged: true,
              });
              this.stagedNativeChunks.add(chunk);
              try {
                await chunk.generate();
                canceled();
                if (disposed || !chunk.isFullyReady())
                  throw new Error('Flight terrain native surface unavailable');
                chunks.set(`${x}_${y}`, chunk);
              } catch (error) {
                chunk.dispose();
                this.stagedNativeChunks.delete(chunk);
                throw error;
              }
            })
          );
          const failed = batch.find((result) => result.status === 'rejected');
          if (failed?.status === 'rejected') throw failed.reason;
        }
        canceled();
        return {
          address,
          chart,
          heightAtOffset: (dx, dz) => {
            if (disposed || ![dx, dz].every(Number.isFinite)) return null;
            const x = center.x + dx,
              z = center.z + dz;
            const ix = Math.floor(x / this.chunkSize),
              iz = Math.floor(z / this.chunkSize);
            const chunk = chunks.get(`${ix}_${iz}`),
              positions = chunk?.getMutablePositions();
            return positions && chunk
              ? sampleGridHeightTriangle(
                  positions,
                  chunk.getResolution(),
                  this.chunkSize,
                  x - ix * this.chunkSize,
                  z - iz * this.chunkSize
                )
              : null;
          },
          commit: () => {
            canceled();
            if (committed || disposed) throw new Error('Flight terrain region already retired');
            if (!chunks.size || [...chunks.values()].some((chunk) => !chunk.isFullyReady()))
              throw new Error('Flight terrain region is not ready');
            const previousOrigin = WorldManager.getGlobalPlayerPosition();
            const previousChart = WorldManager.terrainChart;
            // Keep the previous surface intact until the synchronous positioning succeeds.
            try {
              WorldManager.setGlobalPlayerPosition(
                new Vector3(address.x, address.y, address.z),
                chart
              );
              for (const [key, chunk] of chunks) {
                const [x, z] = key.split('_').map(Number);
                chunk.setPosition(
                  WorldManager.terrainToEngine(
                    new Vector3(x * this.chunkSize, 0, z * this.chunkSize)
                  )
                );
              }
            } catch (error) {
              WorldManager.setGlobalPlayerPosition(previousOrigin, previousChart);
              dispose();
              throw error;
            }
            this.resetVersion++;
            this.loadGeneration++;
            for (const chunk of this.loadedChunks.values()) chunk.dispose();
            this.loadedChunks.clear();
            this.loadingChunks.clear();
            this.fullyLoadedChunks.clear();
            this.targetChunksToLoad.clear();
            for (const [key, chunk] of chunks) {
              const mesh = chunk.getMesh()!;
              mesh.name = `terrain_chunk_${key}`;
              mesh.setEnabled(true);
              this.loadedChunks.set(key, chunk);
              this.stagedNativeChunks.delete(chunk);
              this.trackRegularChunk(chunk);
              this.fullyLoadedChunks.add(key);
              const [x, z] = key.split('_').map(Number);
              mesh.onDisposeObservable.addOnce(() => this.procGen.cleanupChunk(x, z));
              this.stitchChunkSeams(chunk, x, z);
            }
            this.lastPlayerChunkX = cx;
            this.lastPlayerChunkY = cz;
            this.initialized = true;
            this.qualityRefresh = true;
            this.lastUpdateTime = 0;
            releaseReservation();
            committed = true;
            this.clearCommittedResources();
            this.committedResources = [...chunks].map(([key, chunk]) => {
              const [x, z] = key.split('_').map(Number);
              return { key, x, z, chunk, reset: this.resetVersion };
            });
            this.scheduleCommittedResources();
            return {
              previousOrigin,
              previousChart,
              origin: WorldManager.getGlobalPlayerPosition(),
            };
          },
          dispose,
        };
      } catch (error) {
        dispose();
        throw error;
      }
    };
    const work = this.flightRegionWork.then(prepare);
    this.flightRegionWork = work.then(
      () => {},
      () => {}
    );
    return work;
  }

  /**
   * Update chunks based on player position - call this frequently!
   */
  public updateChunks(playerEnginePosition: Vector3, options: TerrainUpdateOptions = {}): void {
    const start = performanceService.begin();
    try {
      this.updateChunksMeasured(playerEnginePosition, options);
    } finally {
      performanceService.end('terrain.update', start);
    }
  }

  // Also called before dropping a player onto a freshly loaded destination.
  public updateGeology(chunk: TerrainChunk, player: Vector3) {
    const range = this.renderDistance === 1 ? 0 : this.renderDistance === 2 ? 32 : 52;
    chunk.updateScree(player, range, this.rockExclusions.value);
  }

  private updateChunksMeasured(playerEnginePosition: Vector3, options: TerrainUpdateOptions): void {
    if (!this.initialized || this._isTeleporting) return;

    // Rate limit updates to prevent overloading
    const now = performance.now();
    if (now - this.lastUpdateTime < 250) return; // Limit to 4 updates per second max
    this.lastUpdateTime = now;

    // CRITICAL: Protect against concurrent updates with a lock
    if (this.loadingLock) {
      if (this.debugVerbose) console.log('Skipping update - terrain locked');
      return;
    }

    // ⭐ IMPORTANT: First, store a consistent copy of the player position to use throughout this method
    const playerEngineCopy = playerEnginePosition.clone();
    const geographic = WorldManager.toGlobal(playerEngineCopy);
    const chart = WorldManager.terrainChart;
    const enter = chart === 'raster' && (geographic.z < 1024 || geographic.z > 9216 - 1024);
    const leave =
      chart === 'north' ? geographic.z > 1792 : chart === 'south' && geographic.z < 9216 - 1792;
    if (!options.fixedTangentFrame && (enter || leave) && window.game) {
      const nextChart = chartAt(geographic);
      if (nextChart !== chart) {
        const turn = frameHeadingDelta(chart, nextChart, geographic);
        this._isTeleporting = true;
        void window.game
          .teleportToVirtualPosition(geographic)
          .then((ok) => {
            if (ok) {
              const head = this.scene.meshes.find((m) => m.name.startsWith('playerHead_'));
              if (head) head.rotation.y += turn;
              const foot = this.scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
              if (foot) foot.rotation.y += turn;
            }
          })
          .finally(() => {
            this._isTeleporting = false;
          });
        return;
      }
    }

    // Convert engine position to global position
    const playerGlobalPos = WorldManager.toTerrain(playerEngineCopy);

    // Calculate current chunk coordinates
    const playerChunkX = Math.floor(playerGlobalPos.x / this.chunkSize);
    const playerChunkY = Math.floor(playerGlobalPos.z / this.chunkSize);

    // Sanity check coordinates to catch corrupted positions
    if (
      !isFinite(playerChunkX) ||
      !isFinite(playerChunkY) ||
      (WorldManager.terrainChart === 'raster' && (playerChunkY < 0 || playerChunkY >= 72))
    ) {
      console.error('CRITICAL: Invalid chunk coordinates:', { x: playerChunkX, y: playerChunkY });
      return; // Skip this update entirely
    }

    // Check for too many chunks - emergency cleanup if needed
    if (this.loadedChunks.size > this.maxConcurrentChunks) {
      console.warn(
        `EMERGENCY: Too many chunks (${this.loadedChunks.size}/${this.maxConcurrentChunks}), forcing cleanup`
      );
      this.emergencyCleanup(playerChunkX, playerChunkY);
    }

    // IMPORTANT: Always ensure the current chunk is loaded or loading
    // const currentChunkKey = this.getChunkKey(playerChunkX, playerChunkY);
    // if (!this.loadedChunks.has(currentChunkKey) && !this.loadingChunks.has(currentChunkKey)) {
    //   if (this.debugVerbose)
    //     console.log(`Current chunk ${currentChunkKey} not loaded, loading immediately`);
    //   // Don't await here, let it load in the background
    //   this.loadChunk(playerChunkX, playerChunkY, true);
    // }

    // Only update chunk loading/unloading if player moved to a different chunk
    // Prune completed background loads too, including after reducing quality.
    this.unloadDistantChunks(playerChunkX, playerChunkY);
    for (const chunk of this.loadedChunks.values()) this.updateGeology(chunk, playerEnginePosition);
    if (
      this.qualityRefresh ||
      playerChunkX !== this.lastPlayerChunkX ||
      playerChunkY !== this.lastPlayerChunkY
    ) {
      this.qualityRefresh = false;
      console.log(
        `Player moved to new chunk (${playerChunkX}, ${playerChunkY}) from (${this.lastPlayerChunkX}, ${this.lastPlayerChunkY})`
      );
      this.lastPlayerChunkX = playerChunkX;
      this.lastPlayerChunkY = playerChunkY;

      // Set loading lock to prevent concurrent updates during surrounding/unload calls
      this.loadingLock = true;
      try {
        this.loadSurroundingChunks(playerChunkX, playerChunkY); // Starts async loading
        this.unloadDistantChunks(playerChunkX, playerChunkY);
      } finally {
        this.loadingLock = false; // Ensure lock is released
      }
    }
  }

  /**
   * Load a single terrain chunk. This is the primary public loading method.
   * It handles creation, generation (including internal readiness waits),
   * positioning, and adding to the loaded map.
   */
  public async loadChunk(x: number, y: number): Promise<TerrainChunk | null> {
    // Validate chunk coordinates
    if (
      !Number.isSafeInteger(x) ||
      !Number.isSafeInteger(y) ||
      (WorldManager.terrainChart === 'raster' && (y < 0 || y >= 72))
    ) {
      console.error(`Invalid chunk request: ${x},${y}`);
      return null;
    }

    const key = this.getChunkKey(x, y);

    // Check if already loaded and ready (using the simplified check)
    const existingChunk = this.loadedChunks.get(key);
    if (existingChunk && existingChunk.isFullyReady()) {
      // console.log(`Chunk ${key} already loaded and ready.`);
      return existingChunk;
    }

    // If chunk is already loading, wait for it to finish
    if (this.loadingChunks.has(key)) {
      if (this.debugVerbose) console.log(`Chunk ${key} is already loading, waiting...`);
      while (this.loadingChunks.has(key)) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      // After waiting, check if it's now loaded and ready
      const potentiallyLoadedChunk = this.loadedChunks.get(key);
      if (potentiallyLoadedChunk && potentiallyLoadedChunk.isFullyReady()) {
        if (this.debugVerbose) console.log(`Chunk ${key} finished loading and is ready.`);
        return potentiallyLoadedChunk;
      } else {
        console.warn(`Chunk ${key} finished loading process but is not ready.`);
        return null; // Indicate failure after waiting
      }
    }

    // If not loaded/ready, proceed to load/generate
    if (this.regularResidentCount() + this.flightReservedSlots >= this.maxConcurrentChunks)
      return null;
    if (this.debugVerbose) console.log(`Loading terrain chunk (${x}, ${y})...`);
    const reset = this.resetVersion;
    this.loadingChunks.add(key);

    let chunk: TerrainChunk | null = null;
    try {
      // Dispose any existing mesh remnants (safety check)
      const existingMesh = this.scene.getMeshByName(`terrain_chunk_${x}_${y}`);
      if (existingMesh) {
        console.warn(`Disposing existing mesh remnant for chunk (${x}, ${y})`);
        if (existingMesh.material) existingMesh.material.dispose();
        existingMesh.dispose(true, true);
      }

      // Create and generate the chunk - await ensures it's fully ready internally
      chunk = new TerrainChunk(x, y, this.chunkSize, this.scene);
      this.regularNativeChunks.add(chunk);
      const generated = chunk.generate();
      this.trackRegularChunk(chunk);
      await generated; // This now waits for mesh/material readiness internally

      if (this.scene.isDisposed || reset !== this.resetVersion) {
        chunk.dispose();
        return null;
      }
      // Bind cleanup to the exact mesh that owns the resources. This also
      // covers direct disposal during a rebase or scene teardown.
      const mesh = chunk.getMesh()!;
      mesh.onDisposeObservable.addOnce(() => this.procGen.cleanupChunk(x, y));

      // --- Position the chunk AFTER it's fully generated and ready ---
      const globalChunkPos = new Vector3(x * this.chunkSize, 0, y * this.chunkSize);
      const enginePos = WorldManager.terrainToEngine(globalChunkPos);
      chunk.setPosition(enginePos); // Set position

      if (this.debugVerbose)
        console.log(`Chunk ${key} generated and positioned at ${enginePos.toString()}`);
      // --- End Positioning ---

      // Store in loaded chunks map ONLY after successful generation and positioning
      this.loadedChunks.set(key, chunk);
      this.stitchChunkSeams(chunk, x, y);
      this.markChunkLoaded(x, y);
      BuildingSpawnService.reconcileCapGround((px, pz) => this.sampleHeightAtEngine(px, pz)); // Update tracking

      // Process procedural generation elements
      await this.procGen.processChunk(x, y, mesh);
      if (this.scene.isDisposed || mesh.isDisposed() || reset !== this.resetVersion) return null;

      console.log(`Successfully loaded chunk ${key}`);
      return chunk; // Return the ready and positioned chunk
    } catch (error) {
      if (chunk) {
        chunk.dispose();
        this.regularNativeChunks.delete(chunk);
        if (this.loadedChunks.get(key) === chunk) {
          this.loadedChunks.delete(key);
          this.fullyLoadedChunks.delete(key);
        }
      }
      console.error(`Failed to load chunk (${x}, ${y}):`, error);
      // Chunk dispose is handled within generate's catch block now
      return null; // Indicate failure
    } finally {
      if (reset === this.resetVersion) this.loadingChunks.delete(key);
    }
  }

  /**
   * Load chunks surrounding the player asynchronously.
   */
  private loadSurroundingChunks(centerX: number, centerY: number): void {
    const generation = ++this.loadGeneration;
    const pending = terrainNeighborhood(
      centerX,
      centerY,
      this.renderDistance,
      WorldManager.terrainChart
    ).filter(({ x, y }) => {
      const key = this.getChunkKey(x, y);
      return !this.loadedChunks.has(key) && !this.loadingChunks.has(key);
    });
    // Keep the near pair first. Retire stale timers on travel, quality change
    // or a new centre. Only trim the warm cache when the budget needs it.
    const loadBatch = async (index: number) => {
      if (generation !== this.loadGeneration || this.scene.isDisposed || index >= pending.length)
        return;
      const batch = pending.slice(index, index + 2);
      if (
        this.regularResidentCount() + this.flightReservedSlots + batch.length >
        this.maxConcurrentChunks
      )
        this.unloadDistantChunks(centerX, centerY, this.renderDistance);
      const capacity =
        this.maxConcurrentChunks - this.regularResidentCount() - this.flightReservedSlots;
      const count = Math.max(0, Math.min(capacity, batch.length));
      await Promise.all(batch.slice(0, count).map(({ x, y }) => this.loadChunk(x, y)));
      if (index + count < pending.length && generation === this.loadGeneration)
        setTimeout(() => void loadBatch(index + count), this.chunkLoadThrottleTime);
    };
    void loadBatch(0);
  }

  /**
   * Unload chunks that are too far from the player
   */
  private unloadDistantChunks(
    playerChunkX: number,
    playerChunkY: number,
    bufferDistance?: number // Keep optional buffer override if used elsewhere
  ): void {
    // Use a safer unloading policy - keep more chunks loaded but be strict about distant ones
    const coreDistance = 1; // Always keep chunks within 1 unit of player

    // *** INCREASE BUFFER DISTANCE ***
    // Increase the buffer from +1 to +2 (or even +3 if needed)
    const maxDistance = bufferDistance ?? this.renderDistance + 1; // Increased buffer

    if (this.debugVerbose)
      console.log(
        `Unloading chunks outside distance ${maxDistance} from (${playerChunkX}, ${playerChunkY})`
      );

    // Create a map of chunks that must be kept
    const criticalChunks = new Set<string>();

    // Mark critical chunks we must never unload (player chunk + immediate neighbors)
    for (let dx = -coreDistance; dx <= coreDistance; dx++) {
      for (let dy = -coreDistance; dy <= coreDistance; dy++) {
        const x = playerChunkX + dx;
        const y = playerChunkY + dy;

        // Skip invalid coordinates
        if (
          !Number.isSafeInteger(x) ||
          !Number.isSafeInteger(y) ||
          (WorldManager.terrainChart === 'raster' && (y < 0 || y >= 72))
        )
          continue;

        criticalChunks.add(this.getChunkKey(x, y));
      }
    }

    // Get a list of all chunk coordinates from loadedChunks
    const allLoadedKeys = Array.from(this.loadedChunks.keys());
    const chunksToUnload: string[] = [];

    for (const key of allLoadedKeys) {
      // Never unload critical chunks
      if (criticalChunks.has(key)) continue;

      const [xStr, yStr] = key.split('_');
      const x = parseInt(xStr, 10);
      const y = parseInt(yStr, 10);

      // Calculate distance
      const distance = Math.max(Math.abs(x - playerChunkX), Math.abs(y - playerChunkY));

      // Use the updated maxDistance
      if (distance > maxDistance) {
        chunksToUnload.push(key);
      }
    }

    if (chunksToUnload.length > 0) {
      console.log(`Unloading ${chunksToUnload.length} distant chunks:`, chunksToUnload);
      for (const key of chunksToUnload) {
        const chunk = this.loadedChunks.get(key);
        if (chunk) {
          chunk.dispose();
        }
        this.loadedChunks.delete(key);
        this.fullyLoadedChunks.delete(key); // Also remove from fully loaded tracking
      }
    } else if (this.debugVerbose) {
      console.log('No distant chunks to unload.');
    }
  }

  /**
   * Fallback terrain when chunk loading fails
   */
  private createEmergencyTerrain(): void {
    console.warn('Creating emergency terrain at origin');

    const existingEmergency = this.scene.getMeshByName('emergency_terrain');
    if (existingEmergency) return; // Don't create multiple

    const emergencyGround = MeshBuilder.CreateGround(
      'emergency_terrain',
      { width: this.chunkSize * 3, height: this.chunkSize * 3 },
      this.scene
    );

    const material = new StandardMaterial('emergency_material', this.scene);
    material.diffuseColor = new Color3(0.8, 0.4, 0.3);
    emergencyGround.material = material;
    emergencyGround.checkCollisions = true;
    emergencyGround.isPickable = true;
    // Position it at the engine origin
    emergencyGround.position = Vector3.Zero();
  }

  /**
   * Clear all loaded chunks and reset state
   */
  public async clearAllChunks(): Promise<void> {
    console.log('Clearing all terrain chunks...');

    this.resetVersion++;
    this.clearCommittedResources();
    this.loadGeneration++;
    // Dispose all chunks
    for (const chunk of this.loadedChunks.values()) {
      chunk.dispose();
    }

    // Clear collections
    this.loadedChunks.clear();
    this.loadingChunks.clear();
    this.fullyLoadedChunks.clear();
    this.targetChunksToLoad.clear();

    // Reset tracking
    this.lastPlayerChunkX = -999;
    this.lastPlayerChunkY = -999;

    // Allow time for scene cleanup? Might not be necessary.
    // await new Promise(resolve => setTimeout(resolve, 50));
    console.log('Terrain chunks cleared.');
  }

  // State management methods
  public lockForTeleport(isLocked: boolean): void {
    console.log(`Terrain Manager ${isLocked ? 'locked' : 'unlocked'} for teleport.`);
    this._isTeleporting = isLocked;
  }

  public get hasInitialized(): boolean {
    return this.initialized;
  }

  public set hasInitialized(value: boolean) {
    // Only allow setting to true once? Or manage state carefully.
    if (value && !this.initialized) {
      console.log('Terrain Manager marked as initialized.');
    }
    this.initialized = value;
  }

  public get isTeleporting(): boolean {
    return this._isTeleporting;
  }

  public getChunkSize(): number {
    return this.chunkSize;
  }

  // Update loadPriorityChunk to use the consolidated loadChunk
  public loadPriorityChunk(x: number, y: number): Promise<TerrainChunk | null> {
    // Simply call the consolidated loadChunk, priority is handled internally if needed
    // Pass true for highPriority argument
    return this.loadChunk(x, y);
  }

  public loadSurroundingChunksAsync(centerX: number, centerY: number): void {
    // This method now just calls the private version which handles async loading
    this.loadSurroundingChunks(centerX, centerY);
  }

  // Compatibility methods with old API (if needed, review usage)
  public loadRemoteChunk(data: TerrainChunkDTO): void {
    // This bypasses the standard loading flow and readiness checks. Use with caution.
    console.warn('Using loadRemoteChunk - bypassing standard loading pipeline.');
    const key = `${data.x}_${data.y}`;
    if (!this.loadedChunks.has(key) && !this.loadingChunks.has(key)) {
      if (this.regularResidentCount() + this.flightReservedSlots >= this.maxConcurrentChunks)
        return;
      const chunk = new TerrainChunk(data.x, data.y, this.chunkSize, this.scene);
      // applyNetworkData doesn't have the full readiness pipeline of generate()
      this.regularNativeChunks.add(chunk);
      try {
        chunk.applyNetworkData(data);
        this.trackRegularChunk(chunk);
      } catch (error) {
        chunk.dispose();
        this.regularNativeChunks.delete(chunk);
        throw error;
      }
      // Manually position? Assume network data implies position?
      const globalChunkPos = new Vector3(data.x * this.chunkSize, 0, data.y * this.chunkSize);
      const enginePos = WorldManager.terrainToEngine(globalChunkPos);
      chunk.setPosition(enginePos);
      // Add to map, but it might not be "fully ready" in the new sense
      this.loadedChunks.set(key, chunk);
      // Mark as loaded? This might be incorrect.
      // this.markChunkLoaded(data.x, data.y);
    }
  }

  public unloadChunk(x: number, y: number): void {
    const key = `${x}_${y}`;
    if (this.loadedChunks.has(key)) {
      console.log(`Unloading chunk ${key} via direct call.`);
      this.loadedChunks.get(key)?.dispose();
      this.loadedChunks.delete(key);
      this.fullyLoadedChunks.delete(key);
    }
  }

  public hasChunk(x: number, y: number): boolean {
    // Check if it's in the loaded map AND considered fully ready
    const chunk = this.loadedChunks.get(this.getChunkKey(x, y));
    return !!(chunk && chunk.isFullyReady());
  }

  public getActiveChunkCoordinates(): { x: number; y: number }[] {
    const coordinates: { x: number; y: number }[] = [];
    for (const [key, chunk] of this.loadedChunks.entries()) {
      // Optionally, only return coordinates of chunks that are fully ready
      if (chunk.isFullyReady()) {
        const [x, y] = key.split('_').map(Number);
        coordinates.push({ x, y });
      }
    }
    return coordinates;
  }

  public isChunkReady(x: number, y: number): boolean {
    // Use the simplified check: is it in the map and isFullyReady?
    const chunk = this.loadedChunks.get(this.getChunkKey(x, y));
    return !!(chunk && chunk.isFullyReady());
  }

  // Update getRaycastableChunk to simply check the map and readiness
  public getRaycastableChunk(x: number, y: number): TerrainChunk | null {
    const key = this.getChunkKey(x, y);
    const chunk = this.loadedChunks.get(key);

    // If chunk exists in the map, it means loadChunk started.
    // Check if it's also fully ready before returning.
    if (chunk && chunk.isFullyReady()) {
      return chunk;
    } else if (chunk) {
      // Chunk exists but isn't ready (might still be loading/generating)
      if (this.debugVerbose)
        console.log(`Chunk ${key} found in map but isFullyReady() returned false.`);
      return null;
    } else {
      // Chunk not found in loaded map at all
      // if (this.debugVerbose) console.log(`Chunk ${key} not found in loadedChunks map.`);
      return null;
    }
  }

  /**
   * O(1) heightfield lookup at engine-space `(engineX, engineZ)` using bilinear interpolation
   * over the owning chunk's main vertex grid. Returns `null` if the chunk is not loaded/ready.
   */
  public sampleHeightAtEngine(
    engineX: number,
    engineZ: number
  ): { y: number; chunkId: string } | null {
    if (!Number.isFinite(engineX) || !Number.isFinite(engineZ)) {
      return null;
    }

    this.sampleEnginePosScratch.set(engineX, 0, engineZ);
    const globalPos = WorldManager.toTerrain(this.sampleEnginePosScratch);

    const chunkX = Math.floor(globalPos.x / this.chunkSize);
    const chunkY = Math.floor(globalPos.z / this.chunkSize);
    if (WorldManager.terrainChart === 'raster' && (chunkY < 0 || chunkY >= 72)) {
      return null;
    }

    const key = this.getChunkKey(chunkX, chunkY);
    const chunk = this.loadedChunks.get(key);
    if (!chunk || !chunk.isFullyReady()) {
      return null;
    }

    const positions = chunk.getMutablePositions();
    if (!positions) {
      return null;
    }

    const mesh = chunk.getMesh();
    const rawLocalX = mesh ? engineX - mesh.position.x : globalPos.x - chunkX * this.chunkSize;
    const rawLocalZ = mesh ? engineZ - mesh.position.z : globalPos.z - chunkY * this.chunkSize;
    const localX = Math.max(0, Math.min(this.chunkSize, rawLocalX));
    const localZ = Math.max(0, Math.min(this.chunkSize, rawLocalZ));

    const sampledY = sampleGridHeightTriangle(
      positions,
      chunk.getResolution(),
      this.chunkSize,
      localX,
      localZ
    );
    if (sampledY === null) {
      return null;
    }

    const yOffset = mesh ? mesh.position.y : 0;
    return { y: sampledY + yOffset, chunkId: key };
  }

  /**
   * Fast O(steps) heightfield raycast against loaded terrain chunks with zero triangle iteration.
   */
  public raycastTerrainFast(
    ray: Ray,
    maxDistance: number
  ): { point: Vector3; distance: number; chunkId: string } | null {
    if (!Number.isFinite(maxDistance) || maxDistance <= 0) {
      return null;
    }

    const hit = rayMarchHeightfield({
      origin: ray.origin,
      direction: ray.direction,
      maxDistance,
      sampleHeight: (x, z) => this.sampleHeightAtEngine(x, z),
    });

    if (!hit) {
      return null;
    }

    return {
      point: new Vector3(hit.x, hit.y, hit.z),
      distance: hit.distance,
      chunkId: hit.chunkId,
    };
  }

  /**
   * Emergency cleanup when too many chunks are loaded
   */
  private emergencyCleanup(playerChunkX: number, playerChunkY: number): void {
    console.warn('Performing emergency chunk cleanup');

    // Keep only the chunks closest to the player
    const chunkEntries = Array.from(this.loadedChunks.entries()).map(([key, chunk]) => {
      const [x, y] = key.split('_').map(Number);
      const distance = Math.max(Math.abs(x - playerChunkX), Math.abs(y - playerChunkY));
      return { key, chunk, distance };
    });

    // Sort by distance (closest first)
    chunkEntries.sort((a, b) => a.distance - b.distance);

    // Keep only the closest chunks within our limit
    const maxToKeep = Math.floor(this.maxConcurrentChunks / 2); // Keep half our max as safety
    const chunksToRemove = chunkEntries.slice(maxToKeep);

    // Dispose the distant chunks
    for (const { key, chunk } of chunksToRemove) {
      console.log(`Emergency cleanup: Disposing chunk ${key}`);
      chunk.dispose();
      this.loadedChunks.delete(key);
      this.fullyLoadedChunks.delete(key); // Also remove from fully loaded tracking
    }

    console.warn(`Emergency cleanup complete: Removed ${chunksToRemove.length} chunks`);
  }

  /**
   * Get debug status information
   */
  public debugStatus(): {
    loadedChunks: number;
    loadingChunks: number;
    fullyLoadedChunks: number;
    playerChunk: { x: number; y: number };
    loadedKeys: string[];
    loadingKeys: string[];
  } {
    return {
      loadedChunks: this.loadedChunks.size,
      loadingChunks: this.loadingChunks.size,
      fullyLoadedChunks: this.fullyLoadedChunks.size,
      playerChunk: { x: this.lastPlayerChunkX, y: this.lastPlayerChunkY },
      loadedKeys: Array.from(this.loadedChunks.keys()),
      loadingKeys: Array.from(this.loadingChunks),
    };
  }

  /**
   * Toggle verbose logging
   */
  public setDebugVerbose(verbose: boolean): void {
    this.debugVerbose = verbose;
    console.log(`TerrainManager verbose logging ${verbose ? 'enabled' : 'disabled'}`);
  }

  public processChunkUpdate(message: { type: string; payload: any }): void {
    // Review if this network update logic is still needed or compatible
    if (message.type === 'chunkData') {
      this.loadRemoteChunk(message.payload);
    } else if (message.type === 'chunkUnload') {
      this.unloadChunk(message.payload.x, message.payload.y);
    }
  }

  /**
   * Create a visual representation of world boundaries
   */
  public showWorldBoundaries(): void {
    // Remove any existing boundary visualization
    const existingBoundaries = this.scene.meshes.filter((m) =>
      m.name.startsWith('world_boundary_')
    );
    existingBoundaries.forEach((m) => m.dispose());

    // Create visible boundary lines
    const height = 500; // High enough to be visible
    const color = new Color3(1, 0, 0); // Red

    // Convert world corners to engine coordinates
    const corners = [
      WorldManager.toEngine(new Vector3(0, 0, 0)),
      WorldManager.toEngine(new Vector3(WorldManager.WORLD_WIDTH, 0, 0)),
      WorldManager.toEngine(new Vector3(WorldManager.WORLD_WIDTH, 0, WorldManager.WORLD_HEIGHT)),
      WorldManager.toEngine(new Vector3(0, 0, WorldManager.WORLD_HEIGHT)),
    ];

    // Create vertical lines at each corner
    corners.forEach((corner, i) => {
      const line = MeshBuilder.CreateLines(
        `world_boundary_corner_${i}`,
        {
          points: [corner.clone(), new Vector3(corner.x, height, corner.z)],
        },
        this.scene
      );
      line.color = color;
    });

    // Create boundary lines connecting corners
    for (let i = 0; i < corners.length; i++) {
      const start = corners[i];
      const end = corners[(i + 1) % corners.length];

      const line = MeshBuilder.CreateLines(
        `world_boundary_edge_${i}`,
        {
          points: [start.clone(), end.clone()],
        },
        this.scene
      );
      line.color = color;
    }

    console.log('World boundaries visualized');
  }

  /**
   * Create physical collision barriers at world boundaries
   */
  public createWorldBoundaries(): void {
    // Remove any existing barriers
    const existingBarriers = this.scene.meshes.filter((m) =>
      m.name.startsWith('world_boundary_barrier_')
    );
    existingBarriers.forEach((m) => m.dispose());

    // Create invisible barriers at world edges (solid collision meshes)
    const wallHeight = 100;
    const wallThickness = 10;

    // Convert world boundaries to engine space
    const southWest = WorldManager.toEngine(new Vector3(0, 0, 0));
    const northEast = WorldManager.toEngine(
      new Vector3(WorldManager.WORLD_WIDTH, 0, WorldManager.WORLD_HEIGHT)
    );

    // Create south wall (min Z)
    const southWall = MeshBuilder.CreateBox(
      'world_boundary_barrier_south',
      { width: northEast.x - southWest.x + 200, height: wallHeight, depth: wallThickness },
      this.scene
    );
    southWall.position = new Vector3(
      (southWest.x + northEast.x) / 2,
      wallHeight / 2,
      southWest.z - wallThickness / 2
    );
    southWall.isVisible = false;
    southWall.checkCollisions = true;

    // Create north wall (max Z)
    const northWall = MeshBuilder.CreateBox(
      'world_boundary_barrier_north',
      { width: northEast.x - southWest.x + 200, height: wallHeight, depth: wallThickness },
      this.scene
    );
    northWall.position = new Vector3(
      (southWest.x + northEast.x) / 2,
      wallHeight / 2,
      northEast.z + wallThickness / 2
    );
    northWall.isVisible = false;
    northWall.checkCollisions = true;

    // Create west wall (min X)
    const westWall = MeshBuilder.CreateBox(
      'world_boundary_barrier_west',
      { width: wallThickness, height: wallHeight, depth: northEast.z - southWest.z + 200 },
      this.scene
    );
    westWall.position = new Vector3(
      southWest.x - wallThickness / 2,
      wallHeight / 2,
      (southWest.z + northEast.z) / 2
    );
    westWall.isVisible = false;
    westWall.checkCollisions = true;

    // Create east wall (max X)
    const eastWall = MeshBuilder.CreateBox(
      'world_boundary_barrier_east',
      { width: wallThickness, height: wallHeight, depth: northEast.z - southWest.z + 200 },
      this.scene
    );
    eastWall.position = new Vector3(
      northEast.x + wallThickness / 2,
      wallHeight / 2,
      (southWest.z + northEast.z) / 2
    );
    eastWall.isVisible = false;
    eastWall.checkCollisions = true;

    console.log('World boundary barriers created');
  }

  /**
   * Stitches shared border and corner vertices between a newly loaded chunk and any
   * already-loaded neighbor chunks so non-overlapping remote heightmap tiles meet
   * with zero gaps or corner pinholes.
   */
  private stitchChunkSeams(chunk: TerrainChunk, x: number, y: number): void {
    const res = chunk.getResolution();
    const basePositions = chunk.getMutablePositions();
    if (!basePositions) return;

    const positionCache = new Map<TerrainChunk, Float32Array>();
    const dirtyChunks = new Set<TerrainChunk>();
    positionCache.set(chunk, basePositions);

    const getChunkPositions = (
      cx: number,
      cy: number
    ): { target: TerrainChunk; pos: Float32Array } | null => {
      const target = this.loadedChunks.get(this.getChunkKey(cx, cy));
      if (!target || target.getResolution() !== res) return null;
      let pos = positionCache.get(target);
      if (!pos) {
        const fetched = target.getMutablePositions();
        if (!fetched) return null;
        pos = fetched;
        positionCache.set(target, pos);
      }
      return { target, pos };
    };

    const EPSILON = 1e-4;

    const stitchEdge = (
      neighborX: number,
      neighborY: number,
      getBaseIndex: (i: number) => number,
      getNeighborIndex: (i: number) => number
    ) => {
      const neighbor = getChunkPositions(neighborX, neighborY);
      if (!neighbor) return;

      let changed = false;
      for (let i = 0; i < res; i++) {
        const bYIdx = getBaseIndex(i) * 3 + 1;
        const nYIdx = getNeighborIndex(i) * 3 + 1;
        const hA = basePositions[bYIdx];
        const hB = neighbor.pos[nYIdx];
        if (Math.abs(hA - hB) > EPSILON) {
          const avg = (hA + hB) * 0.5;
          basePositions[bYIdx] = avg;
          neighbor.pos[nYIdx] = avg;
          changed = true;
        }
      }

      if (changed) {
        dirtyChunks.add(chunk);
        dirtyChunks.add(neighbor.target);
      }
    };

    // Stitch the 4 cardinal shared borders
    stitchEdge(
      x - 1,
      y,
      (z) => z * res,
      (z) => z * res + (res - 1)
    );
    stitchEdge(
      x + 1,
      y,
      (z) => z * res + (res - 1),
      (z) => z * res
    );
    stitchEdge(
      x,
      y - 1,
      (ix) => ix,
      (ix) => (res - 1) * res + ix
    );
    stitchEdge(
      x,
      y + 1,
      (ix) => (res - 1) * res + ix,
      (ix) => ix
    );

    // Sync the 4 corners across all loaded chunks sharing each corner (up to 4 chunks per corner)
    const corners: Array<Array<{ dx: number; dy: number; vx: number; vz: number }>> = [
      // SW corner of (x, y)
      [
        { dx: 0, dy: 0, vx: 0, vz: 0 },
        { dx: -1, dy: 0, vx: res - 1, vz: 0 },
        { dx: 0, dy: -1, vx: 0, vz: res - 1 },
        { dx: -1, dy: -1, vx: res - 1, vz: res - 1 },
      ],
      // SE corner of (x, y)
      [
        { dx: 0, dy: 0, vx: res - 1, vz: 0 },
        { dx: 1, dy: 0, vx: 0, vz: 0 },
        { dx: 0, dy: -1, vx: res - 1, vz: res - 1 },
        { dx: 1, dy: -1, vx: 0, vz: res - 1 },
      ],
      // NW corner of (x, y)
      [
        { dx: 0, dy: 0, vx: 0, vz: res - 1 },
        { dx: -1, dy: 0, vx: res - 1, vz: res - 1 },
        { dx: 0, dy: 1, vx: 0, vz: 0 },
        { dx: -1, dy: 1, vx: res - 1, vz: 0 },
      ],
      // NE corner of (x, y)
      [
        { dx: 0, dy: 0, vx: res - 1, vz: res - 1 },
        { dx: 1, dy: 0, vx: 0, vz: res - 1 },
        { dx: 0, dy: 1, vx: res - 1, vz: 0 },
        { dx: 1, dy: 1, vx: 0, vz: 0 },
      ],
    ];

    for (const cornerGroup of corners) {
      const participants: Array<{ target: TerrainChunk; pos: Float32Array; yIdx: number }> = [];
      let sum = 0;

      for (const entry of cornerGroup) {
        const fetched =
          entry.dx === 0 && entry.dy === 0
            ? { target: chunk, pos: basePositions }
            : getChunkPositions(x + entry.dx, y + entry.dy);
        if (!fetched) continue;
        const yIdx = (entry.vz * res + entry.vx) * 3 + 1;
        sum += fetched.pos[yIdx];
        participants.push({ target: fetched.target, pos: fetched.pos, yIdx });
      }

      if (participants.length <= 1) continue;

      const avg = sum / participants.length;
      for (const p of participants) {
        if (Math.abs(p.pos[p.yIdx] - avg) > EPSILON) {
          p.pos[p.yIdx] = avg;
          dirtyChunks.add(p.target);
        }
      }
    }

    for (const dirty of dirtyChunks) {
      const updatedPositions = positionCache.get(dirty);
      if (updatedPositions) {
        dirty.commitStitchedPositions(updatedPositions, true);
      }
    }
    this.syncChunkNormals(new Set([chunk, ...dirtyChunks]));
  }

  /** Blend only loaded shared borders, using independent surface normals to avoid reload drift. */
  public syncChunkNormals(chunks: Iterable<TerrainChunk>): void {
    type Patch = TerrainNormalPatch & { mesh: Mesh };
    const primary = [...chunks];
    const patches = new Map<string, Patch>();
    for (const chunk of primary) {
      const [cx, cz] = chunk.key.split('_').map(Number);
      for (let dz = -1; dz <= 1; dz++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = cx + dx,
            z = cz + dz;
          const key = this.getChunkKey(x, z);
          if (patches.has(key)) continue;
          const target = this.loadedChunks.get(key);
          const sourceEdges = target?.getSurfaceEdgeNormals();
          const mesh = target?.getMesh();
          const raw = mesh?.getVerticesData(VertexBuffer.NormalKind);
          if (!target || !sourceEdges || !mesh || !raw) continue;
          patches.set(key, {
            chunkX: x,
            chunkZ: z,
            resolution: target.getResolution(),
            sourceEdges,
            normals: raw instanceof Float32Array ? raw : new Float32Array(raw),
            mesh,
          });
        }
    }
    const changed = primary
      .map((chunk) => patches.get(chunk.key))
      .filter((patch): patch is Patch => !!patch);
    for (const patch of stitchTerrainNormalEdges(patches, changed)) {
      patch.mesh.updateVerticesData(VertexBuffer.NormalKind, patch.normals, false, false);
      patch.mesh.metadata = {
        ...patch.mesh.metadata,
        terrainNormalRevision: (patch.mesh.metadata?.terrainNormalRevision ?? 0) + 1,
      };
    }
  }

  public getChunkKey(x: number, y: number): string {
    return `${x}_${y}`;
  }

  // Mark chunk as fully loaded and ready for interaction
  private markChunkLoaded(x: number, y: number): void {
    const key = this.getChunkKey(x, y);
    this.fullyLoadedChunks.add(key);
    if (this.debugVerbose) console.log(`Marked chunk ${key} as fully loaded.`);

    // Check if all target chunks are loaded (relevant during initial load)
    if (this.targetChunksToLoad.size > 0) {
      const allTargetChunksLoaded = Array.from(this.targetChunksToLoad).every((targetKey) =>
        this.fullyLoadedChunks.has(targetKey)
      );
      if (allTargetChunksLoaded) {
        console.log('All target chunks initially requested are now fully loaded.');
        // Potentially set this.initialized = true here if initial load completion is defined this way
        // this.hasInitialized = true; // Be careful with multiple initialization flags
        this.targetChunksToLoad.clear(); // Clear targets once met
      }
    }
  }
}
