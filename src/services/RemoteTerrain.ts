import { type RoomOwner } from '@/services/shared/SharedActions';
import { getActivePinia, type Pinia } from 'pinia';
import { toRaw } from 'vue';
import { useTerrainStore, type ResourceNode, type TerrainChunkData } from '@/stores/terrainStore';
import { surfaceResourceNodes, surfaceResourceSize } from '@/models/terrain/SurfaceResources';
import { buildTerrainHeights } from '@/models/terrain/HeightmapParser';
import { sampleGridHeightBilinear } from '@/models/terrain/TerrainHeightSampler';
import { samplePolarBiome } from '@/models/terrain/PolarBiome';
import WorldManager from '@/models/terrain/WorldManager';
import {
  applyTerrainHeights,
  terrainBase,
  TERRAIN_HEIGHT_SCALE,
  TERRAIN_RESOLUTION as resolution,
  validTerrainBase,
} from '@/models/terrain/TerrainSource';
import type { GroundObstacle } from '@/models/machines/GroundNavigation';

const size = WorldManager.chunkSize;
const last = resolution - 1;
const spacing = size / last;
// 64 native sources + heights = 8 MiB. Bound speculative work separately so
// one unsuccessful route search can't enqueue the whole planet.
const capacity = 64;
const concurrency = 3;
const sessions = new WeakMap<Pinia, TerrainCache>();
const valid = (x: number, z: number) =>
  Number.isInteger(x) &&
  Number.isInteger(z) &&
  x >= 0 &&
  x * size < WorldManager.WORLD_WIDTH &&
  z >= 0 &&
  z * size < WorldManager.WORLD_HEIGHT;

interface Tile {
  key: string;
  x: number;
  z: number;
  base: Float32Array;
  heights: Float32Array;
  edges: Float32Array;
  saved?: TerrainChunkData;
  preview?: ResourceNode[];
  revision?: number;
  used: number;
  pin?: Promise<void>;
}

// As in TerrainManager, adjacent patches share an averaged border. Read the
// original edges so cache eviction and reloading a neighbour cannot erode it.
function stitch(tile: Tile, tiles: Map<string, Tile>) {
  const { x, z } = tile;
  const edge = (
    other: Tile | undefined,
    start: number,
    opposite: number,
    step: number,
    side: number,
    facing: number
  ) => {
    if (!other) return;
    for (let i = 1; i < last; i++) {
      const a = tile.edges[side * resolution + i];
      const b = other.edges[facing * resolution + i];
      const h = (a + b) / 2;
      tile.heights[start + i * step] = other.heights[opposite + i * step] = h;
    }
  };
  edge(tiles.get(`${x - 1}_${z}`), 0, last, resolution, 0, 1);
  edge(tiles.get(`${x + 1}_${z}`), last, 0, resolution, 1, 0);
  edge(tiles.get(`${x}_${z - 1}`), 0, last * resolution, 1, 2, 3);
  edge(tiles.get(`${x}_${z + 1}`), last * resolution, 0, 1, 3, 2);
  for (let cx = x; cx <= x + 1; cx++) {
    for (let cz = z; cz <= z + 1; cz++) {
      let sum = 0;
      const corners: [Tile, number][] = [];
      for (let dx = 0; dx <= 1; dx++) {
        for (let dz = 0; dz <= 1; dz++) {
          const part = tiles.get(`${cx - dx}_${cz - dz}`);
          if (!part) continue;
          sum += part.edges[dx * resolution + dz * last];
          corners.push([part, (dz * resolution + dx) * last]);
        }
      }
      for (const [part, index] of corners) part.heights[index] = sum / corners.length;
    }
  }
}

class TerrainCache {
  readonly tiles = new Map<string, Tile>();
  private pending = new Map<string, Promise<void>>();
  private lanes = Array.from({ length: concurrency }, () => Promise.resolve());
  private next = 0;
  private clock = 0;
  private store;
  private loading = new Map<string, symbol>();
  private get chunks() {
    return toRaw(this.store.chunks);
  }

  invalidate(keys?: ReadonlySet<string>) {
    if (!keys) {
      this.tiles.clear();
      this.loading.clear();
      this.pending.clear();
      return;
    }
    for (const key of keys) {
      this.tiles.delete(key);
      this.pending.delete(key);
      this.loading.delete(key);
    }
  }

  constructor(pinia: Pinia) {
    this.store = useTerrainStore(pinia);
  }

  private install(x: number, z: number, base: Float32Array, saved?: TerrainChunkData) {
    const key = `${x}_${z}`;
    const heights = buildTerrainHeights({
      heightmapData: base,
      chunkX: x,
      chunkY: z,
      chunkSize: size,
      resolution,
      heightScale: TERRAIN_HEIGHT_SCALE,
    });
    if (saved?.vertexData.length) applyTerrainHeights(heights, saved.vertexData, 1);
    const edges = new Float32Array(4 * resolution);
    for (let i = 0; i < resolution; i++) {
      edges[i] = heights[i * resolution];
      edges[resolution + i] = heights[i * resolution + last];
      edges[2 * resolution + i] = heights[i];
      edges[3 * resolution + i] = heights[last * resolution + i];
    }
    const tile: Tile = {
      x,
      z,
      key,
      base,
      heights,
      edges,
      saved,
      revision: saved?.heightRevision,
      used: ++this.clock,
    };
    if (this.tiles.size >= capacity && !this.tiles.has(key)) {
      let oldest = tile;
      for (const entry of this.tiles.values()) if (entry.used < oldest.used) oldest = entry;
      this.tiles.delete(oldest.key);
    }
    this.tiles.set(key, tile);
    stitch(tile, this.tiles);
    return tile;
  }

  private async load(x: number, z: number, key: string, loaded?: Float32Array, room?: RoomOwner) {
    const token = Symbol(key);
    this.loading.set(key, token);
    try {
      const saved = toRaw(await this.store.loadPersistedChunk(key, false, room));
      const source = await terrainBase(
        x,
        z,
        size,
        saved && validTerrainBase(saved.baseGrid) ? saved.baseGrid : loaded
      );
      // A player may have graded this chunk while the original was downloading.
      if (this.loading.get(key) !== token) return;
      const latest = this.chunks[key] ?? saved;
      this.install(
        x,
        z,
        validTerrainBase(latest?.baseGrid) ? latest.baseGrid : source,
        latest ?? undefined
      );
    } finally {
      if (this.loading.get(key) === token) this.loading.delete(key);
    }
  }

  get(x: number, z: number, schedule = true): Tile | undefined {
    if (!valid(x, z)) return;
    const key = `${x}_${z}`;
    const tile = this.tiles.get(key);
    if (tile) {
      const saved = this.chunks[key];
      if (saved && (tile.saved !== saved || tile.revision !== saved.heightRevision))
        return this.install(
          x,
          z,
          validTerrainBase(saved.baseGrid) ? saved.baseGrid : tile.base,
          saved
        );
      tile.used = ++this.clock;
      return tile;
    }
    if (!schedule || this.pending.has(key) || this.pending.size >= capacity) return;
    const loaded = globalThis.window?.terrainManager?.loadedChunks?.get(key)?.getBaseGrid?.();
    const lane = this.next++ % concurrency;
    const task: Promise<void> = this.lanes[lane]
      .then(() => {
        if (this.pending.get(key) === task) return this.load(x, z, key, loaded);
      })
      .catch((error) => console.warn('Remote terrain unavailable', key, error))
      .finally(() => {
        if (this.pending.get(key) === task) this.pending.delete(key);
      });
    this.pending.set(key, task);
    this.lanes[lane] = task;
  }

  pin(tile: Tile, room?: RoomOwner) {
    if (room) return this.store.pinTerrainBase(tile.key, tile.base, room);
    if (tile.saved?.baseGrid === tile.base) return;
    return (tile.pin ??= this.store.pinTerrainBase(tile.key, tile.base).catch((error) => {
      tile.pin = undefined;
      throw error;
    }));
  }

  resources(tile: Tile) {
    const record = this.chunks[tile.key] ?? tile.saved;
    // An initialized empty or exhausted field stays empty. Only a first visit
    // will use seeded placement. Cache the prediction outside the save.
    if (record && !record.resourcesPending) return record.resourceNodes;
    return (tile.preview ??= surfaceResourceNodes(tile.x, tile.z, size));
  }

  async prepare(x: number, z: number, pin: boolean, room?: RoomOwner) {
    if (!valid(x, z)) return;
    const key = `${x}_${z}`;
    // Capture before any await. Travel can dispose the active region while
    // the dispatch transaction is waiting for storage.
    const live = pin && globalThis.window?.terrainManager?.loadedChunks?.get(key)?.getBaseGrid?.();
    let tile = this.get(x, z, !room);
    if (!tile) {
      if (room) await this.load(x, z, key, live || undefined, room);
      else await this.pending.get(key);
      tile = this.tiles.get(key);
    }
    if (!pin) return;
    if (!tile) throw new Error('Terrain still loading');
    if (
      live &&
      live !== tile.base &&
      validTerrainBase(live) &&
      !validTerrainBase(tile.saved?.baseGrid)
    )
      tile = this.install(x, z, live, tile.saved);
    await this.pin(tile, room);
  }
}

export function invalidateRemoteTerrain(keys?: ReadonlySet<string>) {
  const pinia = getActivePinia();
  if (!pinia) return;
  sessions.get(pinia)?.invalidate(keys);
  if (!keys) sessions.delete(pinia);
}

function session() {
  const pinia = getActivePinia();
  if (!pinia) return;
  let cache = sessions.get(pinia);
  if (!cache) {
    cache = new TerrainCache(pinia);
    sessions.set(pinia, cache);
  }
  return cache;
}

/** Sample in global raster metres. A missing grid schedules a read. Never assume flat ground. */
export function remoteHeight(x: number, z: number): number | null {
  const cache = session();
  const cx = Math.floor(x / size),
    cz = Math.floor(z / size);
  const tile = cache?.get(cx, cz);
  if (!cache || !valid(cx, cz)) return null;
  const lx = x - cx * size,
    lz = z - cz * size;
  const dx = lx < spacing ? -1 : lx > size - spacing ? 1 : 0;
  const dz = lz < spacing ? -1 : lz > size - spacing ? 1 : 0;
  // Request all sides together. Many landing coordinates lie on a corner.
  const sideX = dx && valid(cx + dx, cz) && !cache.get(cx + dx, cz);
  const sideZ = dz && valid(cx, cz + dz) && !cache.get(cx, cz + dz);
  const corner = dx && dz && valid(cx + dx, cz + dz) && !cache.get(cx + dx, cz + dz);
  if (!tile || sideX || sideZ || corner) return null;
  return sampleGridHeightBilinear(tile.heights, resolution, size, lx, lz, 1);
}

/** Excavation reads use native z * resolution + x indices. Keep their source with the save. */
export function remoteGrid(cx: number, cz: number) {
  const cache = session();
  const tile = cache?.get(cx, cz);
  if (!tile) return null;
  void cache?.pin(tile)?.catch((error) => console.warn('Cannot retain excavation terrain', error));
  return { resolution, heights: tile.heights };
}

async function prepare(x: number, z: number, radius: number, pin: boolean, room?: RoomOwner) {
  const cache = session();
  if (
    !cache ||
    !valid(Math.floor(x / size), Math.floor(z / size)) ||
    !Number.isFinite(radius) ||
    radius < 0
  ) {
    if (pin) throw new Error('Invalid terrain address');
    return;
  }
  const r = Math.min(radius, 2 * size) + spacing;
  const tasks: Promise<void>[] = [];
  for (let cz = Math.floor((z - r) / size); cz <= Math.floor((z + r) / size); cz++)
    for (let cx = Math.floor((x - r) / size); cx <= Math.floor((x + r) / size); cx++)
      tasks.push(cache.prepare(cx, cz, pin, room));
  await Promise.all(tasks);
}

/** Preload a local working area, up to two chunk widths in each direction. */
export function warmRemoteTerrain(x: number, z: number, radius = 0) {
  return prepare(x, z, radius, false);
}

/** Preserve sources for a confirmed scout or paid deployment even if the network changes. */
export function pinRemoteTerrain(x: number, z: number, radius = 0, room?: RoomOwner) {
  return prepare(x, z, radius, true, room);
}

/** Include future surface deposits. Live chunks already contribute measured mesh bounds. */
export function remoteObstacles(): GroundObstacle[] {
  const obstacles: GroundObstacle[] = [];
  const cache = session();
  if (!cache) return obstacles;
  for (const tile of cache.tiles.values()) {
    if (globalThis.window?.terrainManager?.loadedChunks?.has(tile.key)) continue;
    for (const node of cache.resources(tile)) {
      if (node.mined || node.loose || node.quantity <= 0) continue;
      const x = tile.x * size + node.x,
        z = tile.z * size + node.y;
      if (node.type === 'water' && samplePolarBiome({ x, z }).waterIce > 0.2) continue;
      const y = sampleGridHeightBilinear(tile.heights, resolution, size, node.x, node.y, 1);
      if (y === null) continue;
      // Allow for the rotated bounds of the spawners' quantity-scaled boulders and vents.
      obstacles.push({
        id: 'resource_' + node.nodeId,
        x,
        y,
        z,
        radius: 2.5 * surfaceResourceSize(node),
      });
    }
  }
  return obstacles;
}
