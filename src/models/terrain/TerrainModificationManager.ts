import { withBulkTerrainBarrier } from './TerrainWriteBarrier';
import { planRadius } from '@/models/building/FloorPlan';
import { DOME } from '@/models/biology/Biosphere';
import { domeProfile } from '@/models/biology/DomeProfile';
import { activeOreFrame, engineToOre } from './OreCoordinates';
import { isExcavatedSector } from './ExcavationSupport';
import { useProductionStore } from '@/stores/productionStore';
import { brushRadius, shovelPlan, type EarthSample, type ShovelMode } from './ShovelBrush';
import { foundationContains, rotationYaw } from '../building/FoundationFootprint';
import type { FlattenFootprint } from './TerrainEarthworks';
import { Mesh, VertexBuffer, Scene as BabylonScene } from '@babylonjs/core';
import { useBuildingStore } from '@/stores/buildingStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useTerrainStore, VertexProperties } from '@/stores/terrainStore';
import WorldManager from './WorldManager';
import { computeTerrainSurfaceNormals } from './TerrainNormals';
import { syncSkirtVertexHeights } from './HeightmapParser';
import type TerrainChunk from './TerrainChunk';
import { computeBrushSamples, getAffectedNeighborChunks } from './TerrainBrush';
import {
  computeFlattenPlan,
  computeRegolithBalance,
  EarthworksPlan,
  FlattenVertexDelta,
} from './TerrainEarthworks';

/**
 * Singleton class that handles all terrain modifications in one place
 * to prevent conflicts and ensure consistency
 */
export default class TerrainModificationManager {
  private static instance: TerrainModificationManager;
  private scene: BabylonScene | null = null;
  // --- REMOVED terrainStore class property ---

  // Track pending updates by chunk to batch efficiently
  private pendingUpdates: Map<string, Map<number, number[]>> = new Map();
  private updateTimers: Map<string, number> = new Map();

  // Lock for preventing concurrent modifications
  private modificationLocks: Map<string, boolean> = new Map();

  // Performance optimization flags
  private isProcessing = false;
  private batchTimeoutMs = 50; // Increased to reduce update frequency

  // Cross-chunk handling for boundary modifications (aligned with WorldManager.chunkSize)
  private chunkSize = WorldManager.chunkSize;
  private resolution = 128; // Standard resolution

  private constructor() {
    // Private constructor to enforce singleton
  }

  public static getInstance(): TerrainModificationManager {
    if (!TerrainModificationManager.instance) {
      TerrainModificationManager.instance = new TerrainModificationManager();
    }
    return TerrainModificationManager.instance;
  }

  /**
   * Initialize with the game scene
   */
  public setScene(scene: BabylonScene): void {
    this.scene = scene;
  }
  /** New bulk work uses existing support rules, without the legacy planner's paid re-plan path. */
  public bulkProtection(): (x: number, z: number) => boolean {
    return this.protectedSurface(undefined, true, true);
  }
  public async withBulkLocks<T>(
    ids: readonly string[],
    operation: () => Promise<T>,
    writerIds: readonly string[] = ids
  ): Promise<T> {
    if (
      this.isProcessing ||
      ids.some(
        (id) =>
          this.modificationLocks.get(id) ||
          this.pendingUpdates.get(id)?.size ||
          this.updateTimers.has(id) ||
          !this.findChunkMesh(id)
      )
    )
      throw Error('Terrain work is still loading or another edit is pending.');
    for (const id of ids) this.modificationLocks.set(id, true);
    try {
      return await withBulkTerrainBarrier(writerIds, operation);
    } finally {
      for (const id of ids) this.modificationLocks.set(id, false);
    }
  }

  /** Leave one vertex-spacing of support around placed structures so adjacent
   * scoops and placement blend skirts cannot undermine their foundations.
   */
  private protectedSurface(
    ignoreCenter?: { x: number; z: number },
    dig = false,
    useGlobalAnchors = false
  ): (x: number, z: number) => boolean {
    const margin = this.chunkSize / (this.resolution - 1);
    const excavation = useProductionStore().data.excavation;
    const origin = engineToOre({ x: 0, y: 0, z: 0 });
    const footprints = useBuildingStore()
      .placedBuildings.filter(
        (site) =>
          site.blueprintId !== 'hauler_01' &&
          (!ignoreCenter ||
            Math.hypot(site.position.x - ignoreCenter.x, site.position.z - ignoreCenter.z) > 0.001)
      )
      .map((site) => ({
        ...(useGlobalAnchors && site.globalPosition
          ? {
              x: site.globalPosition.x - WorldManager.getGlobalPlayerPosition().x,
              y: site.globalPosition.y,
              z: site.globalPosition.z - WorldManager.getGlobalPlayerPosition().z,
            }
          : site.position),
        footprint: site.foundationFootprint,
        yaw: rotationYaw(site.rotation),
        radius:
          (dig && site.blueprintId === DOME
            ? domeProfile.radius
            : site.floorPlan
              ? planRadius(site.floorPlan)
              : (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2)) + margin,
      }));
    return (x, z) =>
      isExcavatedSector(excavation, x + origin.x, z + origin.z, margin, activeOreFrame()) ||
      footprints.some((site) =>
        site.footprint
          ? foundationContains(site.footprint, x - site.x, z - site.z, site.yaw, margin)
          : (x - site.x) ** 2 + (z - site.z) ** 2 <= site.radius ** 2
      );
  }

  /** Quote a stroke against a snapshot. Recheck after the inventory write so
   * an unloaded chunk or a newly placed foundation cannot consume payment. */
  public planShovel(chunkId: string, point: { x: number; y: number; z: number }, mode: ShovelMode) {
    const primary = this.findChunkMesh(chunkId);
    if (!primary) return;
    const [cx, cz] = chunkId.split('_').map(Number);
    const size = this.resolution - 1,
      spacing = this.chunkSize / size;
    const radius = brushRadius(mode);
    const x0 = (point.x - primary.position.x) / spacing;
    const z0 = (point.z - primary.position.z) / spacing;
    const affected = getAffectedNeighborChunks({
      chunkX: cx,
      chunkY: cz,
      centerX: x0,
      centerZ: z0,
      radiusInVertices: radius / spacing,
      resolution: this.resolution,
    });
    const protectedAt = this.protectedSurface(undefined, mode === 'Dig');
    if (protectedAt(point.x, point.z)) return;
    type Copy = { id: string; mesh: Mesh; index: number; x: number; z: number };
    const grid = new Map<string, EarthSample & { copies: Copy[] }>();
    for (const { chunkX, chunkY, centerX, centerZ } of [
      { chunkX: cx, chunkY: cz, centerX: x0, centerZ: z0 },
      ...affected,
    ]) {
      const id = chunkX + '_' + chunkY;
      const mesh = this.findChunkMesh(id);
      const p = mesh?.getVerticesData(VertexBuffer.PositionKind);
      if (!mesh || !p || !mesh.getIndices() || this.modificationLocks.get(id)) return;
      const r = radius / spacing;
      for (let z = Math.max(0, Math.ceil(centerZ - r)); z <= Math.min(size, centerZ + r); z++) {
        for (let x = Math.max(0, Math.ceil(centerX - r)); x <= Math.min(size, centerX + r); x++) {
          const distance = Math.hypot(x - centerX, z - centerZ) * spacing;
          if (
            distance >= radius ||
            protectedAt(mesh.position.x + x * spacing, mesh.position.z + z * spacing)
          )
            continue;
          const index = z * this.resolution + x;
          const gx = chunkX * size + x,
            gz = chunkY * size + z,
            key = gx + ',' + gz;
          const v = grid.get(key) ?? {
            x: gx,
            z: gz,
            height: p[index * 3 + 1] + mesh.position.y,
            distance,
            copies: [] as Copy[],
          };
          v.copies.push({ id, mesh, index, x, z });
          grid.set(key, v);
        }
      }
    }
    const { edits, cost } = shovelPlan([...grid.values()], mode, point.y);
    // Physical samples are unique even at chunk seams. Count the lowered
    // portion only, never the raised lip or protected vertices.
    const lowered =
      mode === 'Dig' && useProductionStore().data.biology
        ? edits
            .filter(({ delta }) => delta < 0)
            .map(({ v, delta }) => {
              const { mesh, x, z } = v.copies[0];
              const center = engineToOre({
                x: mesh.position.x + x * spacing,
                y: v.height,
                z: mesh.position.z + z * spacing,
              });
              return { center, depth: -delta, area: spacing * spacing };
            })
        : [];
    return {
      cost,
      lowered,
      changed: !!edits.length,
      apply: () => {
        const blocked = this.protectedSurface(undefined, mode === 'Dig');
        const touched = new Map<string, Mesh>();
        if (!edits.length || blocked(point.x, point.z)) return false;
        for (const { v } of edits)
          for (const { id, mesh, index, x, z } of v.copies) {
            const p = mesh.getVerticesData(VertexBuffer.PositionKind);
            if (
              !p ||
              mesh.isDisposed() ||
              this.findChunkMesh(id) !== mesh ||
              this.modificationLocks.get(id) ||
              this.pendingUpdates.get(id)?.has(index) ||
              blocked(mesh.position.x + x * spacing, mesh.position.z + z * spacing) ||
              Math.abs(p[index * 3 + 1] + mesh.position.y - v.height) > 0.001
            )
              return false;
            touched.set(id, mesh);
          }
        for (const { v, delta } of edits)
          for (const { id, index, x, z } of v.copies) {
            if (!this.pendingUpdates.has(id)) this.pendingUpdates.set(id, new Map());
            this.pendingUpdates.get(id)!.set(index, [x, z, delta]);
          }
        for (const [id, mesh] of touched) {
          this.processBatchUpdate(id, 0.0001);
          mesh.metadata?.terrainChunk?.paintSplatAtLocal?.(
            point.x - mesh.position.x,
            point.z - mesh.position.z,
            radius,
            'dug',
            0.65
          );
        }
        return true;
      },
    };
  }

  /**
   * Modify terrain at a specific point in a chunk
   * This is the main public API for terrain modification
   */
  public modifyTerrainAtPoint(
    chunkId: string,
    engineX: number,
    engineZ: number,
    radius: number,
    heightDelta: number,
    paintChannel?: 'moss' | 'dug'
  ): boolean {
    // Ensure scene reference is up to date even if initialized before GameScene
    if (!this.scene && globalThis.scene) {
      this.scene = globalThis.scene;
    }

    // Find the mesh for this chunk
    const mesh = this.findChunkMesh(chunkId);
    if (!mesh) return false;

    const [chunkX, chunkY] = chunkId.split('_').map(Number);
    if (isNaN(chunkX) || isNaN(chunkY)) return false;

    // Convert engine-space hit position to local chunk position directly via mesh.position
    // (immune to floating-origin shifts between engine space and global space)
    const localX = engineX - mesh.position.x;
    const localZ = engineZ - mesh.position.z;

    // Convert to vertex grid coordinates
    const spacing = this.chunkSize / (this.resolution - 1);
    const vertexX = Math.round(localX / spacing);
    const vertexZ = Math.round(localZ / spacing);

    // Calculate radius in vertex space
    const radiusVertices = Math.max(1, Math.ceil(radius / spacing));

    // Modify the primary chunk geometry
    let applied = this.modifyTerrainInRadius(
      chunkId,
      radiusVertices,
      vertexX,
      vertexZ,
      heightDelta
    );

    // Dynamically paint the chunk splat map (dug regolith when excavating, or explicit channel)
    const activeChannel = paintChannel ?? (heightDelta < 0 ? 'dug' : undefined);
    if (applied && activeChannel && mesh.metadata?.terrainChunk?.paintSplatAtLocal) {
      mesh.metadata.terrainChunk.paintSplatAtLocal(
        localX,
        localZ,
        radius * 1.25,
        activeChannel,
        0.85
      );
    }

    // Handle neighbor chunks if needed so seams stay watertight
    const neighbors = getAffectedNeighborChunks({
      chunkX,
      chunkY,
      centerX: vertexX,
      centerZ: vertexZ,
      radiusInVertices: radiusVertices,
      resolution: this.resolution,
    });
    for (const neighbor of neighbors) {
      const neighborChunkId = `${neighbor.chunkX}_${neighbor.chunkY}`;
      const changed = this.modifyTerrainInRadius(
        neighborChunkId,
        radiusVertices,
        neighbor.centerX,
        neighbor.centerZ,
        heightDelta
      );
      applied ||= changed;
      if (changed && activeChannel) {
        const neighborMesh = this.findChunkMesh(neighborChunkId);
        if (neighborMesh?.metadata?.terrainChunk?.paintSplatAtLocal) {
          neighborMesh.metadata.terrainChunk.paintSplatAtLocal(
            engineX - neighborMesh.position.x,
            engineZ - neighborMesh.position.z,
            radius * 1.25,
            activeChannel,
            0.85
          );
        }
      }
    }
    return applied;
  }

  /**
   * Dynamically paint terrain splat map (e.g. moss or dug soil) without modifying elevation.
   */
  public paintTerrainAtPoint(
    chunkId: string,
    engineX: number,
    engineZ: number,
    radius: number,
    channel: 'moss' | 'dug',
    strengthDelta = 0.8
  ): void {
    if (!this.scene && globalThis.scene) {
      this.scene = globalThis.scene;
    }
    const mesh = this.findChunkMesh(chunkId);
    if (!mesh?.metadata?.terrainChunk?.paintSplatAtLocal) return;

    const localX = engineX - mesh.position.x;
    const localZ = engineZ - mesh.position.z;
    mesh.metadata.terrainChunk.paintSplatAtLocal(localX, localZ, radius, channel, strengthDelta);
  }

  /**
   * Preview flattening cut/fill volumes and Regolith cost/yield across the primary chunk
   * and any overlapping neighbor chunks WITHOUT mutating any meshes.
   */
  public previewFlattenAtPoint(
    chunkId: string,
    engineX: number,
    engineZ: number,
    targetHeight: number,
    innerRadius: number,
    blendRadius: number,
    footprint?: FlattenFootprint
  ): EarthworksPlan {
    return this.buildMultiChunkFlattenPlan(
      chunkId,
      engineX,
      engineZ,
      targetHeight,
      innerRadius,
      blendRadius,
      footprint
    ).combinedPlan;
  }

  /**
   * Flatten terrain around a point across the primary chunk and any overlapping neighbor chunks,
   * paint the inner pad with the 'dug' splat channel, and flush immediately.
   */
  public flattenTerrainAtPoint(
    chunkId: string,
    engineX: number,
    engineZ: number,
    targetHeight: number,
    innerRadius: number,
    blendRadius: number,
    footprint?: FlattenFootprint
  ): EarthworksPlan {
    const { combinedPlan, chunkPlans } = this.buildMultiChunkFlattenPlan(
      chunkId,
      engineX,
      engineZ,
      targetHeight,
      innerRadius,
      blendRadius,
      footprint
    );

    for (const { chunkId: targetChunkId, mesh: targetMesh, plan } of chunkPlans) {
      if (plan.vertexDeltas.length > 0 && !this.modificationLocks.get(targetChunkId)) {
        let chunkUpdates = this.pendingUpdates.get(targetChunkId);
        if (!chunkUpdates) {
          chunkUpdates = new Map<number, number[]>();
          this.pendingUpdates.set(targetChunkId, chunkUpdates);
        }
        for (const d of plan.vertexDeltas) {
          const currentDelta = chunkUpdates.get(d.vertexIndex) || [d.x, d.z, 0];
          currentDelta[2] += d.delta;
          chunkUpdates.set(d.vertexIndex, currentDelta);
        }
      }

      if (innerRadius > 0 && targetMesh.metadata?.terrainChunk?.paintSplatAtLocal) {
        if (footprint) {
          const positions = targetMesh.getVerticesData(VertexBuffer.PositionKind);
          if (positions)
            for (let i = 0; i < positions.length; i += 3) {
              const x = positions[i],
                z = positions[i + 2];
              if (
                foundationContains(
                  footprint.footprint,
                  x + targetMesh.position.x - engineX,
                  z + targetMesh.position.z - engineZ,
                  footprint.yaw,
                  -0.5
                )
              )
                targetMesh.metadata.terrainChunk.paintSplatAtLocal(x, z, 0.7, 'dug', 0.85);
            }
        } else
          targetMesh.metadata.terrainChunk.paintSplatAtLocal(
            engineX - targetMesh.position.x,
            engineZ - targetMesh.position.z,
            innerRadius,
            'dug',
            0.85
          );
      }
    }

    this.flush();
    return combinedPlan;
  }

  private buildMultiChunkFlattenPlan(
    chunkId: string,
    engineX: number,
    engineZ: number,
    targetHeight: number,
    innerRadius: number,
    blendRadius: number,
    footprint?: FlattenFootprint
  ): {
    combinedPlan: EarthworksPlan;
    chunkPlans: Array<{ chunkId: string; mesh: Mesh; plan: EarthworksPlan }>;
  } {
    const emptyPlan: EarthworksPlan = {
      targetHeight,
      fillVolume: 0,
      cutVolume: 0,
      netVolume: 0,
      regolithNeeded: 0,
      regolithYield: 0,
      vertexDeltas: [],
    };

    if (!this.scene && globalThis.scene) {
      this.scene = globalThis.scene;
    }

    const primaryMesh = this.findChunkMesh(chunkId);
    if (!primaryMesh) {
      return { combinedPlan: emptyPlan, chunkPlans: [] };
    }

    const [chunkX, chunkY] = chunkId.split('_').map(Number);
    if (isNaN(chunkX) || isNaN(chunkY)) {
      return { combinedPlan: emptyPlan, chunkPlans: [] };
    }

    const localX = engineX - primaryMesh.position.x;
    const localZ = engineZ - primaryMesh.position.z;
    const spacing = this.chunkSize / (this.resolution - 1);
    const vertexX = Math.round(localX / spacing);
    const vertexZ = Math.round(localZ / spacing);
    const radiusVertices = Math.max(1, Math.ceil(blendRadius / spacing));

    const candidates: Array<{ chunkId: string; chunkX: number; chunkY: number; mesh: Mesh }> = [
      { chunkId, chunkX, chunkY, mesh: primaryMesh },
    ];

    const neighbors = getAffectedNeighborChunks({
      chunkX,
      chunkY,
      centerX: vertexX,
      centerZ: vertexZ,
      radiusInVertices: radiusVertices,
      resolution: this.resolution,
    });
    for (const neighbor of neighbors) {
      const neighborChunkId = `${neighbor.chunkX}_${neighbor.chunkY}`;
      const neighborMesh = this.findChunkMesh(neighborChunkId);
      if (neighborMesh) {
        candidates.push({
          chunkId: neighborChunkId,
          chunkX: neighbor.chunkX,
          chunkY: neighbor.chunkY,
          mesh: neighborMesh,
        });
      }
    }

    const protectedSurface = this.protectedSurface({ x: engineX, z: engineZ });
    const maxIdx = this.resolution - 1;
    const seenGlobalVertices = new Set<string>();
    const combinedVertexDeltas: FlattenVertexDelta[] = [];
    const chunkPlans: Array<{ chunkId: string; mesh: Mesh; plan: EarthworksPlan }> = [];
    let totalFill = 0;
    let totalCut = 0;

    for (const candidate of candidates) {
      const positions = candidate.mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!positions) continue;

      const plan = computeFlattenPlan({
        positions,
        resolution: this.resolution,
        chunkSize: this.chunkSize,
        centerLocalX: engineX - candidate.mesh.position.x,
        centerLocalZ: engineZ - candidate.mesh.position.z,
        targetHeight,
        innerRadius,
        blendRadius,
        footprint,
      });

      plan.vertexDeltas = plan.vertexDeltas.filter(
        (delta) =>
          !protectedSurface(
            positions[delta.vertexIndex * 3] + candidate.mesh.position.x,
            positions[delta.vertexIndex * 3 + 2] + candidate.mesh.position.z
          )
      );
      plan.fillVolume = plan.vertexDeltas.reduce((n, d) => n + Math.max(0, d.delta), 0);
      plan.cutVolume = plan.vertexDeltas.reduce((n, d) => n + Math.max(0, -d.delta), 0);
      Object.assign(plan, computeRegolithBalance(plan.fillVolume, plan.cutVolume));
      chunkPlans.push({ chunkId: candidate.chunkId, mesh: candidate.mesh, plan });

      for (const d of plan.vertexDeltas) {
        const globalKey = `${candidate.chunkX * maxIdx + d.x}_${candidate.chunkY * maxIdx + d.z}`;
        if (seenGlobalVertices.has(globalKey)) continue;
        seenGlobalVertices.add(globalKey);

        if (d.delta > 0) {
          totalFill += d.delta;
        } else {
          totalCut += -d.delta;
        }
        combinedVertexDeltas.push(d);
      }
    }

    const { netVolume, regolithNeeded, regolithYield } = computeRegolithBalance(
      totalFill,
      totalCut
    );

    return {
      combinedPlan: {
        targetHeight,
        fillVolume: totalFill,
        cutVolume: totalCut,
        netVolume,
        regolithNeeded,
        regolithYield,
        vertexDeltas: combinedVertexDeltas,
      },
      chunkPlans,
    };
  }

  /**
   * Modify terrain in a radius around a center point
   * Creates smooth transitions using distance-based falloff
   */
  public modifyTerrainInRadius(
    chunkId: string,
    radiusInVertices: number,
    centerX: number,
    centerZ: number,
    heightDelta: number
  ): boolean {
    if (this.modificationLocks.get(chunkId)) return false;
    const mesh = this.findChunkMesh(chunkId);
    if (!mesh) return false;
    const positions = mesh.getVerticesData('position');
    if (!positions) return false;
    let changed = false;

    // Create or get the map for this chunk's pending updates
    let chunkUpdates = this.pendingUpdates.get(chunkId);
    if (!chunkUpdates) {
      chunkUpdates = new Map<number, number[]>();
      this.pendingUpdates.set(chunkId, chunkUpdates);
    }

    const [chunkX, chunkY] = chunkId.split('_').map(Number);
    const samples = computeBrushSamples({
      chunkX,
      chunkY,
      centerX,
      centerZ,
      radiusInVertices,
      resolution: this.resolution,
      heightDelta,
    });

    const protectedSurface = this.protectedSurface();
    for (const sample of samples) {
      if (
        protectedSurface(
          positions[sample.vertexIndex * 3] + mesh.position.x,
          positions[sample.vertexIndex * 3 + 2] + mesh.position.z
        )
      )
        continue;
      changed = true;
      const currentDelta = chunkUpdates.get(sample.vertexIndex) || [sample.x, sample.z, 0];
      currentDelta[2] += sample.delta;
      chunkUpdates.set(sample.vertexIndex, currentDelta);
    }

    // Schedule batch update if not already scheduled
    this.scheduleBatchUpdate(chunkId);
    return changed;
  }

  /**
   * Schedule a batch update for a chunk after a short delay
   * This allows multiple modifications to be batched together
   */
  private scheduleBatchUpdate(chunkId: string): void {
    // Clear existing timer if any
    if (this.updateTimers.has(chunkId)) {
      window.clearTimeout(this.updateTimers.get(chunkId));
    }

    // Set new timer
    const timerId = window.setTimeout(() => {
      this.processBatchUpdate(chunkId);
      this.updateTimers.delete(chunkId);
    }, this.batchTimeoutMs);

    this.updateTimers.set(chunkId, timerId);
  }

  /**
   * Process all pending updates for a chunk in a single batch
   */
  private processBatchUpdate(chunkId: string, threshold = 0.05): void {
    // --- ADDED Store Access Here ---
    const terrainStore = useTerrainStore();
    // --- END ADD ---

    if (this.isProcessing) {
      // Re-schedule for later if currently processing
      this.scheduleBatchUpdate(chunkId);
      return;
    }

    const mesh = this.findChunkMesh(chunkId);
    if (!mesh) return;

    const updates = this.pendingUpdates.get(chunkId);
    if (!updates || updates.size === 0) return;

    // Lock this chunk during processing
    this.isProcessing = true;
    this.modificationLocks.set(chunkId, true);

    try {
      const rawPositions = mesh.getVerticesData(VertexBuffer.PositionKind);
      const indices = mesh.getIndices();

      if (!rawPositions || !rawPositions.length || !indices) {
        this.isProcessing = false;
        this.modificationLocks.set(chunkId, false);
        return;
      }

      const positions =
        rawPositions instanceof Float32Array ? rawPositions : new Float32Array(rawPositions);

      // A durable excavation may have replaced this sector while a native brush
      // waited in the batch queue. Recheck before mutating its immutable source.
      const excavation = useProductionStore().data.excavation;
      const origin = engineToOre({ x: 0, y: 0, z: 0 });
      const guard = this.chunkSize / (this.resolution - 1);
      const significantUpdates = Array.from(updates.entries()).filter(
        ([vertexIndex, [, , delta]]) =>
          Math.abs(delta) >= threshold &&
          !isExcavatedSector(
            excavation,
            positions[vertexIndex * 3] + mesh.position.x + origin.x,
            positions[vertexIndex * 3 + 2] + mesh.position.z + origin.z,
            guard,
            activeOreFrame()
          )
      );

      if (significantUpdates.length === 0) {
        this.pendingUpdates.set(chunkId, new Map());
        this.isProcessing = false;
        this.modificationLocks.set(chunkId, false);
        return;
      }

      const batchStoreUpdates: Array<{
        x: number;
        y: number;
        properties: Partial<VertexProperties>;
      }> = [];

      // Apply all updates in one batch in-place on the typed array
      for (const [vertexIndex, [x, z, delta]] of significantUpdates) {
        const posIndex = vertexIndex * 3 + 1;
        if (posIndex < 0 || posIndex >= positions.length) continue;

        positions[posIndex] += delta;
        batchStoreUpdates.push({
          x,
          y: z,
          properties: { height: positions[posIndex] },
        });
      }

      // Persist all vertex changes in a single IndexedDB transaction
      if (batchStoreUpdates.length > 0) {
        const base = mesh.metadata?.terrainChunk?.getBaseGrid?.();
        void terrainStore.updateVerticesBatch(chunkId, batchStoreUpdates, base).catch((error) => {
          console.error(`Failed to persist terrain vertex updates for chunk ${chunkId}:`, error);
        });
      }

      const chunk: TerrainChunk | undefined = mesh.metadata?.terrainChunk;
      if (chunk) {
        chunk.commitStitchedPositions(positions);
        window.terrainManager?.syncChunkNormals([chunk]);
      } else {
        // Also support terrain meshes without a chunk owner (e.g. imported/test grids).
        syncSkirtVertexHeights(positions, this.resolution);
        mesh.updateVerticesData(VertexBuffer.PositionKind, positions, false, false);
        const normals = computeTerrainSurfaceNormals(
          positions,
          Array.from(indices),
          this.resolution
        );
        mesh.updateVerticesData(VertexBuffer.NormalKind, normals, false, false);
        mesh.refreshBoundingInfo();
      }
      this.pendingUpdates.set(chunkId, new Map());
    } catch (error) {
      console.error(`Error updating terrain chunk ${chunkId}:`, error);
    } finally {
      // Unlock the chunk
      this.isProcessing = false;
      this.modificationLocks.set(chunkId, false);
    }
  }

  /**
   * Find a terrain chunk mesh by its ID
   */
  private findChunkMesh(chunkId: string): Mesh | null {
    if (!this.scene) return null;

    // Try to find the mesh directly
    const mesh = this.scene.getMeshByName(`terrain_chunk_${chunkId}`);
    if (mesh && mesh instanceof Mesh) {
      return mesh;
    }

    // Alternative search by parsing chunkId
    const [chunkX, chunkY] = chunkId.split('_').map(Number);
    if (isNaN(chunkX) || isNaN(chunkY)) return null;

    const altMesh = this.scene.getMeshByName(`terrain_chunk_${chunkX}_${chunkY}`);
    if (altMesh && altMesh instanceof Mesh) {
      return altMesh;
    }

    return null;
  }

  /**
   * Process any remaining updates and clean up
   */
  public flush(): void {
    // Process any remaining updates
    for (const chunkId of this.pendingUpdates.keys()) {
      if (this.pendingUpdates.get(chunkId)?.size) {
        this.processBatchUpdate(chunkId);
      }
    }

    // Clear all timers
    for (const timerId of this.updateTimers.values()) {
      window.clearTimeout(timerId);
    }

    this.updateTimers.clear();
    this.modificationLocks.clear();
  }
}
