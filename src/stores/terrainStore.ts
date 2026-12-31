import WorldManager from '@/models/terrain/WorldManager';
// src/stores/terrainStore.ts
import { toRaw } from 'vue';
import { defineStore } from 'pinia';
import { openDB, type IDBPDatabase } from '@/services/shared/WorldDatabase';
import { surfaceResourceNodes } from '@/models/terrain/SurfaceResources';
import alea from 'alea';
import { VertexData } from '@babylonjs/core';
import { validTerrainBase } from '@/models/terrain/TerrainSource';

// Database configuration
const DB_NAME = 'game-terrain';
const DB_VERSION = 1;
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
  updatedAt: string;
}

// State interface for terrain store
interface TerrainState {
  chunks: Record<string, TerrainChunkData>;
  lastUpdated: string;
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getTerrainDB(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      },
    });
  }
  return dbPromise;
}

// Helper functions for IndexedDB operations
async function saveToIndexedDB(chunkId: string, chunkData: TerrainChunkData, required = false) {
  try {
    const db = await getTerrainDB();
    const rawChunk = toRaw(chunkData);

    // Create a clean, plain-object serializable copy (stripped of Vue reactive proxies) for IndexedDB
    const cleanData: TerrainChunkData = {
      chunkId: rawChunk.chunkId,
      width: rawChunk.width,
      height: rawChunk.height,
      defaultVertexData: { ...toRaw(rawChunk.defaultVertexData) },
      vertexData: (rawChunk.vertexData || []).map((v) => ({ ...toRaw(v) })),
      resourceNodes: (rawChunk.resourceNodes || []).map((r) => ({ ...toRaw(r) })),
      updatedAt: rawChunk.updatedAt,
    };

    if (rawChunk.baseGrid) cleanData.baseGrid = rawChunk.baseGrid;
    if (rawChunk.aluminiumVersion === 1) cleanData.aluminiumVersion = 1;
    if (rawChunk.resourcesPending) cleanData.resourcesPending = true;

    if (rawChunk.splatOverrides && rawChunk.splatOverrides.length > 0) {
      cleanData.splatOverrides = rawChunk.splatOverrides.map((s) => {
        const rawS = toRaw(s);
        return { idx: rawS.idx, r: rawS.r, g: rawS.g };
      });
    }

    await db.put(STORE_NAME, cleanData, chunkId);
    return true;
  } catch (e) {
    if (required) throw e;
    console.error('Failed to save terrain chunk to IndexedDB:', e);
    return false;
  }
}

async function loadFromIndexedDB(chunkId: string): Promise<TerrainChunkData | null> {
  try {
    const db = await getTerrainDB();

    const chunkData = await db.get(STORE_NAME, chunkId);
    return chunkData || null;
  } catch (e) {
    console.warn('Failed to load terrain chunk from IndexedDB:', e);
    return null;
  }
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
        const db = await getTerrainDB();
        let cursor = await db.transaction(STORE_NAME).store.openCursor();
        while (cursor) {
          const data = cursor.value as TerrainChunkData;
          if (
            data.splatOverrides?.some((texel) => texel.r > 0 || texel.g > 0) &&
            !this.chunks[data.chunkId]
          ) {
            this.chunks[data.chunkId] = data;
          }
          cursor = await cursor.continue();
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
    async generateNewChunk(x: number, y: number): Promise<TerrainChunkData> {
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

      // Save the chunk to state
      this.chunks[chunkId] = newChunk;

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

    /**
     * Mark a resource node as mined
     */
    async mineResourceNode(chunkId: string, nodeId: string): Promise<void> {
      const chunk = this.chunks[chunkId];
      if (!chunk) return;

      const nodeIndex = chunk.resourceNodes.findIndex((node) => node.nodeId === nodeId);
      if (nodeIndex === -1) return;

      // Update the node
      chunk.resourceNodes[nodeIndex].mined = true;
      chunk.updatedAt = new Date().toISOString();
      this.lastUpdated = chunk.updatedAt;

      // Save to IndexedDB
      await saveToIndexedDB(chunkId, chunk);
    },

    /**
     * Update a resource node's properties
     */
    async updateResourceNode(
      chunkId: string,
      nodeId: string,
      updates: Partial<ResourceNode>
    ): Promise<void> {
      const chunk = this.chunks[chunkId];
      if (!chunk) return;

      const nodeIndex = chunk.resourceNodes.findIndex((node) => node.nodeId === nodeId);
      if (nodeIndex === -1) return;

      // Update the node
      chunk.resourceNodes[nodeIndex] = {
        ...chunk.resourceNodes[nodeIndex],
        ...updates,
      };
      chunk.updatedAt = new Date().toISOString();
      this.lastUpdated = chunk.updatedAt;

      // Save to IndexedDB
      await saveToIndexedDB(chunkId, chunk);
    },

    /**
     * Get an existing chunk or create a new one if it doesn't exist
     */
    async getOrCreateChunk(chunkX: number, chunkY: number): Promise<TerrainChunkData> {
      const chunkId = WorldManager.persistenceKey(`${chunkX}_${chunkY}`);
      if (this.chunks[chunkId] && !this.chunks[chunkId].resourcesPending)
        return this.ensureAluminium(this.chunks[chunkId], chunkX, chunkY);
      // Concurrent cold streaming requests must share the same loaded object and migration.
      let loads = chunkLoads.get(this);
      if (!loads) {
        loads = new Map();
        chunkLoads.set(this, loads);
      }
      const pending = loads.get(chunkId);
      if (pending) return pending;
      const load = (async () => {
        const loadedChunk = await this.loadPersistedChunk(chunkId);
        if (loadedChunk && !loadedChunk.resourcesPending) {
          this.chunks[chunkId] = loadedChunk;
          return this.ensureAluminium(this.chunks[chunkId], chunkX, chunkY);
        }
        const newChunk = await this.generateNewChunk(chunkX, chunkY);
        if (loadedChunk) {
          loadedChunk.resourceNodes = newChunk.resourceNodes;
          loadedChunk.defaultVertexData = newChunk.defaultVertexData;
          delete loadedChunk.resourcesPending;
          this.chunks[chunkId] = loadedChunk;
        }
        const result = loadedChunk ?? newChunk;
        await saveToIndexedDB(chunkId, result);
        return this.ensureAluminium(result, chunkX, chunkY);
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
        const before = chunk.resourceNodes;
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
          const ids = new Set(before.map((node) => node.nodeId));
          chunk.resourceNodes = [...before, ...nodes.filter((node) => !ids.has(node.nodeId))];
          chunk.aluminiumVersion = 1;
          if (!(await saveToIndexedDB(chunk.chunkId, chunk)))
            throw Error('Could not save aluminium surface discovery.');
          return chunk;
        } catch (error) {
          chunk.resourceNodes = before;
          delete chunk.aluminiumVersion;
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
      let chunk = this.chunks[chunkId];
      if (!chunk) {
        // Try to load from IndexedDB first
        const loadedChunk = await this.loadPersistedChunk(chunkId);
        if (loadedChunk && !loadedChunk.resourcesPending) {
          this.chunks[chunkId] = loadedChunk;
          chunk = loadedChunk;
        } else {
          console.warn(`Cannot update vertex data: Chunk ${chunkId} not found`);
          return;
        }
      }

      // Find existing vertex data or create new
      const vertexIndex = chunk.vertexData.findIndex((v) => v.x === x && v.y === y);

      if (vertexIndex === -1) {
        // Create new vertex data with default properties
        const newVertex = {
          x,
          y,
          ...chunk.defaultVertexData,
          ...properties,
        };
        chunk.vertexData.push(newVertex);
        console.log(`Created new vertex data at (${x},${y}) in chunk ${chunkId}`, properties);
      } else {
        // Update existing vertex data
        chunk.vertexData[vertexIndex] = {
          ...chunk.vertexData[vertexIndex],
          ...properties,
        };
        console.log(`Updated vertex data at (${x},${y}) in chunk ${chunkId}`, properties);
      }

      // Update timestamp
      if (properties.height !== undefined) chunk.heightRevision = (chunk.heightRevision ?? 0) + 1;
      chunk.updatedAt = new Date().toISOString();
      this.lastUpdated = chunk.updatedAt;

      // Immediately save to IndexedDB to prevent data loss
      await saveToIndexedDB(chunkId, chunk);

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
    async loadPersistedChunk(chunkId: string, retain = true): Promise<TerrainChunkData | null> {
      if (this.chunks[chunkId]) {
        return this.chunks[chunkId];
      }

      const loadedChunk = await loadFromIndexedDB(chunkId);
      if (this.chunks[chunkId]) return this.chunks[chunkId];
      if (loadedChunk) {
        if (retain) this.chunks[chunkId] = loadedChunk;
        return loadedChunk;
      }

      return null;
    },

    /** Keep exactly the source used for a new outpost, without invoking resource spawners. */
    async pinTerrainBase(chunkId: string, baseGrid: Float32Array): Promise<void> {
      const saved = await this.loadPersistedChunk(chunkId);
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
      // A paid deployment waits for a durable write. Don't mark the terrain
      // as retained in memory on a quota or permission failure.
      await saveToIndexedDB(chunkId, { ...toRaw(chunk), baseGrid }, true);
      const current = this.chunks[chunkId] ?? chunk;
      if (!validTerrainBase(current.baseGrid)) current.baseGrid = baseGrid;
      this.chunks[chunkId] = current;
    },

    /**
     * Batch-update multiple vertices in a single chunk and persist once to IndexedDB.
     * Creates a minimal chunk record if the chunk has not yet been initialized in the store.
     */
    async updateVerticesBatch(
      chunkId: string,
      updates: Array<{ x: number; y: number; properties: Partial<VertexProperties> }>,
      baseGrid?: Float32Array
    ): Promise<void> {
      if (updates.length === 0) return;

      let chunk = await this.loadPersistedChunk(chunkId);
      if (!chunk) {
        chunk = {
          chunkId,
          width: 128,
          height: 128,
          defaultVertexData: this.generateDefaultVertexProperties(`mars_terrain_${chunkId}`),
          vertexData: [],
          resourceNodes: [],
          updatedAt: new Date().toISOString(),
        };
        this.chunks[chunkId] = chunk;
      }

      // Once a site is graded, preserve its exact base elevations across
      // network outages and changes between procedural and raster terrain.
      if (baseGrid && chunk.baseGrid !== baseGrid) chunk.baseGrid = baseGrid;

      // Build O(1) lookup index for existing vertex overrides
      const indexByCoord = new Map<string, number>();
      for (let i = 0; i < chunk.vertexData.length; i++) {
        const v = chunk.vertexData[i];
        indexByCoord.set(`${v.x}_${v.y}`, i);
      }

      for (const { x, y, properties } of updates) {
        const key = `${x}_${y}`;
        const existingIdx = indexByCoord.get(key);
        if (existingIdx === undefined) {
          indexByCoord.set(key, chunk.vertexData.length);
          chunk.vertexData.push({
            x,
            y,
            ...chunk.defaultVertexData,
            ...properties,
          });
        } else {
          chunk.vertexData[existingIdx] = {
            ...chunk.vertexData[existingIdx],
            ...properties,
          };
        }
      }

      chunk.heightRevision = (chunk.heightRevision ?? 0) + 1;
      chunk.updatedAt = new Date().toISOString();
      this.lastUpdated = chunk.updatedAt;
      await saveToIndexedDB(chunkId, chunk);
    },

    /**
     * Merge painted splat texel overrides (moss R / dug G) into a chunk and persist to IndexedDB.
     */
    async updateSplatBatch(chunkId: string, overrides: SplatOverride[]): Promise<void> {
      if (overrides.length === 0) return;

      let chunk = await this.loadPersistedChunk(chunkId);
      if (!chunk) {
        chunk = {
          chunkId,
          width: 128,
          height: 128,
          defaultVertexData: this.generateDefaultVertexProperties(`mars_terrain_${chunkId}`),
          vertexData: [],
          resourceNodes: [],
          splatOverrides: [],
          updatedAt: new Date().toISOString(),
        };
        this.chunks[chunkId] = chunk;
      }

      if (!chunk.splatOverrides) {
        chunk.splatOverrides = [];
      }

      const indexByTexel = new Map<number, number>();
      for (let i = 0; i < chunk.splatOverrides.length; i++) {
        indexByTexel.set(chunk.splatOverrides[i].idx, i);
      }

      for (const override of overrides) {
        const existingIdx = indexByTexel.get(override.idx);
        const cleanEntry: SplatOverride = {
          idx: override.idx,
          r: override.r,
          g: override.g,
        };
        if (existingIdx === undefined) {
          indexByTexel.set(override.idx, chunk.splatOverrides.length);
          chunk.splatOverrides.push(cleanEntry);
        } else {
          chunk.splatOverrides[existingIdx] = cleanEntry;
        }
      }

      chunk.updatedAt = new Date().toISOString();
      this.lastUpdated = chunk.updatedAt;
      await saveToIndexedDB(chunkId, chunk);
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
      delete this.chunks[chunkId];

      try {
        const db = await getTerrainDB();
        await db.delete(STORE_NAME, chunkId);
      } catch (error) {
        console.error('Failed to clear chunk data from IndexedDB:', error);
      }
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
