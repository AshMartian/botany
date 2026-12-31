import { terrCWorkSite } from '@/models/machines/TerrCLocal';
import { quarryAtWorkface } from './QuarryView';
import { quarryWorkKey, quarryWorkStrokes } from '@/models/terrain/QuarryPlan';
import { quarryReserve } from '@/models/terrain/QuarryReserve';
import { oreGeographicPoint } from '@/models/terrain/OreCoordinates';
import { excavationNeighborhood, neighborhoodState } from '@/models/terrain/ExcavationNeighborhood';
import { computeExcavation } from '@/models/terrain/ExcavationCompute';
import { ExcavationJobs, ExcavationPending } from './ExcavationJobs';
import { performanceService } from './PerformanceService';
import type { ExcavationJob } from '@/models/terrain/ExcavationJob';
import { updateExcavationDetails } from './ExcavationDetailService';
import {
  geologyBounds,
  registrationInChart,
  registerSavedGeology,
  geologyDiscoveries,
} from '@/models/terrain/GeologyRegistration';
import { geologyVoids, geologyScatterOpenings } from '@/models/terrain/GeologyView';
import { projectTerrain, PLANET_WIDTH } from '@/models/terrain/PlanetTopology';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import { ExcavationFallView } from './ExcavationFallView';
import {
  BACKHOE_STROKES,
  backhoeStroke,
  backhoeWorkKey,
  backhoeHeading,
  rubbleWorkKey,
} from '@/models/terrain/BackhoeWorkPlan';
import { groundDeposit, type ExcavationWorkResult } from '@/models/machines/Production';
import {
  copyExcavationTopNormals,
  exposedExcavationIndices,
  stitchExcavationNormals,
} from '@/models/terrain/ExcavationNormals';
import { stabilizeExcavation } from '@/models/terrain/ExcavationOperations';
import { toolTarget, type Aim, type ToolResult } from '@/models/machines/ToolControl';
import { remoteHeight, remoteGrid } from './RemoteTerrain';
import { DOME } from '@/models/biology/Biosphere';
import { domeProfile } from '@/models/biology/DomeProfile';
import { cutRoots } from '@/models/biology/RootNetwork';
import { excavationRoots, excavationSitePoint } from './ExcavationRoots';
import { oreWorkPlan, selectOreWorkCursor } from '@/models/terrain/OreWorkPlan';
import {
  candidatesNear,
  discoverOre,
  newOreState,
  bankOre,
  claimOre,
  type OreItemId,
  type OreDeposit,
} from '@/models/terrain/UndergroundOre';
import {
  engineToOre,
  activeOreFrame,
  orePointToEngine,
  orePointInFrame,
  oreInActiveChart,
  oreToEngine,
  oreGeographicAddress,
  ORE_MIN_DRILL_DISTANCE,
  ORE_DRILL_RANGE,
} from '@/models/terrain/OreCoordinates';
import {
  NullEngine,
  Color3,
  Mesh,
  PointLight,
  Scene,
  StandardMaterial,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import {
  initVolumeKernel,
  buildVolumePatch,
  clearVolumeKernelCache,
  hasDetachedCandidates,
} from '@/models/terrain/VolumeKernel';
import {
  newExcavation,
  isVolumeBrush,
  isExcavation,
  MAX_EXCAVATION_PATCHES,
  MAX_EXCAVATION_VOLUME,
  REGOLITH_VOLUME,
  type ExcavationState,
  type SavedVolumePatch,
} from '@/models/terrain/ExcavationState';
import type { VolumeBrush, VolumeProtectedColumn } from '@/models/terrain/VolumeTypes';
import { foundationFootings, rotationYaw } from '@/models/building/FoundationFootprint';
import { BuildRegistry } from '@/models/building/BuildRegistry';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import type { ProductionSite, ProductionState } from '@/models/machines/Production';

class TerrainPending extends Error {
  constructor() {
    super('Reading terrain for this workface');
  }
}
function workHeight(x: number, z: number, remote: boolean) {
  const p = orePointToEngine({ x, y: 0, z });
  return (
    window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ??
    (remote && activeOreFrame() === 'raster' ? remoteHeight(x, z) : null)
  );
}
const SECTOR_CELLS = 8;
export const MAX_DEPTH = 24;
const services = new WeakMap<Scene, ExcavationService>();

/** Renderer is a projection of the committed production ledger; never an inventory authority. */
export class ExcavationService {
  private jobs = new ExcavationJobs();
  private get workerEnabled() {
    return !(this.scene.getEngine() instanceof NullEngine);
  }
  private ready = false;
  private falling: ExcavationFallView;
  private meshes = new Map<string, { mesh: Mesh; signature: string }>();
  // Only a change to the covered native cells requires another GPU index buffer.
  private cutFootprints = new WeakMap<Mesh, string>();
  private warming = new Set<Mesh>();
  private originals = new Map<Mesh, number[]>();
  private material: StandardMaterial;
  private lamp: PointLight;
  private lastLedger?: ExcavationState;
  private lastState = '';
  private lastOrigin = '';
  private lastChunks = '';
  private supportPending = false;
  private supportRetryAt = 0;
  private supportChecked = new Map<string, string>();
  constructor(private scene: Scene) {
    scene.metadata ??= {};
    scene.metadata.excavationWorker = this.jobs.diagnostics;
    this.falling = new ExcavationFallView(scene);
    this.lamp = new PointLight('terr-a-excavation-lamp', Vector3.Zero(), scene);
    this.lamp.diffuse = new Color3(0.85, 0.92, 1);
    this.lamp.intensity = 0.65;
    this.lamp.range = 12;
    this.lamp.setEnabled(false);
    this.material = new StandardMaterial('excavated-regolith', scene);
    this.material.diffuseColor = new Color3(0.48, 0.24, 0.13);
    this.material.specularColor = new Color3(0.06, 0.04, 0.025);
    // Cavities remain readable without pretending that sunlight reaches enclosed caves.
    this.material.ambientColor = new Color3(0.2, 0.12, 0.08);
    void initVolumeKernel()
      .then(() => {
        if (scene.isDisposed) return;
        this.ready = true;
        useExcavationToolStore().ready = true;
      })
      .catch((error: unknown) => {
        useExcavationToolStore().status = `Excavation unavailable: ${String(error)}`;
      });
    scene.onBeforeRenderObservable.add(() => {
      const foot = scene.meshes.find((m) => m.name.startsWith('playerFoot_'));
      if (foot) {
        const top = window.terrainManager?.sampleHeightAtEngine(
          foot.position.x,
          foot.position.z
        )?.y;
        this.lamp.position.set(foot.position.x, foot.position.y + 1.8, foot.position.z);
        this.lamp.setEnabled(
          this.ready &&
            (useExcavationToolStore().enabled || (top !== undefined && foot.position.y < top - 0.7))
        );
      }
      performanceService.measure('excavation.sync', () => this.sync());
    });
    scene.onDisposeObservable.add(() => {
      this.ready = false;
      this.jobs.dispose();
      for (const [mesh, indices] of this.originals)
        if (!mesh.isDisposed()) {
          mesh.setIndices(indices);
          delete mesh.metadata?.volumeSourceIndices;
          delete mesh.metadata?.volumeFaceMap;
          delete mesh.metadata?.screeCuts;
          delete mesh.metadata?.excavationOpenings;
        }
      this.originals.clear();
      for (const entry of this.meshes.values()) entry.mesh.dispose();
      this.meshes.clear();
      this.warming.clear();
      this.material.dispose();
      this.lamp.dispose();
      clearVolumeKernelCache();
      useExcavationToolStore().ready = false;
      services.delete(scene);
    });
  }

  /** Snapshot native grid sectors, aligned exactly with their original triangle edges. */
  sectors(
    brush: VolumeBrush,
    state: ExcavationState,
    oreOrRemote?: OreDeposit | boolean,
    remote = false
  ): SavedVolumePatch[] {
    const ore = typeof oreOrRemote === 'object' ? oreOrRemote : undefined;
    remote ||= oreOrRemote === true;
    const manager = window.terrainManager;
    if (!this.ready || (!manager && !remote))
      throw new Error('Terrain and excavation are still preparing.');
    const size = manager?.getChunkSize() ?? WorldManager.chunkSize,
      { center: p, radius: r } = brush;
    const rx = r + Math.abs(brush.axis?.x ?? 0),
      rz = r + Math.abs(brush.axis?.z ?? 0);
    const patches: SavedVolumePatch[] = [];
    for (let cz = Math.floor((p.z - rz) / size); cz <= Math.floor((p.z + rz) / size); cz++) {
      for (let cx = Math.floor((p.x - rx) / size); cx <= Math.floor((p.x + rx) / size); cx++) {
        // A brush centred inside an edge cell can overhang the raster.
        // Out-of-world sectors contain no rock and will never stream in.
        if (
          remote &&
          activeOreFrame() === 'raster' &&
          (cx < 0 ||
            cz < 0 ||
            cx * size >= WorldManager.WORLD_WIDTH ||
            cz * size >= WorldManager.WORLD_HEIGHT)
        )
          continue;
        const chunk = manager?.loadedChunks.get(manager.getChunkKey(cx, cz));
        const mesh = chunk?.getMesh();
        const positions = mesh?.isVisible ? chunk?.getMutablePositions() : undefined;
        const grid =
          !positions && remote && activeOreFrame() === 'raster' ? remoteGrid(cx, cz) : null;
        if (!grid && !positions) {
          if (remote) throw new TerrainPending();
          throw new Error('Move closer and wait for terrain to load.');
        }
        const resolution = grid?.resolution ?? chunk!.getResolution(),
          step = size / (resolution - 1);
        const firstX = Math.max(
          0,
          Math.floor((p.x - rx - cx * size) / step / SECTOR_CELLS) * SECTOR_CELLS
        );
        const firstZ = Math.max(
          0,
          Math.floor((p.z - rz - cz * size) / step / SECTOR_CELLS) * SECTOR_CELLS
        );
        for (
          let gz = firstZ;
          gz < resolution - 1 && cz * size + gz * step <= p.z + rz;
          gz += SECTOR_CELLS
        ) {
          for (
            let gx = firstX;
            gx < resolution - 1 && cx * size + gx * step <= p.x + rx;
            gx += SECTOR_CELLS
          ) {
            const frame = activeOreFrame();
            const key = `${frame === 'raster' ? '' : `cap-aeqd-v1:${frame}:`}${cx}:${cz}:${gx}:${gz}`;
            if (state.patches[key]) {
              const saved = state.patches[key];
              const floor = brush.quarryColumn
                ? Math.min(saved.origin.y, p.y - Math.abs(brush.axis?.y ?? 0) - r * 2 - 8)
                : saved.origin.y;
              patches.push(
                floor < saved.origin.y ? { ...saved, origin: { ...saved.origin, y: floor } } : saved
              );
              continue;
            }
            const nx = Math.min(SECTOR_CELLS + 1, resolution - gx),
              nz = Math.min(SECTOR_CELLS + 1, resolution - gz);
            const heights: number[] = [];
            for (let z = 0; z < nz; z++)
              for (let x = 0; x < nx; x++) {
                const index = (gz + z) * resolution + gx + x;
                heights.push(
                  grid ? grid.heights[index] : positions![index * 3 + 1] + mesh!.position.y
                );
              }
            patches.push({
              key,
              ...(frame === 'raster' ? {} : { frame }),
              chunkX: cx,
              chunkZ: cz,
              gridX: gx,
              gridZ: gz,
              resolution,
              origin: {
                x: cx * size + gx * step,
                y: brush.quarryColumn
                  ? Math.min(
                      Math.min(...heights) - 32,
                      p.y - Math.abs(brush.axis?.y ?? 0) - r * 2 - 8
                    )
                  : Math.min(...heights) - 32,
                z: cz * size + gz * step,
              },
              width: (nx - 1) * step,
              depth: (nz - 1) * step,
              nx,
              nz,
              heights,
              cuts: [],
            });
          }
        }
      }
    }
    for (const patch of patches) {
      if (!patch.registration) {
        const foreign = geologyVoids(state, patch, activeOreFrame(), this.surface)[0]?.patch as
          | SavedVolumePatch
          | undefined;
        const registered = foreign?.registration ? foreign : ore;
        if (registered?.registration) {
          const r = registered.registration,
            anchor = projectTerrain(r.geographic, activeOreFrame());
          patch.registration = registrationInChart(
            r,
            activeOreFrame(),
            this.surface(anchor.x, anchor.z) ?? r.surfaceY
          );
        }
      }
      // A graded transit bore checks depth and cover cell by cell.
      if (!brush.axis && p.y - r < Math.max(...patch.heights) - MAX_DEPTH)
        throw new Error('24 m excavation depth reached. Open another workface.');
    }
    return patches;
  }

  private surface = (x: number, z: number): number | undefined => {
    const e = orePointToEngine({ x, y: 0, z });
    return window.terrainManager?.sampleHeightAtEngine(e.x, e.z)?.y;
  };

  private nativePatch(
    cx: number,
    cz: number,
    gx: number,
    gz: number,
    state?: ExcavationState
  ): SavedVolumePatch | null {
    const manager = window.terrainManager,
      frame = activeOreFrame();
    if (!manager) return null;
    const key = `${frame === 'raster' ? '' : `cap-aeqd-v1:${frame}:`}${cx}:${cz}:${gx}:${gz}`;
    if (state?.patches[key]) return state.patches[key];
    const chunk = manager.loadedChunks.get(manager.getChunkKey(cx, cz)),
      mesh = chunk?.getMesh(),
      positions = chunk?.getMutablePositions();
    if (!chunk || !mesh?.isVisible || !positions || mesh.isDisposed()) return null;
    const resolution = chunk.getResolution(),
      size = manager.getChunkSize(),
      step = size / (resolution - 1);
    const nx = Math.min(SECTOR_CELLS + 1, resolution - gx),
      nz = Math.min(SECTOR_CELLS + 1, resolution - gz),
      heights: number[] = [];
    for (let z = 0; z < nz; z++)
      for (let x = 0; x < nx; x++)
        heights.push(positions[((gz + z) * resolution + gx + x) * 3 + 1] + mesh.position.y);
    return {
      key,
      ...(frame === 'raster' ? {} : { frame }),
      chunkX: cx,
      chunkZ: cz,
      gridX: gx,
      gridZ: gz,
      resolution,
      origin: { x: cx * size + gx * step, y: Math.min(...heights) - 32, z: cz * size + gz * step },
      width: (nx - 1) * step,
      depth: (nz - 1) * step,
      nx,
      nz,
      heights,
      cuts: [],
    };
  }

  /** Loaded native sectors touched by saved air in any chart. No save mutation. */
  private viewPatches(state?: ExcavationState): SavedVolumePatch[] {
    const manager = window.terrainManager;
    if (!manager) return [];
    const chart = activeOreFrame(),
      size = manager.getChunkSize(),
      result = new Map<string, SavedVolumePatch>();
    const origin = engineToOre({ x: 0, y: 0, z: 0 });
    for (const source of Object.values(state?.patches ?? {})) {
      if (!source.cuts.length && !source.settlements?.length) continue;
      const bounds = geologyBounds(source, chart);
      if (chart === 'raster') {
        const copy =
          Math.round((origin.x - (bounds.minX + bounds.maxX) / 2) / PLANET_WIDTH) * PLANET_WIDTH;
        bounds.minX += copy;
        bounds.maxX += copy;
      }
      for (const chunk of manager.loadedChunks.values()) {
        const [cx, cz] = chunk.key.split(/[_:]/).map(Number);
        if (
          bounds.maxX <= cx * size ||
          bounds.minX >= (cx + 1) * size ||
          bounds.maxZ <= cz * size ||
          bounds.minZ >= (cz + 1) * size
        )
          continue;
        const step = size / (chunk.getResolution() - 1);
        for (let gz = 0; gz < chunk.getResolution() - 1; gz += SECTOR_CELLS)
          for (let gx = 0; gx < chunk.getResolution() - 1; gx += SECTOR_CELLS) {
            if (
              bounds.maxX <= cx * size + gx * step ||
              bounds.minX >=
                cx * size + Math.min(gx + SECTOR_CELLS, chunk.getResolution() - 1) * step ||
              bounds.maxZ <= cz * size + gz * step ||
              bounds.minZ >=
                cz * size + Math.min(gz + SECTOR_CELLS, chunk.getResolution() - 1) * step
            )
              continue;
            const patch = this.nativePatch(cx, cz, gx, gz, state);
            if (patch) result.set(patch.key, patch);
          }
      }
    }
    return [...result.values()];
  }

  supports(
    exclude?: ReadonlySet<string>,
    digCenter?: VolumeBrush['center']
  ): VolumeProtectedColumn[] {
    return useBuildingStore().placedBuildings.flatMap((site) => {
      // Mounted equipment is supported by its foundation's load-bearing footings.
      if (exclude?.has(site.id) || site.foundationId || site.blueprintId === 'hauler_01') return [];
      const anchor = excavationSitePoint(site);
      const p = digCenter ? orePointInFrame(anchor, activeOreFrame(), digCenter) : anchor;
      // Only an excavation tool may disturb the living skirt or tunnel
      // below the deck. Transit construction retains full footing checks.
      if (digCenter && site.blueprintId === DOME)
        return [{ x: p.x, z: p.z, radius: domeProfile.radius, top: p.y + 3, bottom: p.y - 0.6 }];
      const points =
        site.blueprintId === 'terrain_pad_01'
          ? foundationFootings(site.foundationFootprint, rotationYaw(site.rotation)).map((f) => ({
              x: p.x + f.x,
              z: p.z + f.z,
              radius: 0.55,
            }))
          : [
              {
                x: p.x,
                z: p.z,
                radius: (BuildRegistry.getById(site.blueprintId)?.footprintRadius ?? 2) + 0.7,
              },
            ];
      return points.map((f) => ({ ...f, top: p.y + 3, bottom: p.y - 40 }));
    });
  }

  private cutInput(
    production: ProductionState,
    center: { x: number; y: number; z: number },
    radius: number,
    manual: boolean,
    id: string = crypto.randomUUID(),
    axis?: VolumeBrush['axis'],
    preferredOreOrRemote?: string | boolean,
    remote = false,
    column?: Pick<VolumeBrush, 'quarryColumn' | 'floorSlope'>
  ) {
    const state = production.excavation ?? newExcavation();
    const reach = radius + (axis ? Math.hypot(axis.x, axis.y, axis.z) : 0);
    const brush: VolumeBrush = {
      ...(axis ? { axis } : {}),
      ...column,
      id,
      ...(column?.quarryColumn ? {} : { profile: 'rough-v1' as const }),
      center,
      radius,
      protectedColumns: this.supports(undefined, center).filter(
        (c) => Math.hypot(c.x - center.x, c.z - center.z) < reach + c.radius
      ),
    };
    // A truck can arrive between two powered strokes. Preserve ground under
    // its wheels and enough runway to brake or depart with the last load.
    for (const vehicle of Object.values(production.units)) {
      const pos = vehicle.motion?.position;
      if (
        !pos ||
        Math.hypot(pos.x - center.x, pos.z - center.z) > radius + 3.5 ||
        Math.abs(center.y - pos.y) > radius + 2
      )
        continue;
      brush.protectedColumns!.push({
        x: pos.x,
        z: pos.z,
        top: pos.y + 2,
        bottom: pos.y - 2,
        radius: 3.5,
      });
    }
    // Mobile tracks need bearing ground at the working position too.
    for (const site of useBuildingStore().placedBuildings) {
      const unit = production.units[site.id];
      if (!unit?.terrC) continue;
      const point = excavationSitePoint(terrCWorkSite(site, unit));
      const p = orePointInFrame(point, activeOreFrame(), center);
      brush.protectedColumns!.push({ x: p.x, z: p.z, top: p.y + 3, bottom: p.y - .6, radius: 2 });
    }
    if (!isVolumeBrush(brush)) throw new Error('Invalid excavation brush.');
    const { bodies, regions, beforeOre } = this.oreRegions(
      production,
      center,
      reach,
      remote || preferredOreOrRemote === true
    );
    const patches = this.sectors(
      brush,
      state,
      typeof preferredOreOrRemote === 'string' ? bodies.get(preferredOreOrRemote) : regions[0],
      remote || preferredOreOrRemote === true
    );
    const group = excavationNeighborhood(state, patches);
    const localState = neighborhoodState(state, patches);
    if (manual) localState.manualRemainder = state.manualRemainder;
    const job: Extract<ExcavationJob, { kind: 'cut' }> = {
      kind: 'cut',
      state: localState,
      patches,
      brush,
      manual,
      columns: excavationRoots(production.biology, center, reach),
      regions,
      voids: Object.fromEntries(
        group.map((p) => [p.key, geologyVoids(state, p, activeOreFrame(), this.surface)])
      ),
    };
    return { job, bodies, beforeOre, sourceState: state };
  }

  async prepareCut(
    production: ProductionState,
    center: VolumeBrush['center'],
    radius: number,
    id: string,
    options?: {
      manual?: boolean;
      axis?: VolumeBrush['axis'];
      remote?: boolean;
      column?: Pick<VolumeBrush, 'quarryColumn' | 'floorSlope'>;
    }
  ) {
    if (!this.workerEnabled) return;
    const { job } = this.cutInput(
      production,
      center,
      radius,
      options?.manual ?? true,
      id,
      options?.axis,
      undefined,
      options?.remote ?? false,
      options?.column
    );
    await this.jobs.prepare(job);
  }

  cut(
    production: ProductionState,
    center: { x: number; y: number; z: number },
    radius: number,
    manual: boolean,
    id: string = crypto.randomUUID(),
    axis?: VolumeBrush['axis'],
    preferredOreOrRemote?: string | boolean,
    remote = false,
    column?: Pick<VolumeBrush, 'quarryColumn' | 'floorSlope'>
  ) {
    const { job, bodies, beforeOre, sourceState } = performanceService.measure(
      'excavation.request',
      () =>
        this.cutInput(
          production,
          center,
          radius,
          manual,
          id,
          axis,
          preferredOreOrRemote,
          remote,
          column
        )
    );
    const { regions } = job;
    const computed = performanceService.measure('excavation.publish', () =>
      this.workerEnabled ? this.jobs.read(job, true) : computeExcavation(job)
    );
    const state = sourceState;
    const result = {
      ...computed,
      state: {
        ...state,
        patches: { ...state.patches, ...computed.state.patches },
        removedVolume: state.removedVolume + computed.removedVolume,
        manualRemainder: manual ? computed.state.manualRemainder : state.manualRemainder,
      },
    };
    if (
      Object.keys(result.state.patches).length > MAX_EXCAVATION_PATCHES ||
      result.state.removedVolume > MAX_EXCAVATION_VOLUME
    )
      throw new Error('Excavation save reached its capacity.');
    if (!performanceService.measure('excavation.validate', () => isExcavation(result.state)))
      throw new Error('Terrain settlement save capacity reached.');
    // This exact result already passed support analysis in the worker. Do not
    // run a second synchronous migration when the committed snapshot is rendered.
    for (const p of Object.values(result.state.patches))
      if (p !== state.patches[p.key] && JSON.stringify(p) !== JSON.stringify(state.patches[p.key]))
        this.supportChecked.set(p.key, JSON.stringify(p));
    const rootVolumes = new Map(Object.entries(result.rootVolumes ?? {}));
    const touched = regions
      .filter((d) => (result.removedRegions[d.id] ?? 0) > 1e-6)
      .map((d) => bodies.get(d.id)!);
    const ore = discoverOre(structuredClone(beforeOre), touched);
    registerSavedGeology({ excavation: result.state, ore });
    const oreItems: Partial<Record<OreItemId, number>> = {};
    for (const d of touched) {
      bankOre(ore, d.id, result.removedRegions[d.id]);
      if (manual) oreItems[d.itemId] = (oreItems[d.itemId] ?? 0) + claimOre(ore, d.id, 48);
    }
    const output: Omit<typeof result, 'rootVolumes'> & {
      ore: typeof ore;
      oreItems: typeof oreItems;
      rootVolumes?: ReadonlyMap<string, number>;
    } = { ...result, ore, oreItems, rootVolumes };
    return output;
  }

  oreRegions(
    production: ProductionState,
    center: VolumeBrush['center'],
    radius: number,
    remote = false
  ) {
    const beforeOre = production.ore ?? newOreState();
    const bodies = new Map<string, OreDeposit>(
      geologyDiscoveries(
        production,
        candidatesNear(
          center,
          radius,
          (x, z) => {
            const y = workHeight(x, z, remote);
            if (y === null && remote) throw new TerrainPending();
            return y;
          },
          activeOreFrame()
        )
      ).map((d) => [d.id, { ...d, geographicCenter: oreGeographicAddress(d.center) }])
    );
    for (const d of Object.values(beforeOre.deposits)) bodies.set(d.id, d);
    const regions = [...bodies.values()]
      .filter((d) => d.spent < d.capacity)
      .map((d) => ({ ...d, center: oreInActiveChart(d, remote ? center : undefined) }))
      .filter(
        (d) =>
          Math.hypot(d.center.x - center.x, d.center.y - center.y, d.center.z - center.z) <
          d.radius + radius
      );
    return { bodies, regions, beforeOre };
  }

  private workfaceKey(p: { x: number; z: number }) {
    return rubbleWorkKey(p, activeOreFrame());
  }
  /** Processing existing rubble still requires the production loop's power, buffer and deposit checks. */
  private credit(production: ProductionState, key: string, removedVolume = 0): boolean {
    const state = production.excavation;
    if (!state) return false;
    const bank = (state.autoRemainder?.[key] ?? 0) + removedVolume;
    if (!Number.isFinite(bank) || bank < 0 || bank > 4096)
      throw new Error('Invalid excavated rubble balance.');
    if (bank === 0) return false;
    const accepted = bank >= REGOLITH_VOLUME;
    (state.autoRemainder ??= {})[key] = accepted ? bank - REGOLITH_VOLUME : bank;
    return accepted;
  }

  private bankCut(
    production: ProductionState,
    key: string,
    result: ReturnType<ExcavationService['cut']>
  ) {
    // Validate and stage the loose rubble before publishing the excavation or
    // its injuries. A blocked automated stroke is caught within the tick.
    result.state.autoRemainder = { ...result.state.autoRemainder };
    const credited = this.credit(
      { ...production, excavation: result.state },
      key,
      result.regolithVolume
    );
    production.excavation = result.state;
    production.ore = result.ore;
    cutRoots(production.biology, result.rootVolumes);
    return credited;
  }

  /** One operator input cuts exactly one local solid, even if the buffer of
   * loose spoil already holds enough for another production cycle. */
  operate(site: ProductionSite, production: ProductionState, shot: Aim): ToolResult {
    if (!this.ready || shot.tool === 'vein' || production.units[site.id]?.oreDepositId)
      return { status: 'Check the active work order' };
    const origin = excavationSitePoint(site);
    const target = toolTarget(origin, production, site.id, shot);
    if (!target || !('strokeId' in target))
      return { status: 'End of feed · choose another heading' };
    try {
      const result = this.cut(production, target.center, target.radius, false, target.strokeId);
      if (result.removedVolume <= 1e-6) return { status: 'No cut · empty or protected ground' };
      const credited = this.bankCut(production, this.workfaceKey(origin), result);
      return {
        credited,
        status:
          result.removedVolume.toFixed(1) +
          ' m³ removed · ' +
          (credited ? '1 unit buffered' : 'loose spoil saved'),
      };
    } catch (e) {
      if (e instanceof ExcavationPending) return { status: e.message, pending: true };
      return { status: e instanceof Error ? e.message : 'Cut blocked' };
    }
  }

  /** Compatibility adapter for callers that need only the committed item result. */
  automate(site: ProductionSite, production: ProductionState, remote = false): boolean {
    return this.automateWork(site, production, remote).itemReady;
  }

  /** One powered bucket/boring cycle; never a burst of newly removed volumes. */
  automateWork(
    site: ProductionSite,
    production: ProductionState,
    remote = false
  ): ExcavationWorkResult {
    let workKey: string | undefined = undefined;
    const result = (
      itemReady: boolean,
      worked: boolean,
      status: string,
      phase: NonNullable<ExcavationWorkResult['phase']> = itemReady || worked
        ? 'working'
        : 'blocked'
    ): ExcavationWorkResult => ({
      itemReady,
      worked,
      status,
      phase,
      key: workKey,
    });
    if (!this.ready) return result(false, false, 'Backhoe paused · terrain is preparing');
    const p = excavationSitePoint(site, remote),
      key = this.workfaceKey(p);
    const unit = production.units[site.id],
      plan = unit?.excavationPlan;
    const yawForBench = backhoeHeading(site.rotation, plan);
    workKey =
      plan?.mode === 'tunnel'
        ? `tunnel-v1:${site.id}:${plan.yaw}:${plan.pitch}`
        : backhoeWorkKey(site.id, p, activeOreFrame(), yawForBench);
    // Legacy loose cubic metres remain spendable at the original four m³ per item.
    const legacyReserve = unit?.quarryPlan
      ? groundDeposit(
          site,
          production.groundSpent,
          production.groundCapacity,
          production.groundAliases
        )
      : undefined;
    if ((!legacyReserve || legacyReserve.left >= 1) && this.credit(production, key))
      return {
        ...result(true, false, 'Processing excavated rubble'),
        ...(legacyReserve ? { resourceKey: legacyReserve.key } : {}),
      };
    if (plan?.mode === 'tunnel') {
      const yaw = (plan.yaw * Math.PI) / 180,
        pitch = (plan.pitch * Math.PI) / 180;
      const start = unit.excavationCursor ?? 0;
      for (let n = start; n < Math.min(40, start + 12); n++) {
        const distance = 4 + n * 0.5;
        const surface = workHeight(p.x, p.z, remote);
        if (surface === null) return result(false, false, 'Boring paused · load the workface');
        const center = {
          x: p.x + Math.sin(yaw) * distance * Math.cos(pitch),
          y: surface - 0.6 - (distance - 4) * Math.sin(pitch),
          z: p.z + Math.cos(yaw) * distance * Math.cos(pitch),
        };
        try {
          const cut = this.cut(
            production,
            center,
            1.1,
            false,
            `terr-c-tunnel:${site.id}:${yaw}:${pitch}:${n}`,
            undefined,
            remote
          );
          unit.excavationCursor = n + 1;
          if (cut.removedVolume <= 1e-6) continue;
          const credited = this.bankCut(production, key, cut);
          return result(credited, true, `Boring tunnel · stroke ${n + 1}/40`);
        } catch (error) {
          if (error instanceof ExcavationPending)
            return { ...result(false, false, error.message, 'working'), pending: true };
          return result(
            false,
            false,
            `Boring paused · ${error instanceof Error ? error.message : 'workface blocked'}`
          );
        }
      }
      unit.excavationCursor = Math.min(40, start + 12);
      return result(false, false, 'Tunnel workface complete · reposition or choose a new heading');
    }
    if (unit?.quarryPlan) {
      const quarry = quarryAtWorkface(unit.quarryPlan, p);
      workKey = quarryWorkKey(quarry, p);
      const strokes = quarryWorkStrokes(
        quarry,
        p,
        (cell) => workHeight(cell.x, cell.z, remote) ?? undefined
      );
      if (!strokes) return result(false, false, 'Quarry paused · load the workface');
      const count = strokes.length;
      const start = production.excavation?.autoOrdinal[workKey] ?? 0;
      let depleted = false;
      for (let ordinal = start; ordinal < Math.min(count, start + 48); ordinal++) {
        const stroke = strokes[ordinal];
        const advance = () => {
          (production.excavation ??= newExcavation()).autoOrdinal[workKey!] = ordinal + 1;
        };
        if (!stroke?.reachable) {
          advance();
          continue;
        }
        const geographic = oreGeographicPoint({
          center: stroke.center,
          frame: quarry.frame,
          registration: quarry.registration,
        });
        const reserve = quarryReserve(
          geographic,
          quarry.surfaceY - stroke.floorY - 0.25,
          production.groundSpent,
          production.groundCapacity,
          production.groundAliases
        );
        (production.groundCapacity ??= {})[reserve.key] ??= reserve.capacity;
        if (reserve.left < 1) {
          depleted = true;
          advance();
          continue;
        }
        const band = Math.max(0, Math.floor((quarry.surfaceY - stroke.floorY - 0.25 - 1e-6) / 10));
        const top = Math.min(
          stroke.center.y + stroke.axis.y,
          band ? quarry.surfaceY - band * 10 : Infinity
        );
        const axis = { x: 0, y: (top - stroke.floorY) / 2, z: 0 };
        const center = { x: stroke.center.x, y: (top + stroke.floorY) / 2, z: stroke.center.z };
        const bank = 'quarry:' + reserve.key;
        if (this.credit(production, bank))
          return { ...result(true, false, 'Processing quarry rubble'), resourceKey: reserve.key };
        try {
          const cut = this.cut(
            production,
            center,
            stroke.radius,
            false,
            `terr-c:${workKey}:${ordinal}`,
            axis,
            remote,
            remote,
            { quarryColumn: true, floorSlope: stroke.floorSlope }
          );
          if (cut.removedVolume <= 1e-6) {
            advance();
            continue;
          }
          cut.state.autoOrdinal = { ...cut.state.autoOrdinal, [workKey]: ordinal + 1 };
          const credited = this.bankCut(production, bank, cut);
          return {
            ...result(
              credited,
              true,
              `Quarry · ${stroke.depth.toFixed(1)} m below opening · ${cut.removedVolume.toFixed(2)} m³`
            ),
            resourceKey: reserve.key,
            scoop: {
              key: workKey,
              ordinal,
              center,
              axis,
              radius: stroke.radius,
              volume: cut.removedVolume,
              planner: 'quarry-v1',
              floorY: stroke.floorY,
              drag: stroke.drag,
            },
          };
        } catch (error) {
          if (error instanceof ExcavationPending)
            return { ...result(false, false, error.message, 'working'), pending: true };
          return result(
            false,
            false,
            `Quarry paused · ${error instanceof Error ? error.message : 'workface blocked'}`
          );
        }
      }
      const complete = start + 48 >= count;
      return result(
        false,
        false,
        complete
          ? depleted
            ? 'Reachable layer exhausted · drive down or to fresh rock'
            : 'Bench ready · drive down the approach to continue'
          : 'Planning the next reachable pass',
        complete ? 'complete' : 'working'
      );
    }
    const cursorKey = workKey,
      start = production.excavation?.autoOrdinal[cursorKey] ?? 0,
      yaw = yawForBench;
    const advance = (ordinal: number) => {
      (production.excavation ??= newExcavation()).autoOrdinal[cursorKey] = ordinal;
    };
    for (let ordinal = start; ordinal < Math.min(BACKHOE_STROKES, start + 12); ordinal++) {
      const probe = backhoeStroke(p, yaw, ordinal, p.y)!;
      const top = workHeight(probe.center.x, probe.center.z, remote);
      if (top === null) return result(false, false, 'Backhoe paused · load the workface');
      const stroke = backhoeStroke(p, yaw, ordinal, top)!;
      if (!stroke.reachable) {
        advance(ordinal + 1);
        continue;
      }
      try {
        const cut = this.cut(
          production,
          stroke.center,
          stroke.radius,
          false,
          `terr-c:${cursorKey}:${ordinal}`,
          stroke.axis,
          remote
        );
        if (cut.removedVolume <= 1e-6) {
          advance(ordinal + 1);
          continue;
        }
        cut.state.autoOrdinal = { ...cut.state.autoOrdinal, [cursorKey]: ordinal + 1 };
        const credited = this.bankCut(production, key, cut);
        return {
          ...result(
            credited,
            true,
            `Scooping bench · ${stroke.depth.toFixed(2)} m · ${cut.removedVolume.toFixed(2)} m³`
          ),
          scoop: {
            key: cursorKey,
            ordinal,
            center: stroke.center,
            axis: stroke.axis,
            radius: stroke.radius,
            volume: cut.removedVolume,
          },
        };
      } catch (error) {
        if (error instanceof ExcavationPending)
          return { ...result(false, false, error.message, 'working'), pending: true };
        return result(
          false,
          false,
          `Backhoe paused · ${error instanceof Error ? error.message : 'workface blocked'}`
        );
      }
    }
    return result(
      false,
      false,
      start + 12 >= BACKHOE_STROKES
        ? 'Bench complete · reposition to reach remaining rock'
        : 'Clearing previous air · advancing to reachable rock',
      start + 12 >= BACKHOE_STROKES ? 'complete' : 'working'
    );
  }

  /** One powered ore work stroke, called only within the production transaction. */
  mineOre(
    site: ProductionSite,
    production: ProductionState,
    remote = false
  ): { itemId?: OreItemId; status: string; pending?: boolean } {
    if (!this.ready) return { status: 'Ore drilling is preparing · wait for terrain' };
    const unit = production.units[site.id],
      id = unit?.oreDepositId;
    const deposit = id ? production.ore?.deposits[id] : undefined;
    if (!deposit || !production.ore) return { status: 'Survey and assign an underground deposit' };
    if (deposit.spent >= deposit.capacity)
      return { status: 'Ore reserve exhausted · survey a replacement vein' };
    const target = oreToEngine(deposit);
    if (
      !target ||
      ((!remote || activeOreFrame() !== 'raster') &&
        window.terrainManager?.sampleHeightAtEngine(target.x, target.z)?.y === undefined)
    )
      return { status: 'Load this worksite’s terrain before drilling or collecting rubble' };
    const p = excavationSitePoint(site, remote),
      localDeposit = { ...deposit, center: oreInActiveChart(deposit, remote ? p : undefined) },
      distance = Math.hypot(p.x - localDeposit.center.x, p.z - localDeposit.center.z);
    if (
      distance < ORE_MIN_DRILL_DISTANCE ||
      distance > ORE_DRILL_RANGE ||
      Math.abs(p.y - localDeposit.center.y) > ORE_DRILL_RANGE
    )
      return { status: 'Ore vein out of reach · place Terr-C 6–24 m beside its marker' };
    const name = deposit.itemId === 'iron_ore' ? 'Iron Ore' : 'Silica Ore';
    if (claimOre(production.ore, deposit.id, 1) > 0)
      return {
        itemId: deposit.itemId,
        status: `Collected ${name} · ${deposit.capacity - deposit.spent} units remain`,
      };
    selectOreWorkCursor(unit, deposit, activeOreFrame());
    const plan = oreWorkPlan(p, localDeposit);
    // One powered stroke has one visual destination, including already clear rock.
    const index = unit.oreCursor ?? 0,
      stroke = plan.stroke(index);
    if (!stroke) return { status: 'No exposed ore remains at this workface · choose another vein' };
    try {
      const cut = this.cut(
        production,
        stroke.center,
        stroke.radius,
        false,
        `ore:${deposit.id}:${site.id}:${index}`,
        undefined,
        deposit.id,
        remote
      );
      if (cut.removedVolume <= 1e-6) {
        unit.oreCursor = index + 1;
        return { status: 'Previously excavated access cleared · continuing toward ore' };
      }
      const key = this.workfaceKey(p);
      const loose = (cut.state.autoRemainder ??= {});
      const balance = (loose[key] ?? 0) + cut.regolithVolume;
      if (balance > 4096)
        throw new Error('Loose overburden capacity reached. Collect regolith before continuing.');
      loose[key] = balance;
      unit.oreCursor = index + 1;
      production.excavation = cut.state;
      production.ore = cut.ore;
      cutRoots(production.biology, cut.rootVolumes);
      if (claimOre(cut.ore, deposit.id, 1) > 0)
        return {
          itemId: deposit.itemId,
          status: `Collected ${name} · ${deposit.capacity - cut.ore.deposits[deposit.id].spent} units remain`,
        };
      return {
        status:
          stroke.phase === 'access'
            ? `Boring access · stroke ${index + 1} · ${name}`
            : `Exposing ${name} · work stroke ${index + 1}`,
      };
    } catch (error) {
      if (error instanceof ExcavationPending) return { status: error.message, pending: true };
      return {
        status: `Ore workface blocked · ${error instanceof Error ? error.message : 'retry after terrain loads'}`,
      };
    }
  }

  /** Migrate only newly visible legacy workfaces. Queue through the same durable
   * transaction as mining; a stale signature cannot overwrite a newer cut. */
  private restoreSupport(state: ExcavationState | undefined): boolean {
    if (this.supportPending) return true;
    if (Date.now() < this.supportRetryAt) return false;
    if (!state) return false;
    const manager = window.terrainManager!;
    for (const patch of Object.values(state.patches)) {
      const frame = activeOreFrame();
      if ((patch.frame ?? 'raster') === frame) {
        const chunk = manager.loadedChunks.get(manager.getChunkKey(patch.chunkX, patch.chunkZ));
        if (!chunk?.getMesh()?.isVisible) continue;
      } else {
        // A legacy raster workface can now be visible only through a cap view.
        // Repair its own saved solid, not an ephemeral destination grid, so the
        // same conserved landing follows it through every subsequent chart.
        if (!patch.registration) continue;
        const bounds = geologyBounds(patch, frame),
          size = manager.getChunkSize();
        if (frame === 'raster') {
          const origin = WorldManager.getTerrainOrigin();
          const copy =
            Math.round((origin.x - (bounds.minX + bounds.maxX) / 2) / PLANET_WIDTH) * PLANET_WIDTH;
          bounds.minX += copy;
          bounds.maxX += copy;
        }
        const visible = [...manager.loadedChunks.values()].some((chunk) => {
          const [cx, cz] = chunk.key.split(/[_:]/).map(Number);
          return (
            chunk.getMesh()?.isVisible &&
            bounds.maxX > cx * size &&
            bounds.minX < (cx + 1) * size &&
            bounds.maxZ > cz * size &&
            bounds.minZ < (cz + 1) * size
          );
        });
        if (!visible) continue;
      }
      const signature = JSON.stringify(patch);
      if (this.supportChecked.get(patch.key) === signature) continue;
      if (!this.workerEnabled && !hasDetachedCandidates(patch)) {
        this.supportChecked.set(patch.key, signature);
        continue;
      }
      const localState = neighborhoodState(state, [patch]);
      const before = JSON.stringify(localState),
        job: Extract<ExcavationJob, { kind: 'support' }> = {
          kind: 'support',
          state: localState,
          seeds: [patch.key],
          id: `restore:${patch.frame ?? 'raster'}:${patch.key}:${patch.cuts.length}`,
        };
      this.supportPending = true;
      useExcavationToolStore().ready = false;
      const compute = this.workerEnabled
        ? this.jobs.prepare(job)
        : Promise.resolve(stabilizeExcavation(localState, job.seeds, job.id));
      void compute
        .then(async (repaired) => {
          if (this.scene.isDisposed) return;
          // Worker structured-clones even an unchanged result. Compare content,
          // not object identity, and never save a no-op migration.
          const current = useProductionStore().data.excavation;
          if (
            !current?.patches[patch.key] ||
            JSON.stringify(neighborhoodState(current, [current.patches[patch.key]])) !== before
          )
            return;
          if (JSON.stringify(repaired) === before) {
            this.supportChecked.set(patch.key, signature);
            return;
          }
          const ok = await useProductionStore().transact(({ production }) => {
            if (
              !production.excavation?.patches[patch.key] ||
              JSON.stringify(
                neighborhoodState(production.excavation, [production.excavation.patches[patch.key]])
              ) !== before
            )
              throw new Error('Terrain changed before support repair; retrying the new workface.');
            const merged = {
              ...production.excavation,
              patches: { ...production.excavation.patches, ...repaired.patches },
            };
            if (!performanceService.measure('excavation.validate', () => isExcavation(merged)))
              throw new Error('Terrain settlement save capacity reached.');
            production.excavation = merged;
            return 'Unsupported rock settled; excavation and depletion retained.';
          });
          if (!ok) throw new Error('Support repair could not save.');
          this.supportChecked.set(patch.key, JSON.stringify(repaired.patches[patch.key]));
          for (const p of Object.values(repaired.patches))
            if (JSON.stringify(p) !== JSON.stringify(state.patches[p.key]))
              this.supportChecked.set(p.key, JSON.stringify(p));
        })
        .catch((error: unknown) => {
          this.supportRetryAt = Date.now() + 5000;
          useExcavationToolStore().status = `Support repair paused · existing terrain retained: ${String(error)}`;
        })
        .finally(() => {
          this.supportPending = false;
          if (!this.scene.isDisposed) useExcavationToolStore().ready = this.ready;
        });
      return true;
    }
    return false;
  }

  private sync() {
    if (!this.ready) return;
    const production = useProductionStore();
    if (!production.ready) return;
    const state = production.data.excavation;
    const manager = window.terrainManager;
    if (!manager) return;
    if (this.supportPending) return;
    // The first cavity compiles a terrain shader variant. Keep native ground
    // intact until its replacement is drawable, then recalculate the mask
    // without needing another production tick or terrain edit.
    for (const mesh of this.warming) {
      if (mesh.isDisposed()) this.warming.delete(mesh);
      else if (mesh.isReady(true)) {
        this.warming.delete(mesh);
        this.lastLedger = undefined;
        this.lastState = '';
      }
    }
    const retrySupport = this.supportRetryAt > 0 && Date.now() >= this.supportRetryAt;
    const origin = WorldManager.getGlobalPlayerPosition();
    const originKey = `${activeOreFrame()}:${origin.x}:${origin.z}`;
    const chunks = [...manager.loadedChunks.values()]
      .filter((c) => c.getMesh()?.isVisible)
      .map(
        (c) =>
          `${c.key}:${c.getMesh()?.uniqueId}:${c.getMesh()?.metadata?.terrainNormalRevision ?? 0}`
      )
      .join('|');
    if (
      !retrySupport &&
      state === this.lastLedger &&
      originKey === this.lastOrigin &&
      chunks === this.lastChunks
    )
      return;
    // Distant work must not invalidate local geometry on every production tick.
    const local = this.viewPatches(state).filter(
      (p) =>
        (p.frame ?? 'raster') === activeOreFrame() &&
        manager.loadedChunks.has(manager.getChunkKey(p.chunkX, p.chunkZ))
    );
    const signature = JSON.stringify(local);
    if (
      !retrySupport &&
      signature === this.lastState &&
      originKey === this.lastOrigin &&
      chunks === this.lastChunks
    ) {
      this.lastLedger = state;
      return;
    }
    if (retrySupport) this.supportRetryAt = 0;
    if (this.restoreSupport(state)) return;
    this.scene.metadata ??= {};
    this.scene.metadata.excavationViewPending = true;
    const rebuild = local.filter(
      (p) =>
        this.meshes.get(p.key)?.signature !==
        JSON.stringify([p, geologyVoids(state, p, activeOreFrame(), this.surface)])
    );
    let prepared: Record<string, ReturnType<typeof buildVolumePatch>> | undefined;
    if (this.workerEnabled && rebuild.length) {
      try {
        prepared = this.jobs.read({
          kind: 'meshes',
          patches: rebuild,
          voids: Object.fromEntries(
            rebuild.map((p) => [p.key, geologyVoids(state, p, activeOreFrame(), this.surface)])
          ),
        });
      } catch (error) {
        if (!(error instanceof ExcavationPending)) useExcavationToolStore().status = String(error);
        return; // Keep ALL old colliders/native masks until the complete batch is ready.
      }
    }
    this.scene.metadata ??= {};
    this.scene.metadata.excavationWorker = this.jobs.diagnostics;
    const live = new Set<string>();
    const nativeTops = new Set<string>();
    const byMesh = new Map<Mesh, SavedVolumePatch[]>();
    const scatterOpenings = new Map<Mesh, Map<string, { x: number; z: number; radius: number }>>();
    for (const patch of local) {
      const chunk = manager.loadedChunks.get(manager.getChunkKey(patch.chunkX, patch.chunkZ));
      const base = chunk?.getMesh();
      if (!base || !base.isVisible || base.isDisposed()) continue;
      live.add(patch.key);
      // Transit cylinders are checked for rock cover before committing. Keep the
      // original sunlit grid, normals and material unless a scoop could expose it.
      const sealed =
        patch.cuts.some((cut) => cut.axis) &&
        patch.cuts.every((cut) => {
          // A cylinder's radius is perpendicular to its axis. Vertical lift
          // chambers do not extend upward by their horizontal radius.
          const extent = cut.axis
            ? Math.abs(cut.axis.y) +
              (cut.radius * Math.hypot(cut.axis.x, cut.axis.z)) /
                Math.hypot(cut.axis.x, cut.axis.y, cut.axis.z)
            : cut.radius;
          return cut.center.y + extent <= Math.min(...patch.heights) + 1e-6;
        });
      if (sealed) nativeTops.add(patch.key);
      if (
        !sealed ||
        !patch.gridX ||
        !patch.gridZ ||
        patch.gridX + patch.nx === patch.resolution ||
        patch.gridZ + patch.nz === patch.resolution
      ) {
        const group = byMesh.get(base) ?? [];
        group.push(patch);
        byMesh.set(base, group);
      }
      const voids = geologyVoids(state, patch, activeOreFrame(), this.surface);
      const openings = scatterOpenings.get(base) ?? new Map();
      for (const opening of geologyScatterOpenings(patch, voids)) {
        const x = opening.x - patch.chunkX * manager.getChunkSize(),
          z = opening.z - patch.chunkZ * manager.getChunkSize();
        openings.set(`${opening.id}:${x.toFixed(4)}:${z.toFixed(4)}`, {
          x,
          z,
          radius: opening.radius,
        });
      }
      scatterOpenings.set(base, openings);
      const sig = JSON.stringify([patch, voids]);
      let entry = this.meshes.get(patch.key);
      const refreshNativeNormals = !entry || entry.signature !== sig || chunks !== this.lastChunks;
      if (!entry || entry.signature !== sig) {
        // Build first; failure never removes the existing solid surface.
        const data =
          prepared?.[patch.key] ??
          performanceService.measure('excavation.mesh', () => buildVolumePatch(patch, voids));
        const mesh = new Mesh(`volumetric-terrain:${patch.key}`, this.scene);
        const vd = new VertexData();
        vd.positions = data.positions;
        vd.indices = data.indices;
        const normals: number[] = [];
        VertexData.ComputeNormals(data.positions, data.indices, normals);
        const cutDepth: number[] = [];
        const surfaceNormals = base.getVerticesData('normal');
        // Intact top vertices retain the native terrain normal; column walls must
        // not darken the rectangular sector perimeter or produce starburst shading.
        for (let i = 0; i < data.positions.length; i += 3) {
          const x = Math.max(
            0,
            Math.min(patch.nx - 1, (data.positions[i] / patch.width) * (patch.nx - 1))
          );
          const z = Math.max(
            0,
            Math.min(patch.nz - 1, (data.positions[i + 2] / patch.depth) * (patch.nz - 1))
          );
          const ix = Math.min(patch.nx - 2, Math.floor(x)),
            iz = Math.min(patch.nz - 2, Math.floor(z));
          const u = x - ix,
            v = z - iz;
          const a = patch.heights[iz * patch.nx + ix],
            b = patch.heights[iz * patch.nx + ix + 1];
          const c = patch.heights[(iz + 1) * patch.nx + ix],
            d = patch.heights[(iz + 1) * patch.nx + ix + 1];
          // Match the source grid diagonal exactly rather than its bilinear approximation.
          const top = v >= u ? a + (d - c) * u + (c - a) * v : a + (b - a) * u + (d - b) * v;
          const depth = Math.max(0, top - data.positions[i + 1] - patch.origin.y);
          cutDepth.push(depth);
          if (depth < 0.002) {
            const dx = (((b - a) * (1 - v) + (d - c) * v) * (patch.nx - 1)) / patch.width;
            const dz = (((c - a) * (1 - u) + (d - b) * u) * (patch.nz - 1)) / patch.depth;
            const n = new Vector3(-dx, 1, -dz).normalize();
            // Native top vertices use smoothed, seam-stitched normals. Match
            // their triangle interpolation, including new vertices at a cut rim.
            const row = patch.resolution * 3,
              start = ((patch.gridZ + iz) * patch.resolution + patch.gridX + ix) * 3;
            for (let k = 0; k < 3; k++) {
              const j = start + k;
              // Imported or legacy grids may have skirt-facing rim normals.
              if (
                !surfaceNormals ||
                j + row + 3 >= surfaceNormals.length ||
                x + patch.gridX < 0.0001 ||
                z + patch.gridZ < 0.0001 ||
                x + patch.gridX > patch.resolution - 1.0001 ||
                z + patch.gridZ > patch.resolution - 1.0001
              ) {
                normals[i + k] = k === 0 ? n.x : k === 1 ? n.y : n.z;
                continue;
              }
              const a = surfaceNormals[j],
                b = surfaceNormals[j + 3],
                c = surfaceNormals[j + row],
                d = surfaceNormals[j + row + 3];
              normals[i + k] =
                v >= u ? a + (d - c) * u + (c - a) * v : a + (b - a) * u + (d - b) * v;
            }
          }
        }
        vd.indices = exposedExcavationIndices(
          data.positions,
          data.indices,
          patch.width,
          patch.depth,
          cutDepth,
          sealed
        );
        vd.normals = normals;
        const uvs: number[] = [];
        for (let i = 0; i < data.positions.length; i += 3)
          uvs.push(data.positions[i] / 4, data.positions[i + 2] / 4);
        vd.uvs = uvs;
        vd.applyToMesh(mesh);
        mesh.setVerticesData('tbCutDepth', cutDepth, false, 1);
        mesh.setVerticesData('tbOcclusion', new Float32Array(cutDepth.length).fill(1), false, 1);
        mesh.setVerticesData(
          'tbOreWeights',
          new Float32Array((data.positions.length / 3) * 2),
          true,
          2
        );
        mesh.material = base.material ?? this.material;
        mesh.isPickable = true;
        mesh.checkCollisions = true;
        mesh.receiveShadows = base.receiveShadows;
        mesh.metadata = {
          volumetricTerrain: true,
          volumeOriginX: patch.origin.x,
          volumeOriginZ: patch.origin.z,
          volumeFrame: activeOreFrame(),
          volumeWidth: patch.width,
          volumeDepth: patch.depth,
          patchKey: patch.key,
          nativeTerrainOffset: {
            x: patch.origin.x - patch.chunkX * manager.getChunkSize(),
            y: patch.origin.y - base.position.y,
            z: patch.origin.z - patch.chunkZ * manager.getChunkSize(),
          },
        };
        // One material can bind several adjacent sectors in the same draw
        // list. Keep the per-sector texture coordinates on the vertices.
        const native = data.positions.slice();
        const offset = mesh.metadata.nativeTerrainOffset;
        for (let i = 0; i < native.length; i += 3) {
          native[i] += offset.x;
          native[i + 1] += offset.y;
          native[i + 2] += offset.z;
        }
        mesh.setVerticesData('tbSurfacePosition', native, false, 3);
        entry?.mesh.dispose();
        if (!sealed) registerObjectShadow(mesh, true);
        entry = { mesh, signature: sig };
        this.meshes.set(patch.key, entry);
      }
      entry.mesh.position.copyFrom(orePointToEngine(patch.origin));
      entry.mesh.material = base.material ?? this.material;
      entry.mesh.computeWorldMatrix(true);
      const positions = entry.mesh.getVerticesData('position'),
        depths = entry.mesh.getVerticesData('tbCutDepth'),
        normals = entry.mesh.getVerticesData('normal'),
        native = base.getVerticesData('normal');
      if (refreshNativeNormals && positions && depths && normals && native) {
        copyExcavationTopNormals(
          {
            positions,
            indices: [],
            normals,
            depths,
            origin: entry.mesh.position,
            width: patch.width,
            depth: patch.depth,
          },
          {
            normals: native,
            resolution: chunk!.getResolution(),
            size: manager.getChunkSize(),
            origin: base.position,
          }
        );
        entry.mesh.setVerticesData('normal', normals, true);
      }
      if (!sealed && this.scene.activeCamera && !entry.mesh.isReady(true)) {
        nativeTops.add(patch.key);
        this.warming.add(entry.mesh);
      }
    }
    for (const [key, entry] of this.meshes)
      if (!live.has(key)) {
        entry.mesh.dispose();
        this.meshes.delete(key);
      }
    const cavityMeshes = [...this.meshes.values()].map((entry) => entry.mesh);
    const cavitySurfaces = cavityMeshes.map((mesh) => ({
      positions: mesh.getVerticesData('position')!,
      indices: mesh.getIndices()!,
      normals: mesh.getVerticesData('normal')!,
      depths: mesh.getVerticesData('tbCutDepth')!,
      origin: mesh.position,
      width: mesh.metadata.volumeWidth,
      depth: mesh.metadata.volumeDepth,
    }));
    for (const i of stitchExcavationNormals(cavitySurfaces))
      cavityMeshes[i].setVerticesData('normal', cavitySurfaces[i].normals, true);
    for (const [base, patches] of byMesh) {
      if (!this.originals.has(base)) this.originals.set(base, Array.from(base.getIndices() ?? []));
      // A new stroke can hollow out more ground within an already replaced
      // sector. Refresh rock support independently of the native index buffer.
      // One brush can appear in several sectors on either side of a seam.
      const cuts = new Map<string, VolumeBrush>();
      for (const patch of patches)
        if (!nativeTops.has(patch.key)) for (const cut of patch.cuts) cuts.set(cut.id, cut);
      const previous: readonly VolumeBrush[] | undefined = base.metadata?.screeCuts;
      if ((previous?.length ?? 0) !== cuts.size || previous?.some((c) => !cuts.has(c.id))) {
        base.metadata ??= {};
        base.metadata.screeCuts = Array.from(cuts.values(), ({ id, center, radius, axis }) => ({
          id,
          radius,
          axis,
          center: orePointToEngine(center).subtractInPlace(base.position),
        }));
      }
      const original = this.originals.get(base)!;
      // A new cut can open a previously covered sector without changing the
      // native index footprint. Refresh scatter before that mask's fast path.
      const openings = [...(scatterOpenings.get(base)?.values() ?? [])];
      const oldOpenings: typeof openings | undefined = base.metadata?.excavationOpenings;
      if (
        !oldOpenings ||
        oldOpenings.length !== openings.length ||
        oldOpenings.some(
          (p, i) =>
            p.x !== openings[i].x || p.z !== openings[i].z || p.radius !== openings[i].radius
        )
      ) {
        base.metadata ??= {};
        base.metadata.excavationOpenings = openings;
      }
      const footprint = patches
        .map((p) => [p.resolution, p.gridX, p.gridZ, p.nx, p.nz, +nativeTops.has(p.key)].join(','))
        .join('|');
      if (
        base.metadata?.volumeSourceIndices === original &&
        this.cutFootprints.get(base) === footprint
      )
        continue;
      const blocked = new Set<number>();
      const skirts = new Set<number>();
      for (const patch of patches) {
        const replaceTop = !nativeTops.has(patch.key);
        for (let z = patch.gridZ; z < patch.gridZ + patch.nz - 1; z++)
          for (let x = patch.gridX; x < patch.gridX + patch.nx - 1; x++) {
            const cell = z * patch.resolution + x;
            if (replaceTop) blocked.add(cell);
            // The native skirt would put a wall across a buried chunk crossing.
            skirts.add(cell);
          }
      }
      const resolution = patches[0].resolution,
        indices: number[] = [];
      const faceMap = new Int32Array(original.length / 3).fill(-1);
      const cells = resolution - 1,
        skirtStart = cells * cells * 6;
      for (let i = 0; i < original.length; i += 3) {
        const a = original[i],
          b = original[i + 1],
          c = original[i + 2];
        // Native top triangles share their upper-left cell's minimum vertex index.
        if (Math.max(a, b, c) < resolution * resolution && blocked.has(Math.min(a, b, c))) continue;
        if (i >= skirtStart) {
          const edge = Math.floor((i - skirtStart) / (cells * 6));
          const cell = Math.floor(((i - skirtStart) % (cells * 6)) / 6);
          const topCell =
            edge === 0
              ? cell
              : edge === 1
                ? (cells - 1) * resolution + cell
                : edge === 2
                  ? cell * resolution
                  : cell * resolution + cells - 1;
          if (skirts.has(topCell)) continue;
        }
        faceMap[i / 3] = indices.length / 3;
        indices.push(a, b, c);
      }
      base.metadata = {
        ...base.metadata,
        volumeSourceIndices: original,
        volumeFaceMap: faceMap,
      };
      base.setIndices(indices);
      this.cutFootprints.set(base, footprint);
    }
    for (const [mesh, indices] of this.originals)
      if (mesh.isDisposed()) this.originals.delete(mesh);
      else if (!byMesh.has(mesh)) {
        mesh.setIndices(indices);
        delete mesh.metadata?.volumeSourceIndices;
        delete mesh.metadata?.volumeFaceMap;
        delete mesh.metadata?.screeCuts;
        this.cutFootprints.delete(mesh);
        delete mesh.metadata?.excavationOpenings;
        this.originals.delete(mesh);
      }
    this.falling.sync(
      Object.values(state?.patches ?? {})
        .filter((p) => (p.frame ?? 'raster') === activeOreFrame())
        .flatMap((p) => p.settlements ?? []),
      this.material,
      this.lastOrigin !== '' && originKey !== this.lastOrigin
    );
    this.scene.metadata = {
      ...this.scene.metadata,
      excavationSurfaces: [...this.meshes.values()].map((e) => e.mesh),
    };
    performanceService.measure('excavation.details', () =>
      updateExcavationDetails(
        this.scene,
        [...this.meshes.values()].map((e) => e.mesh),
        (x, z) => manager.sampleHeightAtEngine(x, z)?.y
      )
    );
    this.lastLedger = state;
    this.lastState = signature;
    this.lastOrigin = originKey;
    this.lastChunks = chunks;
    this.scene.metadata.excavationViewPending = this.warming.size > 0;
  }
}
export function startExcavation(scene: Scene): ExcavationService {
  let service = services.get(scene);
  if (!service) {
    service = new ExcavationService(scene);
    services.set(scene, service);
  }
  return service;
}
export function excavationService(scene: Scene): ExcavationService | undefined {
  return services.get(scene);
}
