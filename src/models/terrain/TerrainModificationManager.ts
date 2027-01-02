import type { GradeLevel } from '@/models/building/BuildHeight';
import { worldPosition } from '@/models/machines/Spatial';
import { factoryFootprint } from '@/models/building/FactoryLayout';
import { type RoomOwner } from '@/services/shared/SharedActions';
import type { RecordTerrainChange } from '@/services/GameSaves';
import { structureUpgrade } from '@/models/building/StructureUpgrades';
import { planRadius } from '@/models/building/FloorPlan';
import { DOME } from '@/models/biology/Biosphere';
import { domeProfile } from '@/models/biology/DomeProfile';
import { minDomeSpacing, maxDomeSpacing } from '@/models/biology/DomeSpacing';
import { activeOreFrame, engineToOre } from './OreCoordinates';
import { isExcavatedSector, excavatedSectorGuard } from './ExcavationSupport';
import { useProductionStore } from '@/stores/productionStore';
import { brushRadius, shovelPlan, type EarthSample, type ShovelMode } from './ShovelBrush';
import {
  impactCrater,
  impactCraterHeight,
  type ImpactCrater,
} from '@/models/starship/ImpactCrater';
import { foundationContains, foundationRadius, rotationYaw } from '../building/FoundationFootprint';
import type { FlattenFootprint } from './TerrainEarthworks';
import { Mesh, VertexBuffer, Scene as BabylonScene } from '@babylonjs/core';
import { useBuildingStore } from '@/stores/buildingStore';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useTerrainStore, type TerrainEdits, VertexProperties } from '@/stores/terrainStore';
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

  /** Leave one vertex-spacing of support around placed structures so adjacent
   * scoops and placement blend skirts cannot undermine their foundations.
   */
  private protectedSurface(
    ignoreCenter?: { x: number; z: number; relocating?: string; joinedDomeHeight?: number },
    dig = false,
    brush?: {x: number; z: number; radius: number}
  ): (x: number, z: number) => false | 'excavation' | 'foundation' {
    const margin = this.chunkSize / (this.resolution - 1);
    const state = useProductionStore().data;
    const excavation = state.excavation;
    const origin = engineToOre({ x: 0, y: 0, z: 0 });
    const excavated = excavatedSectorGuard(excavation, activeOreFrame(), brush && {
      x: brush.x + origin.x, z: brush.z + origin.z, radius: brush.radius + margin,
    });
    const footprints = useBuildingStore()
      .placedBuildings.filter(
        (site) =>
          site.blueprintId !== 'hauler_01' &&
          site.id !== ignoreCenter?.relocating &&
          !(site.blueprintId === DOME && ignoreCenter?.joinedDomeHeight !== undefined &&
            Math.abs(site.position.y - ignoreCenter.joinedDomeHeight) <= 0.18 + 1e-8 &&
            Math.hypot(site.position.x - ignoreCenter.x, site.position.z - ignoreCenter.z) >= minDomeSpacing &&
            Math.hypot(site.position.x - ignoreCenter.x, site.position.z - ignoreCenter.z) <= maxDomeSpacing) &&
          (!ignoreCenter ||
            Math.hypot(site.position.x - ignoreCenter.x, site.position.z - ignoreCenter.z) > 0.001)
      )
      .map((site) => ({
        ...site.position,
        footprint: site.blueprintId === 'industrial_factory_01'
          ? factoryFootprint(state.units[site.id]?.expanded)
          : site.foundationFootprint,
        yaw: rotationYaw(site.rotation),
        radius:
          (dig && site.blueprintId === DOME
            ? domeProfile.radius
            : site.floorPlan
              ? planRadius(site.floorPlan)
              : (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2) *
                (structureUpgrade(site)?.width ?? 1)) + margin,
      }));
    return (x, z) => {
      if (
        ignoreCenter
          ? isExcavatedSector(
              excavation,
              x + origin.x,
              z + origin.z,
              margin,
              activeOreFrame(),
              true
            )
          : excavated(x + origin.x, z + origin.z, margin)
      )
        return 'excavation';
      const supported = footprints.some((site) =>
        site.footprint
          ? foundationContains(site.footprint, x - site.x, z - site.z, site.yaw, margin)
          : (x - site.x) ** 2 + (z - site.z) ** 2 <= site.radius ** 2
      );
      return supported ? 'foundation' : false;
    };
  }

  /** Quote a stroke against a snapshot. Recheck after the inventory write so
   * an unloaded chunk or a newly placed foundation cannot consume payment. */
  public planShovel(chunkId: string, point: { x: number; y: number; z: number }, mode: ShovelMode) {
    const quote = this.quoteShovel(chunkId, point, mode);
    return typeof quote === 'string' ? undefined : quote;
  }

  public quoteShovel(
    chunkId: string,
    point: { x: number; y: number; z: number },
    mode: ShovelMode
  ) {
    return this.quoteSurfaceEdit(chunkId, point, mode);
  }

  /** Plan an impact crater at an engine-space contact point. Applying it
   * requires a durable terrain receipt callback. The caller owns the crash
   * journal and must not retry after its receipt committed. Existing building
   * foundations and excavation sectors remain protected.
   */
  public quoteImpactCrater(
    chunkId: string,
    point: { x: number; y: number; z: number },
    contactSpeed: number
  ) {
    return this.quoteSurfaceEdit(chunkId, point, 'Dig', impactCrater(contactSpeed));
  }

  private quoteSurfaceEdit(
    chunkId: string,
    point: { x: number; y: number; z: number },
    mode: ShovelMode,
    crater?: ImpactCrater
  ) {
    if (![point.x, point.y, point.z].every(Number.isFinite)) throw Error('Invalid terrain point.');
    const primary = this.findChunkMesh(chunkId);
    if (!primary) return 'loading' as const;
    const [cx, cz] = chunkId.split('_').map(Number);
    const size = this.resolution - 1,
      spacing = this.chunkSize / size;
    const radius = crater ? crater.radius * 1.5 : brushRadius(mode);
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
    const protectedAt = this.protectedSurface(undefined, mode === 'Dig', {
      x: point.x, z: point.z, radius,
    });
    const obstruction = protectedAt(point.x, point.z);
    // Impacts can overlap protected structures. Keep their vertices intact
    // but still shape any unprotected part of the impact site.
    if (obstruction && !crater) return obstruction;
    type Copy = { id: string; mesh: Mesh; index: number; x: number; z: number };
    const grid = new Map<string, EarthSample & { copies: Copy[] }>();
    for (const { chunkX, chunkY, centerX, centerZ } of [
      { chunkX: cx, chunkY: cz, centerX: x0, centerZ: z0 },
      ...affected,
    ]) {
      const id = chunkX + '_' + chunkY;
      const mesh = this.findChunkMesh(id);
      const p = mesh?.getVerticesData(VertexBuffer.PositionKind);
      if (!mesh || !p || !mesh.getIndices()) return 'loading' as const;
      if (this.modificationLocks.get(id)) return 'busy' as const;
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
    const { edits, cost } = crater
      ? {
          edits: [...grid.values()]
            .map((v) => ({ v, delta: impactCraterHeight(v.distance, crater) }))
            .filter(({ delta }) => Math.abs(delta) > 1e-5),
          cost: 0,
        }
      : shovelPlan([...grid.values()], mode, point.y);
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
      changed: crater ? edits.some(({ delta }) => delta < 0) : !!edits.length,
      apply: async (recordChange?: RecordTerrainChange, room?: RoomOwner) => {
        if (crater && !recordChange) throw Error('Impact crater requires a durable receipt.');
        const blocked = this.protectedSurface(undefined, mode === 'Dig');
        const touched = new Map<string, { mesh: Mesh; patch: TerrainEdits }>();
        if (!edits.length || (!crater && blocked(point.x, point.z))) return false;
        for (const { v, delta } of edits)
          for (const { id, mesh, index, x, z } of v.copies) {
            const p = mesh.getVerticesData(VertexBuffer.PositionKind);
            if (
              !p ||
              mesh.isDisposed() ||
              this.findChunkMesh(id) !== mesh ||
              this.modificationLocks.get(id) ||
              this.pendingUpdates.get(id)?.size ||
              blocked(mesh.position.x + x * spacing, mesh.position.z + z * spacing) ||
              Math.abs(p[index * 3 + 1] + mesh.position.y - v.height) > 0.001
            )
              return false;
            let target = touched.get(id);
            if (!target) {
              const patch: TerrainEdits = {
                chunkId: WorldManager.persistenceKey(id),
                baseGrid: mesh.metadata?.terrainChunk?.getBaseGrid?.(),
                updates: [],
              };
              target = { mesh, patch };
              touched.set(id, target);
            }
            const expectedHeight = p[index * 3 + 1];
            target.patch.updates.push({
              x,
              y: z,
              expectedHeight,
              properties: { height: Math.fround(expectedHeight + delta) },
            });
          }

        // Paid strokes cannot enter the delayed cosmetic brush queue. Keep
        // meshes unchanged until all seam copies and the proof have committed.
        for (const id of touched.keys()) this.modificationLocks.set(id, true);
        try {
          await useTerrainStore().saveTerrainEdits(
            [...touched.values()].map(({ patch }) => patch),
            recordChange,
            room
          );
          for (const [id, { mesh, patch }] of touched) {
            if (mesh.isDisposed() || this.findChunkMesh(id) !== mesh) continue;
            if (!room) {
              const raw = mesh.getVerticesData(VertexBuffer.PositionKind);
              const indices = mesh.getIndices();
              if (!raw || !indices) continue;
              const positions = raw instanceof Float32Array ? raw : new Float32Array(raw);
              for (const { x, y, properties } of patch.updates)
                if (properties.height !== undefined)
                  positions[(y * this.resolution + x) * 3 + 1] = properties.height;
              this.publishMesh(mesh, positions, indices);
            }
            mesh.metadata?.terrainChunk?.paintSplatAtLocal?.(
              point.x - mesh.position.x,
              point.z - mesh.position.z,
              radius,
              'dug',
              0.65,
              'add',
              room
            );
          }
          return true;
        } finally {
          for (const id of touched.keys()) this.modificationLocks.delete(id);
        }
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
    footprint?: FlattenFootprint,
    relocating?: string,
    preserveJoinedDomeSupport = false
  ): EarthworksPlan {
    return this.buildMultiChunkFlattenPlan(
      chunkId,
      engineX,
      engineZ,
      targetHeight,
      innerRadius,
      blendRadius,
      footprint,
      relocating,
      preserveJoinedDomeSupport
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
    footprint?: FlattenFootprint,
    room?: RoomOwner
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
      // Flush unrelated brush work independently. Only the new pad deltas
      // belong to this placement's room command.
      if (this.pendingUpdates.get(targetChunkId)?.size)
        this.processBatchUpdate(targetChunkId);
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
        // A support plane must retain even sub-centimetre corrections.
        const point = worldPosition({ position: { x: engineX, y: targetHeight, z: engineZ } }, WorldManager.getSpatialOrigin());
        const grade: GradeLevel | undefined = targetChunkId === chunkId ? {
          id: point.x.toFixed(8) + ':' + point.z.toFixed(8), point,
          radius: footprint ? foundationRadius(footprint.footprint) : innerRadius,
        } : undefined;
        this.processBatchUpdate(targetChunkId, 1e-6, room, grade, true);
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
                targetMesh.metadata.terrainChunk.paintSplatAtLocal(
                  x,
                  z,
                  0.7,
                  'dug',
                  0.85,
                  'add',
                  room
                );
            }
        } else
          targetMesh.metadata.terrainChunk.paintSplatAtLocal(
            engineX - targetMesh.position.x,
            engineZ - targetMesh.position.z,
            innerRadius,
            'dug',
            0.85,
            'add',
            room
          );
      }
    }

    if (!room) this.flush();
    return combinedPlan;
  }

  private buildMultiChunkFlattenPlan(
    chunkId: string,
    engineX: number,
    engineZ: number,
    targetHeight: number,
    innerRadius: number,
    blendRadius: number,
    footprint?: FlattenFootprint,
    relocating?: string,
    preserveJoinedDomeSupport = false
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

    let blocked: EarthworksPlan['blocked'];
    const primaryMesh = this.findChunkMesh(chunkId);
    if (!primaryMesh) {
      return { combinedPlan: { ...emptyPlan, blocked: 'loading' }, chunkPlans: [] };
    }

    const [chunkX, chunkY] = chunkId.split('_').map(Number);
    if (isNaN(chunkX) || isNaN(chunkY)) {
      return { combinedPlan: { ...emptyPlan, blocked: 'loading' }, chunkPlans: [] };
    }

    const localX = engineX - primaryMesh.position.x;
    const localZ = engineZ - primaryMesh.position.z;
    const spacing = this.chunkSize / (this.resolution - 1);
    const vertexX = Math.round(localX / spacing);
    const vertexZ = Math.round(localZ / spacing);
    const boundsRadius = Math.max(
      blendRadius,
      footprint ? foundationRadius(footprint.footprint) + Math.max(0, blendRadius - innerRadius) : 0
    ) + spacing * Math.SQRT2;
    const radiusVertices = Math.max(1, Math.ceil(boundsRadius / spacing));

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
      } else blocked = 'loading';
    }

    // While quoting a move the original structure still occupies its old footprint.
    // At commit it has vacated that ground. Charge for the same vertices in both passes.
    const protectedSurface = this.protectedSurface({ x: engineX, z: engineZ, relocating });
    // Living domes intentionally share existing support; preserve its vertices.
    // Position validation separately checks health, airlocks, grade and seam angles.
    const blockingSurface = preserveJoinedDomeSupport
      ? this.protectedSurface({ x: engineX, z: engineZ, relocating, joinedDomeHeight: targetHeight })
      : protectedSurface;
    const maxIdx = this.resolution - 1;
    const seenGlobalVertices = new Set<string>();
    const combinedVertexDeltas: FlattenVertexDelta[] = [];
    const chunkPlans: Array<{ chunkId: string; mesh: Mesh; plan: EarthworksPlan }> = [];
    let totalFill = 0;
    let totalCut = 0;

    for (const candidate of candidates) {
      const positions = candidate.mesh.getVerticesData(VertexBuffer.PositionKind);
      if (!positions || candidate.mesh.metadata?.terrainChunk?.isFullyReady?.() === false) {
        blocked = 'loading';
        continue;
      }

      const plan = computeFlattenPlan({
        positions,
        resolution: this.resolution,
        chunkSize: this.chunkSize,
        centerLocalX: engineX - candidate.mesh.position.x,
        centerLocalZ: engineZ - candidate.mesh.position.z,
        targetHeight: targetHeight - candidate.mesh.position.y,
        innerRadius,
        blendRadius,
        footprint,
        // Include the diagonal corners of the surrounding grid-cell ring.
        supportMargin: spacing * Math.SQRT2,
      });

      plan.vertexDeltas = plan.vertexDeltas.filter((delta) => {
        const x = positions[delta.vertexIndex * 3] + candidate.mesh.position.x;
        const z = positions[delta.vertexIndex * 3 + 2] + candidate.mesh.position.z;
        const protectedAt = protectedSurface(x, z);
        if (!protectedAt) return true;
        const inSupport = footprint
          ? foundationContains(footprint.footprint, x - engineX, z - engineZ, footprint.yaw, spacing * Math.SQRT2)
          : Math.hypot(x - engineX, z - engineZ) <= innerRadius + spacing * Math.SQRT2;
        const blockingAt = blockingSurface(x, z);
        if (inSupport && Math.abs(delta.delta) > 1e-6 && blockingAt) blocked ??= blockingAt;
        return false;
      });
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
        blocked,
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
  private processBatchUpdate(
    chunkId: string,
    threshold = 0.05,
    room?: RoomOwner,
    grade?: GradeLevel,
    grading = false
  ): void {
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
      const indices =
        (mesh.metadata?.volumeSourceIndices as number[] | undefined) ?? mesh.getIndices();

      if (!rawPositions || !rawPositions.length || !indices) {
        this.isProcessing = false;
        this.modificationLocks.set(chunkId, false);
        return;
      }

      const positions =
        !room && rawPositions instanceof Float32Array
          ? rawPositions
          : new Float32Array(rawPositions);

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
            activeOreFrame(), grading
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
        void terrainStore
          .updateVerticesBatch(WorldManager.persistenceKey(chunkId), batchStoreUpdates, base, room, grade)
          .catch((error) => {
            console.error(`Failed to persist terrain vertex updates for chunk ${chunkId}:`, error);
          });
      }

      if (!room) this.publishMesh(mesh, positions, indices);
      this.pendingUpdates.set(chunkId, new Map());
    } catch (error) {
      console.error(`Error updating terrain chunk ${chunkId}:`, error);
    } finally {
      // Unlock the chunk
      this.isProcessing = false;
      this.modificationLocks.set(chunkId, false);
    }
  }

  private publishMesh(mesh: Mesh, positions: Float32Array, indices: ArrayLike<number>) {
    const chunk: TerrainChunk | undefined = mesh.metadata?.terrainChunk;
    if (chunk) {
      chunk.commitStitchedPositions(positions);
      window.terrainManager?.syncChunkNormals([chunk]);
    } else {
      // Also support terrain meshes without a chunk owner (e.g. imported/test grids).
      syncSkirtVertexHeights(positions, this.resolution);
      mesh.updateVerticesData(VertexBuffer.PositionKind, positions, false, false);
      const normals = computeTerrainSurfaceNormals(positions, Array.from(indices), this.resolution);
      mesh.updateVerticesData(VertexBuffer.NormalKind, normals, false, false);
      mesh.refreshBoundingInfo();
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
  }
}
