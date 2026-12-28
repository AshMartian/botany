import { trackTerrainWrite } from '@/models/terrain/TerrainWriteBarrier';
// src/stores/terrainStore.ts
import { toRaw } from 'vue';
import { defineStore } from 'pinia';
import { openDB, IDBPDatabase } from 'idb';
import { createNoise2D, createNoise3D } from 'simplex-noise';
import alea from 'alea';
import { VertexData } from '@babylonjs/core';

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
  // Persist only with earthworks, never for every streamed chunk.
  baseGrid?: Float32Array;
  defaultVertexData: VertexProperties;
  vertexData: Array<Partial<VertexProperties> & { x: number; y: number }>; // Override data for specific vertices
  resourceNodes: ResourceNode[];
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
interface TerrainWriteIntent {
  vertices?: { x: number; y: number; properties: Partial<VertexProperties> }[];
  splats?: SplatOverride[];
  resource?: { id: string; properties: Partial<ResourceNode> };
  baseGrid?: Float32Array;
}
/** All ordinary writers merge explicit field deltas against the latest durable record in one transaction.
 * A paint/resource write queued around a bulk CAS can never put an older height/base snapshot back. */
async function saveToIndexedDB(
  chunkId: string,
  chunkData: TerrainChunkData,
  intent?: TerrainWriteIntent
): Promise<TerrainChunkData> {
  const raw = toRaw(chunkData);
  const patch = intent
    ? {
        vertices: intent.vertices?.map((v) => ({
          x: v.x,
          y: v.y,
          properties: { ...toRaw(v.properties) },
        })),
        splats: intent.splats?.map((v) => ({ ...toRaw(v) })),
        resource: intent.resource
          ? { id: intent.resource.id, properties: { ...toRaw(intent.resource.properties) } }
          : undefined,
        baseGrid: intent.baseGrid?.slice(),
      }
    : undefined;
  const template: TerrainChunkData = {
    chunkId,
    width: raw.width,
    height: raw.height,
    defaultVertexData: { ...toRaw(raw.defaultVertexData) },
    vertexData: [],
    resourceNodes: raw.resourceNodes.map((n) => ({ ...toRaw(n) })),
    updatedAt: raw.updatedAt,
  };
  const db = await getTerrainDB(),
    tx = db.transaction(STORE_NAME, 'readwrite');
  void tx.done.catch(() => undefined);
  try {
    const current = (await tx.store.get(chunkId)) as TerrainChunkData | undefined;
    const next: TerrainChunkData = current ?? template;
    if (!patch && current) {
      await tx.done;
      return current;
    }
    if (patch?.vertices) {
      const map = new Map(next.vertexData.map((v) => [v.x + ',' + v.y, v]));
      const defaults = { ...next.defaultVertexData } as Partial<VertexProperties>;
      delete defaults.height; // Soil deltas cannot create an implicit absolute-height override.
      for (const v of patch.vertices) {
        const key = v.x + ',' + v.y;
        map.set(key, {
          ...defaults,
          ...map.get(key),
          x: v.x,
          y: v.y,
          ...v.properties,
        });
      }
      next.vertexData = [...map.values()];
    }
    if (patch?.splats) {
      const map = new Map((next.splatOverrides ?? []).map((v) => [v.idx, v]));
      for (const v of patch.splats) map.set(v.idx, v);
      next.splatOverrides = [...map.values()];
    }
    if (patch?.resource) {
      const node = next.resourceNodes.find((n) => n.nodeId === patch.resource!.id);
      if (node) Object.assign(node, patch.resource.properties);
    }
    if (patch?.baseGrid && !next.baseGrid) next.baseGrid = patch.baseGrid;
    next.updatedAt = new Date().toISOString();
    await tx.store.put(next, chunkId);
    await tx.done;
    return next;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      /*Already ended.*/
    }
    await tx.done.catch(() => undefined);
    throw error;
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
          // Bulk-work idempotency markers are not terrain data.
          if (typeof cursor.key !== 'string' || !/^\d+_\d+$/.test(cursor.key)) {
            cursor = await cursor.continue();
            continue;
          }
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
      const chunkId = `${x}_${y}`;
      const seed = `mars_terrain_${x}_${y}`;
      const width = 128;
      const height = 128;

      // Create noise generators for resource placement
      const noise2D = createNoise2D(alea(`${seed}_resources`));
      const noise3D = createNoise3D(alea(`${seed}_deposits`));

      // Generate default properties for this chunk
      const defaultVertexProps = this.generateDefaultVertexProperties(seed);

      // Create an initial chunk with default vertex data
      const newChunk: TerrainChunkData = {
        chunkId,
        width,
        height,
        defaultVertexData: defaultVertexProps,
        vertexData: [], // Will store overrides for specific vertices
        resourceNodes: [],
        updatedAt: new Date().toISOString(),
      };

      // Spawner itself imports this store. Resolve the registry after module
      // initialization so an HMR update can enter through either module.
      const spawners = await import('@/models/terrain/spawners');
      const spawnerClasses = Object.values(spawners).filter(
        (spawner) => typeof spawner === 'function' && spawner.name !== 'Spawner'
      );

      // Use the global scene from globalThis
      const scene = globalThis.scene;

      if (!scene) {
        console.warn('Scene not available, skipping resource generation');
        return newChunk;
      }

      // Instantiate each spawner and use it to generate resources
      for (const SpawnerClass of spawnerClasses) {
        try {
          const spawner = new SpawnerClass(scene, 'data');

          // Let the spawner generate resource nodes for this chunk
          const nodes = spawner.generateResourceNodes(x, y, width, height, seed, noise2D, noise3D);

          // Process each node - let spawners affect the terrain if needed
          for (const node of nodes) {
            // Allow the spawner to apply effects to terrain vertices
            spawner.applyResourceEffects(defaultVertexProps, node, width, height);

            // Add the node to the chunk's resource nodes
            newChunk.resourceNodes.push(node);
          }

          // Clean up the spawner when done
          spawner.dispose();
        } catch (error) {
          console.error(`Error with spawner ${SpawnerClass.name}:`, error);
        }
      }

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
      return trackTerrainWrite(chunkId, async () => {
        const chunk = this.chunks[chunkId];
        if (!chunk) return;

        const nodeIndex = chunk.resourceNodes.findIndex((node) => node.nodeId === nodeId);
        if (nodeIndex === -1) return;

        // Update the node
        chunk.resourceNodes[nodeIndex].mined = true;
        chunk.updatedAt = new Date().toISOString();
        this.lastUpdated = chunk.updatedAt;

        // Save to IndexedDB
        this.chunks[chunkId] = await saveToIndexedDB(chunkId, chunk, {
          resource: { id: nodeId, properties: { mined: true } },
        });
      });
    },

    /**
     * Update a resource node's properties
     */
    async updateResourceNode(
      chunkId: string,
      nodeId: string,
      updates: Partial<ResourceNode>
    ): Promise<void> {
      return trackTerrainWrite(chunkId, async () => {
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
        this.chunks[chunkId] = await saveToIndexedDB(chunkId, chunk, {
          resource: { id: nodeId, properties: updates },
        });
      });
    },

    /**
     * Get an existing chunk or create a new one if it doesn't exist
     */
    async getOrCreateChunk(chunkX: number, chunkY: number): Promise<TerrainChunkData> {
      return trackTerrainWrite(chunkX + '_' + chunkY, async () => {
        const chunkId = `${chunkX}_${chunkY}`;

        // Check memory cache first
        if (this.chunks[chunkId]) {
          return this.chunks[chunkId];
        }

        // Try loading from IndexedDB
        const loadedChunk = await loadFromIndexedDB(chunkId);
        if (loadedChunk) {
          this.chunks[chunkId] = loadedChunk;
          return loadedChunk;
        }

        // Generate new chunk if not found
        const newChunk = await this.generateNewChunk(chunkX, chunkY);
        this.chunks[chunkId] = await saveToIndexedDB(chunkId, newChunk);
        return this.chunks[chunkId];
      });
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
      return trackTerrainWrite(chunkId, async () => {
        let chunk = this.chunks[chunkId];
        if (!chunk) {
          // Try to load from IndexedDB first
          const loadedChunk = await loadFromIndexedDB(chunkId);
          if (loadedChunk) {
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
        chunk.updatedAt = new Date().toISOString();
        this.lastUpdated = chunk.updatedAt;

        // Immediately save to IndexedDB to prevent data loss
        this.chunks[chunkId] = await saveToIndexedDB(chunkId, chunk, {
          vertices: [{ x, y, properties }],
        });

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
      });
    },

    /**
     * Load persisted chunk data from memory cache or IndexedDB without generating new data.
     */
    async loadPersistedChunk(chunkId: string): Promise<TerrainChunkData | null> {
      if (this.chunks[chunkId]) {
        return this.chunks[chunkId];
      }

      const loadedChunk = await loadFromIndexedDB(chunkId);
      if (loadedChunk) {
        this.chunks[chunkId] = loadedChunk;
        return loadedChunk;
      }

      return null;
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
      return trackTerrainWrite(chunkId, async () => {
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

        chunk.updatedAt = new Date().toISOString();
        this.lastUpdated = chunk.updatedAt;
        this.chunks[chunkId] = await saveToIndexedDB(chunkId, chunk, {
          vertices: updates,
          baseGrid,
        });
      });
    },

    /**
     * Merge painted splat texel overrides (moss R / dug G) into a chunk and persist to IndexedDB.
     */
    async updateSplatBatch(chunkId: string, overrides: SplatOverride[]): Promise<void> {
      return trackTerrainWrite(chunkId, async () => {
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
        this.chunks[chunkId] = await saveToIndexedDB(chunkId, chunk, { splats: overrides });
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
      return trackTerrainWrite(chunkId, async () => {
        delete this.chunks[chunkId];

        try {
          const db = await getTerrainDB();
          await db.delete(STORE_NAME, chunkId);
        } catch (error) {
          console.error('Failed to clear chunk data from IndexedDB:', error);
        }
      });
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
      const chunkId = `${chunkX}_${chunkY}`;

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
