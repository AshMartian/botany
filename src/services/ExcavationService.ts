import { toolTarget, type Aim, type ToolResult } from '@/models/machines/ToolControl';
import { remoteHeight, remoteGrid } from './RemoteTerrain';
import { applyExcavation } from '@/models/terrain/ExcavationOperations';
import { DOME } from '@/models/biology/Biosphere';
import { domeProfile } from '@/models/biology/DomeProfile';
import { cutRoots } from '@/models/biology/RootNetwork';
import { excavationRoots, excavationSitePoint } from './ExcavationRoots';
import { oreWorkStrokes } from '@/models/terrain/OreWorkPlan';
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
  activeOreFrame,
  orePointToEngine,
  orePointInFrame,
  oreToEngine,
  oreGeographicAddress,
  ORE_MIN_DRILL_DISTANCE,
  ORE_DRILL_RANGE,
} from '@/models/terrain/OreCoordinates';
import {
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
  measureCutColumns,
  clearVolumeKernelCache,
} from '@/models/terrain/VolumeKernel';
import {
  newExcavation,
  isVolumeBrush,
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
  private ready = false;
  private meshes = new Map<string, { mesh: Mesh; signature: string }>();
  private originals = new Map<Mesh, number[]>();
  private material: StandardMaterial;
  private lamp: PointLight;
  private lastLedger?: ExcavationState;
  private lastState = '';
  private lastOrigin = '';
  private lastChunks = '';
  constructor(private scene: Scene) {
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
      this.sync();
    });
    scene.onDisposeObservable.add(() => {
      this.ready = false;
      for (const [mesh, indices] of this.originals)
        if (!mesh.isDisposed()) {
          mesh.setIndices(indices);
          delete mesh.metadata?.volumeSourceIndices;
          delete mesh.metadata?.volumeFaceMap;
          delete mesh.metadata?.excavationOpenings;
        }
      this.originals.clear();
      for (const entry of this.meshes.values()) entry.mesh.dispose();
      this.meshes.clear();
      this.material.dispose();
      this.lamp.dispose();
      clearVolumeKernelCache();
      useExcavationToolStore().ready = false;
      services.delete(scene);
    });
  }

  /** Snapshot native grid sectors, aligned exactly with their original triangle edges. */
  sectors(brush: VolumeBrush, state: ExcavationState, remote = false): SavedVolumePatch[] {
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
              patches.push(state.patches[key]);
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
                y: Math.min(...heights) - 32,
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
      // A graded transit bore checks depth and cover cell by cell.
      if (!brush.axis && p.y - r < Math.max(...patch.heights) - MAX_DEPTH)
        throw new Error('24 m excavation depth reached. Open another workface.');
    }
    return patches;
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

  cut(
    production: ProductionState,
    center: { x: number; y: number; z: number },
    radius: number,
    manual: boolean,
    id: string = crypto.randomUUID(),
    remote = false
  ) {
    const state = production.excavation ?? newExcavation();
    const brush: VolumeBrush = {
      id,
      center,
      radius,
      protectedColumns: this.supports(undefined, center).filter(
        (c) => Math.hypot(c.x - center.x, c.z - center.z) < radius + c.radius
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
    if (!isVolumeBrush(brush)) throw new Error('Invalid excavation brush.');
    const { bodies, regions, beforeOre } = this.oreRegions(production, center, radius, remote);
    const patches = this.sectors(brush, state, remote);
    const result = applyExcavation(state, patches, brush, manual, regions);
    const rootVolumes = new Map<string, number>();
    if (result.removedVolume > 1e-6) {
      const zones = excavationRoots(production.biology, center, radius);
      // Measure only sectors that actually changed, against the old solids.
      // The two occupants of a shared root zone see their own cut volume.
      if (zones.length)
        for (const patch of patches) {
          if (result.state.patches[patch.key] === state.patches[patch.key]) continue;
          const losses = measureCutColumns(state.patches[patch.key] ?? patch, brush, zones);
          zones.forEach(({ id }, i) => rootVolumes.set(id, (rootVolumes.get(id) ?? 0) + losses[i]));
        }
    }
    const touched = regions
      .filter((d) => (result.removedRegions[d.id] ?? 0) > 1e-6)
      .map((d) => bodies.get(d.id)!);
    const ore = discoverOre(structuredClone(beforeOre), touched);
    const oreItems: Partial<Record<OreItemId, number>> = {};
    for (const d of touched) {
      bankOre(ore, d.id, result.removedRegions[d.id]);
      if (manual) oreItems[d.itemId] = (oreItems[d.itemId] ?? 0) + claimOre(ore, d.id, 48);
    }
    return { ...result, ore, oreItems, ...(rootVolumes.size ? { rootVolumes } : {}) };
  }

  oreRegions(
    production: ProductionState,
    center: VolumeBrush['center'],
    radius: number,
    remote = false
  ) {
    const beforeOre = production.ore ?? newOreState();
    const bodies = new Map<string, OreDeposit>(
      candidatesNear(
        center,
        radius,
        (x, z) => {
          const y = workHeight(x, z, remote);
          if (y === null && remote) throw new TerrainPending();
          return y;
        },
        activeOreFrame()
      ).map((d) => [d.id, { ...d, geographicCenter: oreGeographicAddress(d.center) }])
    );
    for (const d of Object.values(beforeOre.deposits)) bodies.set(d.id, d);
    const regions = [...bodies.values()]
      .filter((d) => (d.frame ?? 'raster') === activeOreFrame() && d.spent < d.capacity)
      .map((d) => ({ ...d, center: orePointInFrame(d.center, d.frame, center) }))
      .filter(
        (d) =>
          Math.hypot(d.center.x - center.x, d.center.y - center.y, d.center.z - center.z) <
          d.radius + radius
      );
    return { bodies, regions, beforeOre };
  }

  private workfaceKey(p: { x: number; z: number }) {
    return `${activeOreFrame() === 'raster' ? '' : `cap-aeqd-v1:${activeOreFrame()}:`}${Math.floor(p.x / 12)}:${Math.floor(p.z / 12)}`;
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
      return { status: e instanceof Error ? e.message : 'Cut blocked' };
    }
  }

  /** Powered Terr-C opens a finite quarry rather than silently dispensing stock. */
  automate(site: ProductionSite, production: ProductionState, remote = false): boolean {
    if (!this.ready) return false;
    const p = excavationSitePoint(site);
    const key = this.workfaceKey(p);
    if (this.credit(production, key)) return true;
    const unit = production.units[site.id];
    const plan = unit?.excavationPlan;
    if (plan?.mode === 'tunnel') {
      const yaw = (plan.yaw * Math.PI) / 180,
        pitch = (plan.pitch * Math.PI) / 180;
      const start = unit.excavationCursor ?? 0;
      for (let n = start; n < Math.min(40, start + 12); n++) {
        const distance = 4 + n * 0.5;
        const surface = workHeight(p.x, p.z, remote);
        if (surface === null) return false;
        const center = {
          x: p.x + Math.sin(yaw) * distance * Math.cos(pitch),
          y: surface - 0.6 - (distance - 4) * Math.sin(pitch),
          z: p.z + Math.cos(yaw) * distance * Math.cos(pitch),
        };
        try {
          const result = this.cut(
            production,
            center,
            1.5,
            false,
            `terr-c-tunnel:${site.id}:${yaw}:${pitch}:${n}`,
            remote
          );
          if (result.removedVolume <= 1e-6) continue;
          const credited = this.bankCut(production, key, result);
          unit.excavationCursor = n + 1;
          if (credited) return true;
        } catch (error) {
          if (!(error instanceof TerrainPending)) console.warn('Tunnel workface paused', error);
          return false;
        }
      }
      unit.excavationCursor = Math.min(40, start + 12);
      return false;
    }
    const start = production.excavation?.autoOrdinal[key] ?? 0;
    // Try protected/already empty cells without paying out for skipped air.
    for (let ordinal = start; ordinal < Math.min(360, start + 12); ordinal++) {
      const cell = ordinal % 36,
        layer = Math.floor(ordinal / 36);
      const x = Math.floor(p.x / 12) * 12 + (cell % 6) * 2 + 1;
      const z = Math.floor(p.z / 12) * 12 + Math.floor(cell / 6) * 2 + 1;
      const top = workHeight(x, z, remote);
      if (top === null) return false;
      try {
        const result = this.cut(
          production,
          { x, y: top - 0.45 - layer * 1.75, z },
          1.4,
          false,
          `terr-c:${key}:${ordinal}`,
          remote
        );
        if (result.removedVolume <= 1e-6) continue;
        result.state.autoOrdinal = { ...result.state.autoOrdinal, [key]: ordinal + 1 };
        if (this.bankCut(production, key, result)) return true;
      } catch (error) {
        if (!(error instanceof TerrainPending)) console.warn('Excavator workface paused', error);
        return false;
      }
    }
    (production.excavation ??= newExcavation()).autoOrdinal[key] = Math.min(360, start + 12);
    return false;
  }

  /** One powered ore work stroke, called only within the production transaction. */
  mineOre(
    site: ProductionSite,
    production: ProductionState,
    remote = false
  ): { itemId?: OreItemId; status: string } {
    if (!this.ready) return { status: 'Ore drilling is preparing · wait for terrain' };
    const unit = production.units[site.id],
      id = unit?.oreDepositId;
    const deposit = id ? production.ore?.deposits[id] : undefined;
    if (!deposit || !production.ore) return { status: 'Survey and assign an underground deposit' };
    if (deposit.spent >= deposit.capacity)
      return { status: 'Ore reserve exhausted · survey a replacement vein' };
    if (!oreToEngine(deposit)) return { status: 'Travel back to this deposit’s terrain region' };
    const p = excavationSitePoint(site),
      localDeposit = { ...deposit, center: orePointInFrame(deposit.center, deposit.frame, p) },
      distance = Math.hypot(p.x - localDeposit.center.x, p.z - localDeposit.center.z);
    if (
      distance < ORE_MIN_DRILL_DISTANCE ||
      distance > ORE_DRILL_RANGE ||
      Math.abs(p.y - deposit.center.y) > ORE_DRILL_RANGE
    )
      return { status: 'Ore vein out of reach · place Terr-C 6–24 m beside its marker' };
    const name = deposit.itemId === 'iron_ore' ? 'Iron Ore' : 'Silica Ore';
    if (claimOre(production.ore, deposit.id, 1) > 0)
      return {
        itemId: deposit.itemId,
        status: `Collected ${name} · ${deposit.capacity - deposit.spent} units remain`,
      };
    const strokes = oreWorkStrokes(p, localDeposit);
    for (let tries = 0; tries < 12; tries++) {
      const index = unit.oreCursor ?? 0,
        stroke = strokes[index];
      if (!stroke)
        return { status: 'No exposed ore remains at this workface · choose another vein' };
      try {
        const cut = this.cut(
          production,
          stroke.center,
          stroke.radius,
          false,
          `ore:${deposit.id}:${site.id}:${index}`,
          remote
        );
        if (cut.removedVolume <= 1e-6) {
          unit.oreCursor = index + 1;
          continue;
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
        return {
          status: `Ore workface blocked · ${error instanceof Error ? error.message : 'retry after terrain loads'}`,
        };
      }
    }
    return { status: 'Previously excavated access cleared · continuing toward ore' };
  }

  private sync() {
    if (!this.ready) return;
    const production = useProductionStore();
    if (!production.ready) return;
    const state = production.data.excavation;
    const manager = window.terrainManager;
    if (!manager) return;
    const origin = WorldManager.getGlobalPlayerPosition();
    const originKey = `${activeOreFrame()}:${origin.x}:${origin.z}`;
    const chunks = [...manager.loadedChunks.values()]
      .filter((c) => c.getMesh()?.isVisible)
      .map((c) => `${c.key}:${c.getMesh()?.uniqueId}`)
      .join('|');
    if (state === this.lastLedger && originKey === this.lastOrigin && chunks === this.lastChunks)
      return;
    // Distant work must not invalidate local geometry on every production tick.
    const local = Object.values(state?.patches ?? {}).filter(
      (p) =>
        (p.frame ?? 'raster') === activeOreFrame() &&
        manager.loadedChunks.has(manager.getChunkKey(p.chunkX, p.chunkZ))
    );
    const signature = JSON.stringify(local);
    if (
      signature === this.lastState &&
      originKey === this.lastOrigin &&
      chunks === this.lastChunks
    ) {
      this.lastLedger = state;
      return;
    }
    const live = new Set<string>();
    const nativeTops = new Set<string>();
    const byMesh = new Map<Mesh, SavedVolumePatch[]>();
    for (const patch of local) {
      if ((patch.frame ?? 'raster') !== activeOreFrame()) continue;
      const chunk = manager.loadedChunks.get(manager.getChunkKey(patch.chunkX, patch.chunkZ));
      const base = chunk?.getMesh();
      if (!base || !base.isVisible || base.isDisposed()) continue;
      live.add(patch.key);
      // Transit cylinders are checked for rock cover before committing. Keep the
      // original sunlit grid, normals and material unless a scoop could expose it.
      const sealed =
        patch.cuts.some((cut) => cut.axis) &&
        patch.cuts.every(
          (cut) => cut.axis || cut.center.y + cut.radius < Math.min(...patch.heights)
        );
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
      const sig = JSON.stringify(patch);
      let entry = this.meshes.get(patch.key);
      if (!entry || entry.signature !== sig) {
        // Build first; failure never removes the existing solid surface.
        const data = buildVolumePatch(patch);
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
        if (sealed) {
          // Keep the walls, underside and cavity. Drawing the duplicate top
          // would fight the native grid and cast rectangular sector shadows.
          const inside: number[] = [];
          for (let i = 0; i < data.indices.length; i += 3) {
            const a = data.indices[i],
              b = data.indices[i + 1],
              c = data.indices[i + 2];
            if (Math.max(cutDepth[a], cutDepth[b], cutDepth[c]) >= 0.002) inside.push(a, b, c);
          }
          vd.indices = inside;
        }
        vd.normals = normals;
        const uvs: number[] = [];
        for (let i = 0; i < data.positions.length; i += 3)
          uvs.push(data.positions[i] / 4, data.positions[i + 2] / 4);
        vd.uvs = uvs;
        vd.applyToMesh(mesh);
        mesh.setVerticesData('tbCutDepth', cutDepth, false, 1);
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
        // Native terrain receives the sun shadow map but does not cast onto
        // itself. Matching it prevents square self-shadows along the patch.
        entry = { mesh, signature: sig };
        this.meshes.set(patch.key, entry);
      }
      entry.mesh.position.copyFrom(orePointToEngine(patch.origin));
      entry.mesh.material = base.material ?? this.material;
      entry.mesh.computeWorldMatrix(true);
    }
    for (const [key, entry] of this.meshes)
      if (!live.has(key)) {
        entry.mesh.dispose();
        this.meshes.delete(key);
      }
    for (const [base, patches] of byMesh) {
      if (!this.originals.has(base)) this.originals.set(base, Array.from(base.getIndices() ?? []));
      const original = this.originals.get(base)!;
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
        const tri = original.slice(i, i + 3);
        const min = Math.min(...tri);
        // Native top triangles share their upper-left cell's minimum vertex index.
        if (tri.every((v) => v < resolution * resolution) && blocked.has(min)) continue;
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
        indices.push(...tri);
      }
      // Scatter is generated on the native height field. Only open cuts
      // displace gravel and outcrops. A tunnel with cover leaves them alone.
      const openings = new Map<string, { x: number; z: number; radius: number }>();
      for (const patch of patches) {
        const low = Math.min(...patch.heights);
        for (const { id, axis, center, radius } of patch.cuts) {
          if (axis || center.y + radius < low) continue;
          openings.set(id, {
            x: center.x - patch.chunkX * manager.getChunkSize(),
            z: center.z - patch.chunkZ * manager.getChunkSize(),
            radius,
          });
        }
      }
      base.metadata = {
        ...base.metadata,
        volumeSourceIndices: original,
        volumeFaceMap: faceMap,
        excavationOpenings: [...openings.values()],
      };
      base.setIndices(indices);
    }
    for (const [mesh, indices] of this.originals)
      if (mesh.isDisposed()) this.originals.delete(mesh);
      else if (!byMesh.has(mesh)) {
        mesh.setIndices(indices);
        delete mesh.metadata?.volumeSourceIndices;
        delete mesh.metadata?.volumeFaceMap;
        delete mesh.metadata?.excavationOpenings;
        this.originals.delete(mesh);
      }
    this.lastLedger = state;
    this.lastState = signature;
    this.lastOrigin = originKey;
    this.lastChunks = chunks;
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
