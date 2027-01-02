import type { GradeLevel } from '@/models/building/BuildHeight';
import { afterCommit, withSharedMutation, type RoomOwner } from '@/services/shared/SharedActions';
import WorldManager from '@/models/terrain/WorldManager';
// src/stores/terrainStore.ts
import { toRaw } from 'vue';
import { defineStore } from 'pinia';
import type { SaveTransaction } from '@/services/saves';
import { gameSaves, terrainSchema, type RecordTerrainChange } from '@/services/GameSaves';
import { surfaceResourceNodes } from '@/models/terrain/SurfaceResources';
import alea from 'alea';
import { VertexData } from '@babylonjs/core';
import { validTerrainBase } from '@/models/terrain/TerrainSource';

// Database configuration
const STORE_NAME = 'terrain-chunks';

// Resource node structure
export interface ResourceNode {
  nodeId: string;
  type: string;
  quantity: number;
  x: number;
  y: number;
  z: number;
  mined: boolean;
  loose: boolean; // If true, the player can pick up directly without mining
}

// Per-vertex soil properties
export interface VertexProperties {
  nitrates: number;
  nutrients: number;
  moisture: number;
  phosphates: number;
  perchlorates: number;
  fungusGrowth: number;
  fertilizationStatus: number;
  height: number; // Can be positive or negative to represent terrain height modifications
}

// Compact splat map override for a single texel (R = moss, G = dug regolith)
export interface SplatOverride {
  idx: number;
  r: number;
  g: number;
}

// Chunk data structure
export interface TerrainChunkData {
  chunkId: string; // Format: "x_y"
  width: number;
  height: number;
  // Persist only with earthworks or an outpost, never for every streamed chunk.
  baseGrid?: Float32Array;
  // A remote outpost can retain native ground before the scene has spawned its resources.
  resourcesPending?: boolean;
  // In-memory revision. Two edits can share the same millisecond timestamp.
  heightRevision?: number;
  defaultVertexData: VertexProperties;
  vertexData: Array<Partial<VertexProperties> & { x: number; y: number }>; // Override data for specific vertices
  resourceNodes: ResourceNode[];
  /** Appended surface aluminium without regenerating older resources or earthworks. */
  aluminiumVersion?: 1;
  splatOverrides?: SplatOverride[];
  gradingLevels?: GradeLevel[];
  updatedAt: string;
}

// State interface for terrain store
interface TerrainState {
  chunks: Record<string, TerrainChunkData>;
  lastUpdated: string;
}

function getTerrainDB(room?: RoomOwner) {
  return gameSaves().database(terrainSchema, room);
}

export interface TerrainEdits {
  chunkId: string;
  grade?: GradeLevel;
  updates: Array<{
    x: number;
    y: number;
    properties: Partial<VertexProperties>;
    expectedHeight?: number;
  }>;
  baseGrid?: Float32Array;
}

function snapshot(chunkData: TerrainChunkData) {
  const chunk = toRaw(chunkData);
  const result = {
    ...chunk,
    defaultVertexData: { ...chunk.defaultVertexData },
    resourceNodes: toRaw(chunk.resourceNodes).map((node) => ({ ...toRaw(node) })),
    ...(chunk.baseGrid && { baseGrid: chunk.baseGrid.slice() }),
    ...(chunk.gradingLevels && { gradingLevels: toRaw(chunk.gradingLevels).map((g) => ({ ...toRaw(g), point: { ...toRaw(g.point) } })) }),
  };
  delete result.heightRevision;
  return result;
}

async function loadFromIndexedDB(
  chunkId: string,
  tx: SaveTransaction = getTerrainDB()
): Promise<TerrainChunkData | null> {
  const data = await tx.objectStore(STORE_NAME).get<TerrainChunkData>(chunkId);
  if (data === undefined) return null;
  if (
    !data ||
    data.chunkId !== chunkId ||
    !Array.isArray(data.vertexData) ||
    !Array.isArray(data.resourceNodes)
  )
    throw Error('Invalid saved terrain chunk.');
  return data;
}

// Never write a cached whole chunk over a newer one. Each edit starts from
// the latest row under the worker's database mutex, including the first
// resource generation racing another page's outpost or mineral migration.
async function patchChunk(
  initial: TerrainChunkData,
  patch: (row: TerrainChunkData) => void,
  room?: RoomOwner
) {
  const fallback = snapshot(initial);
  const client = gameSaves();
  const result = await withSharedMutation(
    (owner) =>
      getTerrainDB(owner).transaction(async (tx) => {
        const row = (await loadFromIndexedDB(fallback.chunkId, tx)) ?? fallback;
        patch(row);
        row.updatedAt = new Date().toISOString();
        await tx.objectStore(STORE_NAME).put(row, row.chunkId);
        return row;
      }),
    room
  );
  // An idempotent replay may have installed a newer peer row. A cold
  // streaming caller still needs the accepted chunk even without a mesh.
  if (!room && client.roomRevision !== undefined) {
    const latest = await loadFromIndexedDB(result.chunkId, client.database(terrainSchema));
    if (!latest || client !== gameSaves()) throw Error('Terrain changed. Reload the chunk.');
    return latest;
  }
  return result;
}

function applyVertices(chunk: TerrainChunkData, { updates, baseGrid, grade }: TerrainEdits) {
  if (grade) {
    chunk.gradingLevels = [...(chunk.gradingLevels ?? []).filter((g) => g.id !== grade.id), structuredClone(grade)].slice(-128);
  }
  if (baseGrid) chunk.baseGrid = baseGrid;
  const indexByCoord = new Map<string, number>();
  chunk.vertexData.forEach((v, index) => indexByCoord.set(v.x + '_' + v.y, index));
  for (const { x, y, properties, expectedHeight } of updates) {
    const key = x + '_' + y;
    const index = indexByCoord.get(key);
    if (index === undefined) {
      indexByCoord.set(key, chunk.vertexData.length);
      chunk.vertexData.push({ x, y, ...chunk.defaultVertexData, ...properties });
    } else {
      const existing = chunk.vertexData[index];
      if (
        expectedHeight !== undefined &&
        existing.height !== undefined &&
        Math.abs(existing.height - expectedHeight) > 0.001
      )
        throw Error('Saved terrain changed. Reload before digging.');
      chunk.vertexData[index] = { ...existing, ...properties };
    }
  }
  chunk.updatedAt = new Date().toISOString();
}

const aluminiumUpgrades = new WeakMap<TerrainChunkData, Promise<TerrainChunkData>>();
const chunkLoads = new WeakMap<object, Map<string, Promise<TerrainChunkData>>>();

// Define the Pinia store
export const useTerrainStore = defineStore('terrain', {
  state: () =>
    ({
      chunks: {},
      lastUpdated: new Date().toISOString(),
    }) as TerrainState,

  getters: {
    allChunks: (state) => state.chunks,
    getChunkById: (state) => (chunkId: string) => state.chunks[chunkId],
    hasChunk: (state) => (chunkId: string) => !!state.chunks[chunkId],
    getResourceNodes: (state) => (chunkId: string) => {
      const chunk = state.chunks[chunkId];
      return chunk ? chunk.resourceNodes : [];
    },
    getUnminedResourceNodes: (state) => (chunkId: string) => {
      const chunk = state.chunks[chunkId];
      return chunk ? chunk.resourceNodes.filter((node) => !node.mined) : [];
    },
  },

  actions: {
    /** Restore edited patches for atlas summaries without generating or activating terrain. */
    async loadAtlasPatches(): Promise<void> {
      try {
        const patches = await getTerrainDB().getAll<TerrainChunkData>(STORE_NAME, 'atlasPatches');
        for (const data of patches) {
          if (!this.chunks[data.chunkId]) this.chunks[data.chunkId] = data;
        }
      } catch (error) {
        console.warn('Atlas could not restore saved terrain patches:', error);
      }
    },
    generateDefaultVertexProperties(seed: string): VertexProperties {
      const rng = alea(seed);

      return {
        nitrates: 0.1 + rng() * 0.05,
        nutrients: rng() * 0.05,
        moisture: 0.03 + rng() * 0.04,
        phosphates: 0.01 + rng() * 0.03,
        perchlorates: 70 + rng() * 60,
        fungusGrowth: 0,
        fertilizationStatus: 0, // Unfertilized initially
        height: 0, // Default height
      };
    },

    // Initialize a new chunk with procedurally generated data
    async generateNewChunk(x: number, y: number, retain = true): Promise<TerrainChunkData> {
      const chunkId = WorldManager.persistenceKey(`${x}_${y}`);
      const seed = `mars_terrain_${chunkId}`;
      const width = 128;
      const height = 128;

      // Generate default properties for this chunk
      const defaultVertexProps = this.generateDefaultVertexProperties(seed);

      // Create an initial chunk with default vertex data
      const newChunk: TerrainChunkData = {
        chunkId,
        width,
        height,
        defaultVertexData: defaultVertexProps,
        vertexData: [], // Will store overrides for specific vertices
        resourceNodes: surfaceResourceNodes(x, y, width, defaultVertexProps, chunkId),
        updatedAt: new Date().toISOString(),
      };

      if (retain) this.chunks[chunkId] = newChunk;

      return newChunk;
    },

    /**
     * Get a specific resource node from a chunk
     */
    async getResourceNode(chunkId: string, nodeId: string): Promise<ResourceNode | null> {
      const chunk = this.chunks[chunkId];
      if (!chunk) {
        // Try loading from IndexedDB
        const loadedChunk = await loadFromIndexedDB(chunkId);
        if (!loadedChunk) return null;
        this.chunks[chunkId] = loadedChunk;
        return loadedChunk.resourceNodes.find((node) => node.nodeId === nodeId) || null;
      }
      return chunk.resourceNodes.find((node) => node.nodeId === nodeId) || null;
    },

    /** Read the durable node only after acquiring inventory command ownership.
     * A missing or stale mesh cache can never authorize a grant.
     */
    async savedResourceNode(chunkId: string, nodeId: string, room?: RoomOwner) {
      const chunk = await loadFromIndexedDB(chunkId, getTerrainDB(room));
      const node = chunk?.resourceNodes.find((entry) => entry.nodeId === nodeId);
      if (!node) return;
      if (
        !Number.isSafeInteger(node.quantity) ||
        node.quantity < 0 ||
        typeof node.loose !== 'boolean' ||
        typeof node.mined !== 'boolean'
      )
        throw Error('Invalid saved resource.');
      const cached = this.chunks[chunkId]?.resourceNodes.find((entry) => entry.nodeId === nodeId);
      if (cached) Object.assign(cached, node);
      return node;
    },

    /** Compare the quoted node against the current transaction row so
     * independent terrain patches may proceed without invalidating payment.
     */
    async consumeResourceNode(
      chunkId: string,
      quoted: ResourceNode,
      amount: number,
      recordChange: RecordTerrainChange,
      room?: RoomOwner
    ) {
      const { nodeId, quantity, type, loose } = quoted;
      if (!Number.isSafeInteger(amount) || amount <= 0 || amount > quantity)
        throw Error('Invalid resource depletion.');
      const saved = await getTerrainDB(room).transaction(async (tx) => {
        const row = await loadFromIndexedDB(chunkId, tx);
        const current = row?.resourceNodes.find((entry) => entry.nodeId === nodeId);
        if (
          !row ||
          !current ||
          current.mined ||
          current.quantity !== quantity ||
          current.type !== type ||
          current.loose !== loose
        )
          throw Error('Resource changed during collection.');
        current.quantity -= amount;
        current.mined = current.quantity === 0;
        row.updatedAt = new Date().toISOString();
        await tx.objectStore(STORE_NAME).put(row, chunkId);
        await recordChange(tx);
        return { current, updatedAt: row.updatedAt };
      });
      afterCommit(room, () => {
        const chunk = this.chunks[chunkId];
        const cached = chunk?.resourceNodes.find((entry) => entry.nodeId === nodeId);
        if (cached) {
          Object.assign(cached, saved.current);
          this.lastUpdated = chunk.updatedAt = saved.updatedAt;
        }
      });
      return true;
    },

    /**
     * Mark a resource node as mined
     */
    async mineResourceNode(chunkId: string, nodeId: string): Promise<void> {
      await this.updateResourceNode(chunkId, nodeId, { mined: true, quantity: 0 });
    },

    async updateResourceNode(
      chunkId: string,
      nodeId: string,
      updates: Partial<ResourceNode>
    ): Promise<void> {
      const chunk = this.chunks[chunkId];
      const node = chunk?.resourceNodes.find((node) => node.nodeId === nodeId);
      if (!node) return;
      const fields = { ...updates };
      const saved = await patchChunk(chunk, (row) => {
        const latest = row.resourceNodes.find((entry) => entry.nodeId === nodeId);
        if (
          !latest ||
          (latest.mined && fields.mined === false) ||
          (fields.quantity !== undefined && fields.quantity > (latest.mined ? 0 : latest.quantity))
        )
          throw Error('Resource changed. Reload before mining.');
        Object.assign(latest, fields);
      });
      Object.assign(
        node,
        saved.resourceNodes.find((entry) => entry.nodeId === nodeId)
      );
      this.lastUpdated = chunk.updatedAt = saved.updatedAt;
    },

    /**
     * Get an existing chunk or create a new one if it doesn't exist
     */
    async getOrCreateChunk(chunkX: number, chunkY: number): Promise<TerrainChunkData> {
      const chunkId = WorldManager.persistenceKey(`${chunkX}_${chunkY}`);
      if (this.chunks[chunkId] && !this.chunks[chunkId].resourcesPending)
        return this.ensureAluminium(this.chunks[chunkId], chunkX, chunkY);
      // Concurrent cold streaming requests must share the same loaded object and migration.
      let loads = chunkLoads.get(this.$state);
      if (!loads) {
        loads = new Map();
        chunkLoads.set(this.$state, loads);
      }
      const pending = loads.get(chunkId);
      if (pending) return pending;
      const load = (async () => {
        const loadedChunk = await this.loadPersistedChunk(chunkId);
        if (loadedChunk && !loadedChunk.resourcesPending) {
          this.chunks[chunkId] = loadedChunk;
          return this.ensureAluminium(this.chunks[chunkId], chunkX, chunkY);
        }
        const newChunk = await this.generateNewChunk(chunkX, chunkY, false);
        const nodes = newChunk.resourceNodes.map((node) => ({ ...node }));
        const defaults = { ...newChunk.defaultVertexData };
        const result = await patchChunk(newChunk, (row) => {
          if (row.resourcesPending) {
            row.resourceNodes = nodes;
            row.defaultVertexData = defaults;
            delete row.resourcesPending;
          }
        });
        this.chunks[chunkId] = result;
        return this.ensureAluminium(this.chunks[chunkId], chunkX, chunkY);
      })();
      loads.set(chunkId, load);
      try {
        return await load;
      } finally {
        loads.delete(chunkId);
      }
    },

    /** Add the new mineral once; never reroll spent iron, water, edited heights or splats. */
    async ensureAluminium(
      chunk: TerrainChunkData,
      x: number,
      y: number
    ): Promise<TerrainChunkData> {
      const pending = aluminiumUpgrades.get(chunk);
      if (pending) return pending;
      if (chunk.aluminiumVersion === 1 || !globalThis.scene) return chunk;
      const upgrade = (async () => {
        const { AluminiumSpawner } = await import('@/models/terrain/spawners/AluminiumSpawner');
        const spawner = new AluminiumSpawner(globalThis.scene, 'data');
        try {
          const seed = `mars_terrain_${chunk.chunkId}`;
          const nodes = spawner.generateResourceNodes(
            x,
            y,
            chunk.width,
            chunk.height,
            seed,
            () => 0,
            () => 0
          );
          if (chunk.chunkId.includes(':'))
            for (const node of nodes)
              node.nodeId = node.nodeId.replace(`_${x}_${y}_`, `_${chunk.chunkId}_`);
          const saved = await patchChunk(chunk, (row) => {
            if (row.aluminiumVersion === 1) return;
            const ids = new Set(row.resourceNodes.map((node) => node.nodeId));
            row.resourceNodes = [
              ...row.resourceNodes,
              ...nodes.filter((node) => !ids.has(node.nodeId)),
            ];
            row.aluminiumVersion = 1;
          });
          chunk.resourceNodes = saved.resourceNodes;
          chunk.aluminiumVersion = 1;
          return chunk;
        } catch (error) {
          console.warn(
            'Surface aluminium was not saved; keeping existing resources available.',
            error
          );
          return chunk;
        } finally {
          spawner.dispose();
        }
      })();
      aluminiumUpgrades.set(chunk, upgrade);
      try {
        return await upgrade;
      } finally {
        aluminiumUpgrades.delete(chunk);
      }
    },

    /**
     * Update specific vertex data within a chunk
     */
    async updateVertexData(
      chunkId: string,
      x: number,
      y: number,
      properties: Partial<VertexProperties>
    ): Promise<void> {
      properties = { ...properties };
      const chunk = await this.loadPersistedChunk(chunkId);
      if (!chunk || chunk.resourcesPending) throw Error('Missing terrain chunk.');
      await this.updateVerticesBatch(chunkId, [{ x, y, properties }]);

      // CRITICAL: Send an event to notify about this vertex update
      // This enables the TerrainChunk to immediately update the mesh
      const updateEvent = new CustomEvent('terrain-vertex-modified', {
        detail: {
          chunkId,
          x,
          y,
          properties,
        },
      });
      window.dispatchEvent(updateEvent);
    },

    /**
     * Load persisted chunk data from memory cache or IndexedDB without generating new data.
     */
    async loadPersistedChunk(
      chunkId: string,
      retain = true,
      room?: RoomOwner
    ): Promise<TerrainChunkData | null> {
      if (this.chunks[chunkId]) {
        return this.chunks[chunkId];
      }

      const loadedChunk = await loadFromIndexedDB(chunkId, getTerrainDB(room));
      if (this.chunks[chunkId]) return this.chunks[chunkId];
      if (loadedChunk) {
        if (retain) this.chunks[chunkId] = loadedChunk;
        return loadedChunk;
      }

      return null;
    },

    /** Keep exactly the source used for a new outpost, without invoking resource spawners. */
    async pinTerrainBase(chunkId: string, baseGrid: Float32Array, room?: RoomOwner): Promise<void> {
      baseGrid = baseGrid.slice();
      const saved = await this.loadPersistedChunk(chunkId, true, room);
      if (validTerrainBase(saved?.baseGrid)) return;
      if (!validTerrainBase(baseGrid)) throw new Error('Invalid terrain source');
      const chunk: TerrainChunkData = saved ?? {
        chunkId,
        width: 128,
        height: 128,
        defaultVertexData: this.generateDefaultVertexProperties(`mars_terrain_${chunkId}`),
        vertexData: [],
        resourceNodes: [],
        resourcesPending: true,
        updatedAt: new Date().toISOString(),
      };
      const pinned = await patchChunk(
        chunk,
        (row) => {
          if (!validTerrainBase(row.baseGrid)) row.baseGrid = baseGrid;
        },
        room
      );
      afterCommit(room, () => {
        const current = this.chunks[chunkId] ?? pinned;
        current.baseGrid = pinned.baseGrid;
        this.chunks[chunkId] = current;
      });
    },

    emptyChunk(chunkId: string): TerrainChunkData {
      return {
        chunkId,
        width: 128,
        height: 128,
        defaultVertexData: this.generateDefaultVertexProperties('mars_terrain_' + chunkId),
        vertexData: [],
        resourceNodes: [],
        updatedAt: new Date().toISOString(),
      };
    },

    async updateVerticesBatch(
      chunkId: string,
      updates: TerrainEdits['updates'],
      baseGrid?: Float32Array,
      room?: RoomOwner,
      grade?: GradeLevel
    ) {
      if (!updates.length) return;
      await this.saveTerrainEdits([{ chunkId, updates, baseGrid, grade }], undefined, room);
    },

    // A shovel stroke can cross up to four chunks. Its receipt must exist
    // exactly when all affected height overrides committed.
    async saveTerrainEdits(
      edits: TerrainEdits[],
      recordChange?: RecordTerrainChange,
      room?: RoomOwner
    ) {
      if (!edits.length || edits.some(({ updates }) => !updates.length))
        throw Error('Empty terrain edit.');
      const owned = edits.map(({ chunkId, updates, baseGrid, grade }) => ({
        chunkId,
        ...(grade && { grade: structuredClone(grade) }),
        updates: updates.map((update) => ({ ...update, properties: { ...update.properties } })),
        baseGrid: baseGrid?.slice(),
      }));
      await withSharedMutation(async (owner) => {
        const saved = await getTerrainDB(owner).transaction(async (tx) => {
          const rows: TerrainChunkData[] = [];
          for (const edit of owned) {
            const row =
              (await loadFromIndexedDB(edit.chunkId, tx)) ?? this.emptyChunk(edit.chunkId);
            applyVertices(row, edit);
            await tx.objectStore(STORE_NAME).put(row, row.chunkId);
            rows.push(row);
          }
          await recordChange?.(tx);
          return rows;
        });
        afterCommit(owner, () => {
          for (const row of saved) {
            const current = this.chunks[row.chunkId] ?? row;
            current.gradingLevels = row.gradingLevels;
            current.vertexData = row.vertexData;
            current.baseGrid = row.baseGrid;
            current.heightRevision = (current.heightRevision ?? 0) + 1;
            this.lastUpdated = current.updatedAt = row.updatedAt;
            this.chunks[row.chunkId] = current;
          }
        });
      }, room);
    },

    async updateSplatBatch(
      chunkId: string,
      overrides: SplatOverride[],
      room?: RoomOwner
    ): Promise<void> {
      if (!overrides.length) return;
      const owned = overrides.map(({ idx, r, g }) => ({ idx, r, g }));
      const saved = await patchChunk(
        this.chunks[chunkId] ?? this.emptyChunk(chunkId),
        (row) => {
          const splats = (row.splatOverrides ?? []).slice();
          const index = new Map(splats.map(({ idx }, i) => [idx, i]));
          for (const entry of owned) {
            const i = index.get(entry.idx) ?? splats.length;
            index.set(entry.idx, i);
            splats[i] = entry;
          }
          row.splatOverrides = splats;
        },
        room
      );
      afterCommit(room, () => {
        const current = this.chunks[chunkId] ?? saved;
        current.splatOverrides = saved.splatOverrides;
        this.lastUpdated = current.updatedAt = saved.updatedAt;
        this.chunks[chunkId] = current;
      });
    },

    /**
     * Get vertex data for a specific position in a chunk
     */
    getVertexData(chunkId: string, x: number, y: number): Partial<VertexProperties> {
      const chunk = this.chunks[chunkId];
      if (!chunk) return this.generateDefaultVertexProperties(`${chunkId}_${x}_${y}`);

      // Find specific vertex data if it exists
      const vertexData = chunk.vertexData.find((v) => v.x === x && v.y === y);

      // Return vertex-specific data or chunk defaults
      return vertexData || chunk.defaultVertexData;
    },

    /**
     * Clear chunk data (useful for testing or resetting areas)
     */
    async clearChunkData(chunkId: string): Promise<void> {
      await withSharedMutation((owner) => getTerrainDB(owner).delete(STORE_NAME, chunkId));
      delete this.chunks[chunkId];
    },

    /**
     * Load and apply all stored height modifications for a chunk in one operation
     * Use this when initializing a terrain chunk to ensure all modifications are applied at once
     */
    async loadAndApplyChunkModifications(
      chunkX: number,
      chunkY: number,
      mesh: any
    ): Promise<number> {
      const chunkId = WorldManager.persistenceKey(`${chunkX}_${chunkY}`);

      // First, ensure the chunk data is loaded from IndexedDB
      const chunk = await this.getOrCreateChunk(chunkX, chunkY);

      // If no vertex data is stored, nothing to apply
      if (!chunk || !chunk.vertexData || chunk.vertexData.length === 0) {
        return 0;
      }

      // If mesh is not provided or not valid, we can't apply changes
      if (!mesh || !mesh.getVerticesData) {
        console.warn(`Cannot apply height modifications to chunk ${chunkId}: invalid mesh`);
        return 0;
      }

      try {
        // Get mesh vertex positions
        const positions = mesh.getVerticesData('position');
        if (!positions) {
          console.warn(`Cannot apply height modifications to chunk ${chunkId}: no positions data`);
          return 0;
        }

        const vertexResolution = 128; // Default resolution for terrain chunks
        let modifiedCount = 0;

        // Apply all vertex modifications from the store in one go
        for (const vertex of chunk.vertexData) {
          if (typeof vertex.height === 'number' && vertex.height !== 0) {
            const x = vertex.x;
            const y = vertex.y;

            // Calculate index in the positions array
            const vertexIndex = (y * vertexResolution + x) * 3 + 1; // +1 for Y component

            // Validate index is within bounds
            if (vertexIndex < 0 || vertexIndex >= positions.length) {
              console.warn(`Invalid vertex index ${vertexIndex} for chunk ${chunkId}`);
              continue;
            }

            // Apply the stored height value - important: this is adding to the base height
            // not replacing it, to ensure consistent results
            positions[vertexIndex] += vertex.height;
            modifiedCount++;
          }
        }

        // Only update mesh if we actually modified vertices
        if (modifiedCount > 0) {
          // Update the mesh with all modified positions
          mesh.updateVerticesData('position', positions);

          // Update normals
          const indices = mesh.getIndices();
          if (indices) {
            const normals: number[] = [];
            // Use BabylonJS to recompute all normals
            VertexData.ComputeNormals(positions, indices, normals);
            mesh.updateVerticesData('normal', normals);
          }

          // Force mesh to update
          mesh.refreshBoundingInfo();
          mesh.computeWorldMatrix(true);

          console.log(`Applied ${modifiedCount} stored height modifications to chunk ${chunkId}`);
        }

        return modifiedCount;
      } catch (error) {
        console.error(`Error applying height modifications to chunk ${chunkId}:`, error);
        return 0;
      }
    },
  },
});
