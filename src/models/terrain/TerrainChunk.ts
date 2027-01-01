import { type RoomOwner } from '@/services/shared/SharedActions';
import WorldManager from './WorldManager';
import { unprojectTerrain, projectTerrain, type TerrainChart } from './PlanetTopology';
import { loadPolarHeightRaster, samplePolarHeight } from './PolarHeightSampler';
import type { VolumeBrush } from './VolumeTypes';
import {
  applyTerrainHeights,
  validTerrainBase,
  terrainBase,
  TERRAIN_HEIGHT_SCALE,
  TERRAIN_RESOLUTION,
} from './TerrainSource';
import {
  Mesh,
  Vector3,
  VertexBuffer,
  Scene as BabylonScene,
  StandardMaterial,
  Color3,
  MeshBuilder,
  RawTexture,
} from '@babylonjs/core';
import {
  createScree,
  screeTransforms,
  outcropTransforms,
  OutcropField,
  roadExclusions,
  type RockClearance,
} from './Scree';
import { bakeCavity, bakeAprons } from './Regolith';
type Pad = RockClearance & { bay?: number };
import TerrainMaterial, { type TerrainBiomePlugin } from './TerrainMaterial';
import {
  computeTerrainSurfaceNormals,
  captureTerrainEdgeNormals,
  updateStitchedNormals,
} from './TerrainNormals';
import { TerrainChunkDTO } from './TerrainManager';
import { watch, toRaw, type WatchStopHandle } from 'vue';
import { useInventoryStore } from '@/stores/inventoryStore';
import { buildPolarMask, normalizePolarPoint, POLAR_CELL_SIZE } from './PolarBiome';
import { useTerrainStore, SplatOverride } from '@/stores/terrainStore';
import {
  buildTerrainMeshBuffers,
  syncSkirtVertexHeights,
  DEFAULT_TERRAIN_SKIRT_DEPTH,
} from './HeightmapParser';

export default class TerrainChunk {
  private readonly chart: TerrainChart;
  private readonly staged: boolean;
  private mesh: Mesh | null = null;
  private scree: Mesh | null = null;
  private screeDirty = true;
  private gravelEnabled = false;
  private chipsEnabled = false;
  private outcrops: OutcropField | null = null;
  private rockExclusions?: readonly Pad[];
  private roads?: readonly RockClearance[];
  private screeCuts?: readonly VolumeBrush[];
  private openings?: readonly RockClearance[];
  private resourceCount = -1;
  private surfaceEdgeNormals: Float32Array | null = null;
  private splatMap: RawTexture | null = null;
  private polarMap: RawTexture | null = null;
  private stopPolarWatch: WatchStopHandle | null = null;
  private splatBuffer: Uint8Array | null = null;
  private splatResolution = 64;
  private biome?: TerrainBiomePlugin;
  private roomPaint = new WeakMap<
    RoomOwner,
    { buffer: Uint8Array; changes: Map<number, SplatOverride> }
  >();
  private pendingSplatOverrides: Map<number, SplatOverride> = new Map();
  private splatSaveTimer: ReturnType<typeof setTimeout> | null = null;
  private x: number;
  private y: number;
  private size: number;
  private scene: BabylonScene;
  private resolution = TERRAIN_RESOLUTION;

  // Keep the immutable source separately from the sculpted mesh. A save
  // may outlive the network cache or have been started offline.
  private baseGrid?: Float32Array;
  getBaseGrid() {
    return this.baseGrid;
  }

  private heightScale = TERRAIN_HEIGHT_SCALE;
  private terrainStore = useTerrainStore();

  constructor(
    x: number,
    y: number,
    size: number,
    scene: BabylonScene,
    options: { chart?: TerrainChart; staged?: boolean } = {}
  ) {
    this.x = x;
    this.y = y;
    this.size = size;
    this.scene = scene;
    this.chart = options.chart ?? WorldManager.terrainChart;
    this.staged = options.staged ?? false;
  }

  public getResolution(): number {
    return this.resolution;
  }

  public get key(): string {
    return `${this.x}_${this.y}`;
  }

  public getMesh(): Mesh | null {
    return this.mesh;
  }

  public async generate(): Promise<void> {
    // Create a new mesh for this chunk
    this.mesh = new Mesh(this.meshName, this.scene);
    if (this.staged) this.mesh.setEnabled(false);
    // *** HIDE MESH INITIALLY ***
    this.mesh.isVisible = false;
    // Initially disable collisions/picking
    this.mesh.checkCollisions = false;
    this.mesh.isPickable = false;

    try {
      const saved = (await this.terrainStore.loadPersistedChunk(this.getPersistenceKey()))
        ?.baseGrid;
      const heightmapData = validTerrainBase(saved) ? saved : await this.fetchHeightmapData();
      this.baseGrid = heightmapData;
      // createMeshFromHeightmap now applies vertex data and sets basic mesh properties
      await this.createMeshFromHeightmap(heightmapData);

      // Apply material and compile without polling
      await this.applyTerrainMaterial();

      if (this.mesh && this.mesh.material) {
        this.mesh.checkCollisions = true;
        this.mesh.isPickable = true;
        if (this.mesh.metadata) {
          this.mesh.metadata.isInteractable = true;
        }
      } else {
        throw new Error(`Mesh or material missing for chunk ${this.key}`);
      }
    } catch (error) {
      console.error(`Failed to generate chunk ${this.x}_${this.y}:`, error);
      // Dispose potentially partially created mesh on error
      this.dispose();
      throw error; // Re-throw error so caller knows generation failed
    }

    // Validate the mesh was created successfully and is ready
    if (this.mesh && this.isFullyReady()) {
      // *** DO NOT SET VISIBLE HERE ***
      // this.mesh.isVisible = true; // Visibility is handled by setPosition
      this.mesh.visibility = 1.0; // Keep visibility property at 1
      this.mesh.computeWorldMatrix(true); // Ensure matrix is up-to-date
    } else {
      console.error(
        `Failed to create or finalize mesh for chunk ${this.x},${this.y}. Mesh state:`,
        this.mesh
      );
      // Dispose if something went wrong after readiness checks
      this.dispose();
      throw new Error(`Mesh finalization failed for chunk ${this.key}`);
    }
  }

  public getPersistenceKey(): string {
    return this.chart === 'raster'
      ? `${((this.x % 144) + 144) % 144}_${this.y}`
      : `cap-aeqd-v1:${this.chart}:${this.key}`;
  }

  private get meshName(): string {
    return `${this.staged ? 'flight_staged' : 'terrain_chunk'}_${this.x}_${this.y}`;
  }

  private geographicAt = (point: { x: number; z: number }) => unprojectTerrain(point, this.chart);
  private async fetchHeightmapData(): Promise<Float32Array> {
    if (this.chart !== 'raster') {
      const raster = await loadPolarHeightRaster();
      const data = new Float32Array(this.resolution ** 2);
      for (let z = 0; z < this.resolution; z++)
        for (let x = 0; x < this.resolution; x++) {
          const px =
            x === this.resolution - 1
              ? (this.x + 1) * this.size
              : this.x * this.size + (x * this.size) / (this.resolution - 1);
          const pz =
            z === this.resolution - 1
              ? (this.y + 1) * this.size
              : this.y * this.size + (z * this.size) / (this.resolution - 1);
          data[(this.resolution - 1 - z) * this.resolution + x] = samplePolarHeight(
            this.geographicAt({ x: px, z: pz }),
            raster
          );
        }
      return data;
    }

    return terrainBase(((this.x % 144) + 144) % 144, this.y, this.size);
  }

  private async createMeshFromHeightmap(heightmapData: Float32Array): Promise<void> {
    if (!this.mesh) {
      console.error(`Missing mesh for chunk ${this.x},${this.y}`);
      return;
    }

    try {
      const { positions, indices, uvs } = buildTerrainMeshBuffers({
        heightmapData,
        chunkX: this.x,
        chunkY: this.y,
        chunkSize: this.size,
        resolution: this.resolution,
        heightScale: this.heightScale,
        skirtDepth: DEFAULT_TERRAIN_SKIRT_DEPTH,
      });

      // Apply any persisted height overrides from IndexedDB before syncing skirts & normals
      const persisted = await this.terrainStore.loadPersistedChunk(this.getPersistenceKey());
      if (
        persisted?.vertexData?.length &&
        applyTerrainHeights(positions, persisted.vertexData, 3)
      ) {
        syncSkirtVertexHeights(positions, this.resolution, DEFAULT_TERRAIN_SKIRT_DEPTH);
      }

      // Compute normals using only main terrain triangles so vertical skirt faces
      // do not bend edge vertex normals outward and create a lighting seam.
      const normals = computeTerrainSurfaceNormals(positions, indices, this.resolution);
      this.surfaceEdgeNormals = captureTerrainEdgeNormals(normals, this.resolution);

      // Mark positions and normals updatable for real-time terrain sculpting
      this.mesh.setVerticesData(VertexBuffer.PositionKind, positions, true);
      this.mesh.setVerticesData(VertexBuffer.NormalKind, normals, true);
      this.mesh.setVerticesData(VertexBuffer.UVKind, uvs, false);
      this.mesh.setIndices(indices);

      // Set basic mesh properties (interaction disabled initially)
      this.mesh.checkCollisions = false; // Disabled until fully ready in generate()
      this.mesh.isPickable = false; // Disabled until fully ready in generate()
      this.mesh.isVisible = false; // Ensure it starts hidden
      this.mesh.visibility = 1;
      this.mesh.metadata = { isTerrainChunk: true, isInteractable: false, terrainChunk: this };
      this.mesh.name = this.meshName;

      this.mesh.showBoundingBox = false;
      this.mesh.enablePointerMoveEvents = true;

      this.mesh.computeWorldMatrix(true);
      this.mesh.refreshBoundingInfo();
    } catch (error) {
      console.error(`Error creating terrain chunk mesh at ${this.x},${this.y}:`, error);
      throw error;
    }
  }

  /**
   * Returns a mutable Float32Array view of this chunk's vertex positions for seam stitching.
   */
  public getMutablePositions(): Float32Array | null {
    if (!this.mesh) return null;
    const raw = this.mesh.getVerticesData(VertexBuffer.PositionKind);
    if (!raw || raw.length === 0) return null;
    return raw instanceof Float32Array ? raw : new Float32Array(raw);
  }

  /**
   * Commits stitched edge positions back to the GPU buffer, keeps downward skirt vertices
   * aligned below the stitched perimeter, and recomputes crease-free terrain normals.
   */
  public commitStitchedPositions(positions: Float32Array, edgeOnly = false): void {
    if (!this.mesh) return;
    // Excavation masks native triangles for drawing. Their vertices still
    // supply lighting to the intact top of every new cut after a seam update.
    const rawIndices = this.mesh.metadata?.volumeSourceIndices ?? this.mesh.getIndices();
    if (!rawIndices) return;

    syncSkirtVertexHeights(positions, this.resolution, DEFAULT_TERRAIN_SKIRT_DEPTH);
    this.mesh.updateVerticesData(VertexBuffer.PositionKind, positions, false, false);

    const indices = rawIndices instanceof Uint32Array ? rawIndices : new Uint32Array(rawIndices);
    const previous = edgeOnly && this.mesh.getVerticesData(VertexBuffer.NormalKind);
    const normals =
      previous instanceof Float32Array &&
      previous.length === positions.length &&
      indices.length >= (this.resolution - 1) ** 2 * 6
        ? updateStitchedNormals(positions, indices, this.resolution, previous)
        : computeTerrainSurfaceNormals(positions, indices, this.resolution);
    this.surfaceEdgeNormals = captureTerrainEdgeNormals(normals, this.resolution);

    this.mesh.updateVerticesData(VertexBuffer.NormalKind, normals, false, false);
    this.mesh.metadata = {
      ...this.mesh.metadata,
      terrainNormalRevision: (this.mesh.metadata?.terrainNormalRevision ?? 0) + 1,
    };
    if (this.splatBuffer && this.splatMap) {
      this.screeDirty = true;
      bakeCavity(this.splatBuffer, this.splatResolution, positions, this.resolution);
      this.uploadSplat();
    }
    this.mesh.refreshBoundingInfo();
  }

  /** Independent main-surface perimeter normals, retained so seam updates cannot accumulate averaging drift. */
  public getSurfaceEdgeNormals(): Float32Array | null {
    return this.surfaceEdgeNormals;
  }

  private async applyTerrainMaterial(): Promise<void> {
    if (!this.mesh) return;

    try {
      const inventory = useInventoryStore();
      const origin = { x: this.x * this.size, z: this.y * this.size };
      const { material, splatMap, splatBuffer, plugin, polarMap } = TerrainMaterial.create(
        `terrain_material_${this.x}_${this.y}`,
        this.scene,
        this.splatResolution,
        this.size,
        origin,
        inventory.polarSpent,
        this.chart === 'raster' ? undefined : this.geographicAt
      );
      this.biome = plugin;
      plugin.heightScale = this.heightScale;

      this.splatMap = splatMap;
      this.splatBuffer = splatBuffer;
      this.mesh.material = material;
      this.polarMap = polarMap;
      // A scene can shut down while the persistence read below is pending.
      // A queued Vue callback must never upload into a retired GPU texture.
      this.mesh.onDisposeObservable.addOnce(() => {
        this.stopPolarWatch?.();
        this.stopPolarWatch = null;
      });
      this.stopPolarWatch = watch(
        () => inventory.polarRevision,
        () => {
          if (
            this.scene.isDisposed ||
            !this.mesh ||
            this.mesh.isDisposed() ||
            !polarMap.getInternalTexture()
          )
            return;
          const p = inventory.lastPolarChange && normalizePolarPoint(inventory.lastPolarChange);
          if (p && this.chart === 'raster') p.x += Math.round((origin.x - p.x) / 18432) * 18432;
          const pole = p && (p.z < POLAR_CELL_SIZE || p.z > 9216 - POLAR_CELL_SIZE);
          if (
            this.chart === 'raster' &&
            p &&
            !pole &&
            (p.x < origin.x - POLAR_CELL_SIZE ||
              p.x > origin.x + this.size + POLAR_CELL_SIZE ||
              p.z < origin.z - POLAR_CELL_SIZE ||
              p.z > origin.z + this.size + POLAR_CELL_SIZE)
          )
            return;
          this.polarMap?.update(
            buildPolarMask(
              origin,
              this.size,
              inventory.polarSpent,
              this.chart === 'raster' ? undefined : this.geographicAt
            )
          );
        }
      );

      const positions = this.getMutablePositions();
      if (positions) bakeCavity(splatBuffer, this.splatResolution, positions, this.resolution);
      // Restore any persisted splat overrides (moss R / dug regolith G)
      const persisted = await this.terrainStore.loadPersistedChunk(this.getPersistenceKey());
      if (
        this.scene.isDisposed ||
        !this.mesh ||
        this.mesh.isDisposed() ||
        this.splatMap !== splatMap
      )
        return;
      if (persisted?.splatOverrides?.length && this.splatBuffer && this.splatMap) {
        const totalTexels = this.splatResolution * this.splatResolution;
        for (const override of persisted.splatOverrides) {
          if (override.idx >= 0 && override.idx < totalTexels) {
            const baseByte = override.idx * 4;
            this.splatBuffer[baseByte] = Math.max(0, Math.min(255, Math.round(override.r)));
            this.splatBuffer[baseByte + 1] = Math.max(0, Math.min(255, Math.round(override.g)));
          }
        }
      }
      splatMap.update(splatBuffer);

      // Terrain receives shadows; avoid casting terrain-on-terrain shadows for performance
      this.mesh.receiveShadows = true;

      await material.forceCompilationAsync(this.mesh);
    } catch (error) {
      if (this.scene.isDisposed || !this.mesh || this.mesh.isDisposed()) return;
      console.error(`Error applying material to chunk ${this.x},${this.y}:`, error);
      if (this.mesh) {
        const fallbackMaterial = new StandardMaterial(
          `terrain_fallback_${this.x}_${this.y}`,
          this.scene
        );
        fallbackMaterial.diffuseColor = new Color3(0.8, 0.6, 0.4);
        fallbackMaterial.specularColor = new Color3(0.2, 0.1, 0.05);
        this.mesh.material = fallbackMaterial;
      }
      throw error;
    }
  }

  /**
   * Paint dynamic terrain layers onto this chunk's splat map in local chunk coordinates.
   * channel: 'moss' (R channel = terraformed moss) | 'dug' (G channel = exposed regolith).
   */
  public paintSplatAtLocal(
    localX: number,
    localZ: number,
    radius: number,
    channel: 'moss' | 'dug',
    strengthDelta: number,
    mode: 'add' | 'minimum' = 'add',
    room?: RoomOwner
  ): void {
    if (!this.splatMap || !this.splatBuffer) return;

    // Keep all paints from a synchronous brush pass in one private batch.
    // The shared view uploads the accepted splats with the accepted mesh.
    let draft = room && this.roomPaint.get(room);
    if (room && !draft) {
      const changes = new Map<number, SplatOverride>();
      draft = { buffer: this.splatBuffer.slice(), changes };
      this.roomPaint.set(room, draft);
      const key = this.getPersistenceKey();
      void room
        .run(async () => {
          this.roomPaint.delete(room);
          if (changes.size)
            await this.terrainStore.updateSplatBatch(key, [...changes.values()], room);
        })
        .catch((error) => console.error('Could not save shared splats', error));
    }
    const buffer = draft?.buffer ?? this.splatBuffer;
    const overrides = draft?.changes ?? this.pendingSplatOverrides;
    const channelOffset = channel === 'moss' ? 0 : 1;
    const res = this.splatResolution;
    // Clamp addressing shares the last dug texel with the adjacent first
    // texel. A 128 m hit must therefore land on texel 63, not 64.
    const texel = (v: number) =>
      channel === 'dug'
        ? Math.round((v / this.size) * (res - 1))
        : Math.floor((v / this.size) * res);
    const centerU = texel(localX);
    const centerV = texel(localZ);
    const radiusPx = Math.max(1, Math.ceil((radius / this.size) * res));

    const minX = Math.max(0, centerU - radiusPx);
    const maxX = Math.min(res - 1, centerU + radiusPx);
    const minY = Math.max(0, centerV - radiusPx);
    const maxY = Math.min(res - 1, centerV + radiusPx);

    let modified = false;
    for (let py = minY; py <= maxY; py++) {
      for (let px = minX; px <= maxX; px++) {
        const dist = Math.hypot(px - centerU, py - centerV);
        if (dist > radiusPx) continue;
        const falloff = Math.pow(1 - dist / radiusPx, 1.5);
        const texelIdx = py * res + px;
        const idx = texelIdx * 4 + channelOffset;
        const paint = Math.round(strengthDelta * 255 * falloff);
        const nextVal =
          mode === 'minimum'
            ? Math.max(buffer[idx], paint)
            : Math.max(0, Math.min(255, buffer[idx] + paint));
        if (nextVal !== buffer[idx]) {
          buffer[idx] = nextVal;
          const baseByte = texelIdx * 4;
          overrides.set(texelIdx, {
            idx: texelIdx,
            r: buffer[baseByte],
            g: buffer[baseByte + 1],
          });
          modified = true;
        }
      }
    }

    if (modified && !room) {
      if (channel === 'dug') this.screeDirty = true;
      this.uploadSplat();
      this.scheduleSplatPersist();
    }
  }

  // The base splat belongs to irrigation and digging. Never put derived
  // forest pixels into the durable override queue, even when a player digs
  // through them. One texture upload covers the entire streamed chunk.
  private forestCover?: Uint8Array;
  public setForestCover(standGrid: Uint8Array) {
    const res = this.splatResolution,
      n = Math.sqrt(standGrid.length);
    const pixels = new Uint8Array(res * res);
    for (let z = 0; z < res; z++)
      for (let x = 0; x < res; x++) {
        const u = 0.5 + (x * (n - 2)) / (res - 1),
          v = 0.5 + (z * (n - 2)) / (res - 1);
        const du = u - Math.floor(u),
          dv = v - Math.floor(v);
        const i = Math.floor(v) * n + Math.floor(u);
        const top = standGrid[i] * (1 - du) + standGrid[i + 1] * du;
        const bottom = standGrid[i + n] * (1 - du) + standGrid[i + n + 1] * du;
        pixels[z * res + x] = Math.round(top * (1 - dv) + bottom * dv);
      }
    this.forestCover = pixels.some(Boolean) ? pixels : undefined;
    this.uploadSplat();
  }
  private uploadSplat() {
    if (!this.splatBuffer || !this.splatMap) return;
    if (!this.forestCover) {
      this.splatMap.update(this.splatBuffer);
      return;
    }
    const composite = this.splatBuffer.slice();
    for (let i = 0; i < this.forestCover.length; i++)
      composite[4 * i] = Math.max(composite[4 * i], this.forestCover[i]);
    this.splatMap.update(composite);
  }

  private scheduleSplatPersist(): void {
    if (this.splatSaveTimer !== null) {
      clearTimeout(this.splatSaveTimer);
    }
    this.splatSaveTimer = setTimeout(() => {
      this.splatSaveTimer = null;
      this.flushPendingSplatOverrides();
    }, 150);
  }

  public flushPendingSplatOverrides(room?: RoomOwner): void {
    if (this.pendingSplatOverrides.size === 0) return;
    const overrides = Array.from(this.pendingSplatOverrides.values());
    this.pendingSplatOverrides.clear();
    void this.terrainStore
      .updateSplatBatch(this.getPersistenceKey(), overrides, room)
      .catch((error) => {
        console.error(`Failed to persist splat overrides for chunk ${this.key}:`, error);
      });
  }

  /**
   * Paint terraformed moss intensity onto this chunk's splat map in local chunk coordinates.
   */
  public paintMossAtLocal(
    localX: number,
    localZ: number,
    radius: number,
    strengthDelta: number
  ): void {
    this.paintSplatAtLocal(localX, localZ, radius, 'moss', strengthDelta);
  }

  public applyNetworkData(data: TerrainChunkDTO): void {
    // Convert ArrayBuffer to Float32Array
    const heightmapData = new Float32Array(data.heightmap);

    // Create mesh using the received data
    // Note: This assumes applyNetworkData is called *instead* of generate.
    // If it needs to integrate with the new generate flow, this needs adjustment.
    // For now, keep it simple, but it won't have the readiness checks of generate().
    this.createMeshFromHeightmap(heightmapData);
    // Potentially apply a default/network material here too.
  }

  /** Rebuild just this loaded surface from its canonical base and shared overrides. */
  public refreshSharedTerrain(data?: import('@/stores/terrainStore').TerrainChunkData): void {
    if (!this.mesh || !this.baseGrid) return;
    const { positions } = buildTerrainMeshBuffers({
      heightmapData: data?.baseGrid ?? this.baseGrid,
      chunkX: this.x,
      chunkY: this.y,
      chunkSize: this.size,
      resolution: this.resolution,
      heightScale: this.heightScale,
      skirtDepth: DEFAULT_TERRAIN_SKIRT_DEPTH,
    });
    if (data?.vertexData?.length) applyTerrainHeights(positions, data.vertexData, 3);
    this.commitStitchedPositions(positions);
    this.screeDirty = true;
    if (this.splatBuffer) {
      // Remove locally predicted paint before replaying the accepted overrides.
      for (let index = 0; index < this.splatBuffer.length; index += 4) {
        this.splatBuffer[index] = 0;
        this.splatBuffer[index + 1] = 0;
      }
      for (const texel of data?.splatOverrides ?? []) {
        const index = texel.idx * 4;
        if (index < 0 || index + 1 >= this.splatBuffer.length) continue;
        this.splatBuffer[index] = texel.r;
        this.splatBuffer[index + 1] = texel.g;
      }
      this.uploadSplat();
    }
  }

  /**
   * Set position of the terrain chunk AND make it visible
   */
  public setPosition(position: Vector3): void {
    if (this.mesh) {
      // Check if we already have this position (to avoid redundant updates)
      if (this.mesh.position && this.mesh.position.equalsWithEpsilon(position, 0.001)) {
        // If already at position, ensure it's visible (in case it was hidden before)
        if (!this.mesh.isVisible) {
          this.mesh.isVisible = true;
          console.log(`Chunk ${this.key} was already at position, made visible.`);
        }
        return;
      }

      this.mesh.position = position.clone();

      // Ensure bounding info is updated after position change
      this.mesh.computeWorldMatrix(true);
      this.mesh.refreshBoundingInfo();

      // *** SHOW MESH AFTER POSITIONING ***
      this.mesh.isVisible = true;
      console.log(`Chunk ${this.key} positioned and made visible.`);
    }
  }

  /** Called on the existing 4 Hz streaming tick, including quality changes. */
  public updateScree(player: Vector3, range: number, sites: readonly Pad[]): void {
    if (!this.mesh || !this.splatBuffer) return;
    const half = this.size * 0.5;
    const origin = this.mesh.position;
    const dx = Math.max(0, Math.abs(player.x - origin.x - half) - half);
    const dz = Math.max(0, Math.abs(player.z - origin.z - half) - half);
    // Low disables only cosmetic gravel. The solid geology remains navigable.
    const reach = Math.max(28, range);
    if (dx * dx + dz * dz > reach * reach) {
      if (this.scree?.isEnabled()) this.scree.setEnabled(false);
      this.outcrops?.update(null);
      return;
    }
    const resources = this.terrainStore.chunks[this.key]?.resourceNodes;
    const count = resources?.length ?? 0;
    const instanced = !!this.scene.getEngine().getCaps().instancedArrays;
    const gravel = range > 0 && instanced;
    const chips = gravel && range > 32;
    const roads = roadExclusions.get(toRaw(this.scene));
    const cuts: readonly VolumeBrush[] | undefined = toRaw(this.mesh.metadata?.screeCuts);
    const openings: readonly RockClearance[] | undefined = toRaw(
      this.mesh.metadata?.excavationOpenings
    );
    if (
      gravel !== this.gravelEnabled ||
      chips !== this.chipsEnabled ||
      this.screeDirty ||
      this.rockExclusions !== sites ||
      toRaw(this.roads) !== roads ||
      toRaw(this.screeCuts) !== cuts ||
      toRaw(this.openings) !== openings ||
      this.resourceCount !== count
    ) {
      const positions = this.getMutablePositions();
      if (!positions) return;
      this.gravelEnabled = gravel;
      this.chipsEnabled = chips;
      const padsChanged = this.rockExclusions !== sites;
      this.rockExclusions = sites;
      this.resourceCount = count;
      const clearances: RockClearance[] = [];
      for (const site of sites) {
        const x = site.x - origin.x,
          z = site.z - origin.z;
        if (
          Math.abs(x - half) <= half + site.radius + 4 &&
          Math.abs(z - half) <= half + site.radius + 4
        )
          clearances.push({ x, z, radius: site.radius, apron: true, bay: site.bay });
      }
      if (padsChanged && this.splatMap) {
        this.biome?.updateTracks(sites, origin);
        bakeAprons(this.splatBuffer, this.splatResolution, this.size, clearances);
        this.uploadSplat();
      }
      // Only remove obstructing gravel and basalt. Roads must not repaint
      // the biome or create the vehicle tracks used for factory entrances.
      this.openings = openings;
      if (openings) clearances.push(...openings);
      this.roads = roads;
      for (const site of roads ?? []) {
        const x = site.x - origin.x,
          z = site.z - origin.z;
        if (
          Math.abs(x - half) <= half + site.radius + 4 &&
          Math.abs(z - half) <= half + site.radius + 4
        )
          clearances.push({
            x,
            z,
            radius: site.radius,
            bottom: site.bottom === undefined ? undefined : site.bottom - origin.y,
          });
      }
      this.screeCuts = cuts;
      for (const cut of cuts ?? []) {
        const { x, z } = cut.center;
        // Cheap conservative horizontal bounds reject distant rocks before
        // testing the actual axis and elevation of the cut.
        const radius = cut.radius + (cut.axis ? Math.hypot(cut.axis.x, cut.axis.z) : 0);
        clearances.push({ x, z, radius, cut });
      }
      // Resource coordinates are chunk-local. Keep the approaches clear even
      // after mining, so rocks never pop up on a just-depleted deposit.
      for (const node of resources ?? [])
        clearances.push({ x: node.x, z: node.y, radius: node.loose ? 1.25 : 2.75 });
      const colors: number[] = [];
      const matrices =
        gravel &&
        screeTransforms(
          this.key,
          positions,
          this.resolution,
          this.splatBuffer,
          this.splatResolution,
          clearances,
          colors,
          chips
        );
      if (matrices && matrices.length) {
        this.scree ??= createScree(this.mesh, this.key);
        this.scree.thinInstanceSetBuffer('matrix', matrices, 16, true);
        this.scree.thinInstanceSetBuffer('color', new Float32Array(colors), 4, true);
      } else {
        this.scree?.dispose();
        this.scree = null;
      }
      const rocks = outcropTransforms(
        this.key,
        positions,
        this.resolution,
        this.splatBuffer,
        this.splatResolution,
        clearances
      );
      if (this.outcrops) this.outcrops.replace(rocks);
      else if (rocks.length)
        this.outcrops = new OutcropField(this.mesh, this.key, rocks, instanced);
      this.screeDirty = false;
    }
    if (this.scree && !this.scree.isEnabled()) this.scree.setEnabled(true);
    this.outcrops?.update(player);
  }

  public dispose(): void {
    this.outcrops?.dispose();
    this.outcrops = null;
    this.scree?.dispose();
    this.scree = null;
    this.stopPolarWatch?.();
    this.stopPolarWatch = null;
    this.polarMap?.dispose();
    this.polarMap = null;
    if (this.splatSaveTimer !== null) {
      clearTimeout(this.splatSaveTimer);
      this.splatSaveTimer = null;
    }
    this.flushPendingSplatOverrides();

    if (this.splatMap) {
      this.splatMap.dispose();
      this.splatMap = null;
      this.splatBuffer = null;
      this.forestCover = undefined;
    }

    if (this.mesh) {
      if (this.mesh.material) {
        this.mesh.material.dispose(true, false);
      }
      this.mesh.dispose();
      this.mesh = null;
      this.surfaceEdgeNormals = null;
    }
  }

  // Simplified synchronous check
  public isFullyReady(): boolean {
    return !!(
      this.mesh &&
      this.mesh.getTotalVertices() > 0 &&
      this.mesh.material &&
      this.mesh.checkCollisions === true &&
      this.mesh.isPickable === true
    );
  }

  private setupMeshProperties(mesh: Mesh): void {
    // This method seems redundant now as properties are set in createMeshFromHeightmap and generate
    if (!mesh) return;
    // Initial setup is handled elsewhere
  }

  public visualizeChunkBoundaries(): void {
    if (!this.mesh) return;

    // Create lines to show chunk boundaries for debugging
    const size = this.size;
    const linePoints = [
      new Vector3(0, 10, 0),
      new Vector3(size, 10, 0),
      new Vector3(size, 10, size),
      new Vector3(0, 10, size),
      new Vector3(0, 10, 0),
    ];

    // Check if boundary lines already exist
    const existingLines = this.scene.getMeshByName(`chunk_boundary_${this.x}_${this.y}`);
    if (existingLines) {
      existingLines.dispose();
    }

    const lines = MeshBuilder.CreateLines(
      `chunk_boundary_${this.x}_${this.y}`,
      { points: linePoints },
      this.scene
    );

    // Make lines bright and visible
    lines.color = new Color3(1, 0.4, 0.4);

    // Parent to mesh so it moves with the chunk
    lines.parent = this.mesh;
  }

  public useSimpleMaterial(): void {
    if (!this.mesh) return;

    // Create a simple material for testing
    const material = new StandardMaterial(`simple_${this.x}_${this.y}`, this.scene);
    material.diffuseColor = new Color3(0.8, 0.6, 0.4); // Mars-like color
    material.wireframe = false;

    // Replace shader material temporarily
    const oldMaterial = this.mesh.material;
    this.mesh.material = material;

    // Dispose old material to prevent memory leaks
    if (oldMaterial && oldMaterial !== material) {
      oldMaterial.dispose();
    }
  }
}
