import { ColonyDraft } from '@/services/ColonySession';
import { initial } from '@/models/ColonyState';
import { driveTracks, deploymentIssue, type TrackMotion } from '@/models/machines/ExcavatorDrive';
import { registerPoint } from '@/models/terrain/GeologyRegistration';
import { quarryWorkStrokes, type QuarryPlan } from '@/models/terrain/QuarryPlan';
import { oreGeographicPoint } from '@/models/terrain/OreCoordinates';
import { quarryReserve } from '@/models/terrain/QuarryReserve';
import { roughBrushScale, roughBrushSeed } from '@/models/terrain/RoughBrush';
import { BACKHOE_STROKES, backhoeWorkKey } from '@/models/terrain/BackhoeWorkPlan';
import { computeTerrainSurfaceNormals } from '@/models/terrain/TerrainNormals';
import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { DOME, newBiosphere, newHabitat } from '@/models/biology/Biosphere';
import { VolumetricExcavationHandler } from '@/services/interactionHandlers/VolumetricExcavationHandler';
import { usePlayerStore } from '@/stores/playerStore';
import { useExcavationToolStore } from '@/stores/excavationToolStore';
import { newOreState, validOreState } from '@/models/terrain/UndergroundOre';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import {
  FreeCamera,
  Mesh,
  NullEngine,
  PickingInfo,
  Ray,
  Scene,
  StandardMaterial,
  Vector3,
  VertexData,
} from '@babylonjs/core';
import TerrainChunk from '@/models/terrain/TerrainChunk';
import { screeTransforms } from '@/models/terrain/Scree';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import { clearVolumeKernelCache, initVolumeKernel } from '@/models/terrain/VolumeKernel';
import WorldManager from '@/models/terrain/WorldManager';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import { type ExcavationService, startExcavation } from '@/services/ExcavationService';
import { presetPlan } from '@/models/building/FloorPlan';
import { intersectsExcavationSupport } from '@/models/terrain/ExcavationSupport';
import { isVolumeBrush, REGOLITH_VOLUME } from '@/models/terrain/ExcavationState';
import { planRoute, point, TOWER } from '@/services/DistrictRoutes';
import { boreTransit } from '@/services/TransitBore';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';
import { useInventoryStore } from '@/stores/inventoryStore';
import { toolTarget, type ToolSession } from '@/models/machines/ToolControl';
import { newExcavation } from '@/models/terrain/ExcavationState';
import {
  advanceProduction,
  newProduction,
  unitFor,
  restoreProduction,
  type ProductionSite,
} from '@/models/machines/Production';

type Chunk = {
  key: string;
  getMesh: () => Mesh;
  getMutablePositions: () => Float32Array;
  getResolution: () => number;
};
let engine: NullEngine;
let scene: Scene;
let service: ExcavationService;
let chunks: Map<string, Chunk>;
let originalManager: typeof window.terrainManager;
let originalOrigin: Vector3;

function makeChunk(cx = 0, cz = 0): Chunk {
  const buffers = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(17 * 17),
    chunkX: cx,
    chunkY: cz,
    chunkSize: 16,
    resolution: 17,
    heightScale: 1,
  });
  // Keep the production grid's indices and perimeter skirt while making exact ray assertions possible.
  for (let i = 0; i < buffers.positions.length; i += 3)
    buffers.positions[i + 1] = i / 3 < 17 * 17 ? 0 : -12;
  const mesh = new Mesh(`native:${cx}:${cz}`, scene);
  const data = new VertexData();
  data.positions = buffers.positions;
  data.indices = buffers.indices;
  data.uvs = buffers.uvs;
  const normals = computeTerrainSurfaceNormals(buffers.positions, buffers.indices, 17);
  data.normals = normals;
  data.applyToMesh(mesh, true);
  mesh.material = new StandardMaterial(`native-material:${cx}:${cz}`, scene);
  mesh.position.copyFrom(WorldManager.terrainToEngine(new Vector3(cx * 16, 0, cz * 16)));
  mesh.computeWorldMatrix(true);
  const chunk = {
    key: `${cx}:${cz}`,
    getMesh: () => mesh,
    getMutablePositions: () => buffers.positions,
    getResolution: () => 17,
  };
  mesh.metadata = { isTerrainChunk: true, terrainChunk: chunk };
  return chunk;
}

function sync() {
  scene.onBeforeRenderObservable.notifyObservers(scene);
}
function volumes(): Mesh[] {
  return scene.meshes.filter((mesh) => mesh.metadata?.volumetricTerrain) as Mesh[];
}
// Expected pole of the saved rough-v1 primitive, before scene conversion.
function roughPole(x: number, y: number, z: number, radius: number, axis: 'up' | 'down' | 'right') {
  const direction = axis === 'up' ? [0, 1, 0] : axis === 'down' ? [0, -1, 0] : [1, 0, 0];
  const scale = roughBrushScale(
    roughBrushSeed({ id: 'reference', center: { x, y, z }, radius }),
    ...(direction as [number, number, number])
  );
  return (axis === 'right' ? x : y) + (axis === 'down' ? -1 : 1) * radius * scale;
}
function commit(x = 4, y = -4, z = 4, radius = 2) {
  const production = useProductionStore();
  const result = service.cut(production.data, { x, y, z }, radius, true);
  production.data.excavation = result.state;
  sync();
  return result;
}

describe('ExcavationService real NullEngine integration', () => {
  beforeAll(async () => {
    await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
  });
  beforeEach(async () => {
    setActivePinia(createPinia());
    originalManager = window.terrainManager;
    originalOrigin = WorldManager.getGlobalPlayerPosition();
    // Engineering mesh fixtures below use legacy raster metric addresses.
    WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
    engine = new NullEngine();
    scene = new Scene(engine);
    chunks = new Map();
    chunks.set('0:0', makeChunk());
    window.terrainManager = {
      loadedChunks: chunks,
      getChunkSize: () => 16,
      getChunkKey: (x: number, z: number) => `${x}:${z}`,
      sampleHeightAtEngine: () => ({ y: 0 }),
    } as unknown as NonNullable<typeof window.terrainManager>;
    useProductionStore().ready = true;
    service = startExcavation(scene);
    await Promise.resolve();
  });
  afterEach(() => {
    scene.dispose();
    engine.dispose();
    vi.restoreAllMocks();
    window.terrainManager = originalManager;
    WorldManager.setGlobalPlayerPosition(originalOrigin);
    clearVolumeKernelCache();
  });

  it('backfills and re-digs a four-sector cavity with exact soil accounting and immutable native support', async () => {
    const state=newProduction();
    useProductionStore().data=state;
    const native=chunks.get('0:0')!.getMutablePositions().slice();
    const center={x:8,y:-1,z:8};
    const excavated=service.cut(state,center,2,true,'initial-cave');
    state.excavation={...excavated.state,manualRemainder:0};
    state.ore=excavated.ore;
    const cutIDs=Object.values(state.excavation.patches).flatMap(p => p.cuts.map(c => c.id));
    const reserves=JSON.stringify(state.ore);
    const request={id:'paid-fill',center:{x:8,y:-2.8,z:8},radius:1.65,verticalScale:0.35/1.65};
    const quote=await service.prepareBackfill(state,request);
    const filled=service.backfill(state,request);
    expect(filled.addedVolume).toBeGreaterThan(0.01);
    expect(filled.addedVolume).toBeCloseTo(quote.addedVolume,6);
    expect(filled.regolith).toBe(quote.regolith);
    expect(filled.regolith*4-filled.addedVolume).toBeCloseTo(filled.state.manualRemainder,6);
    expect(Object.values(filled.state.patches).flatMap(p => p.cuts.map(c => c.id))).toEqual(cutIDs);
    expect(JSON.stringify(state.ore)).toBe(reserves);
    state.excavation=filled.state;
    expect(service.backfill(state,request).addedVolume).toBe(0);
    const restored=restoreProduction(JSON.parse(JSON.stringify(state)));
    expect(restored.excavation).toEqual(state.excavation);
    clearVolumeKernelCache();
    const removed=service.cut(restored,center,2,true,'redig-fill');
    expect(removed.removedVolume).toBeCloseTo(filled.addedVolume,5);
    expect(removed.regolith*4+removed.state.manualRemainder).toBeCloseTo(filled.regolith*4,5);
    expect(removed.ore).toEqual(state.ore);
    expect(Array.from(chunks.get('0:0')!.getMutablePositions())).toEqual(Array.from(native));
    expect(Object.keys(filled.state.patches)).toHaveLength(4);
  });

  it('shovels a loaded saved cave below24m across a sector seam without widening the auger limit',()=>{
    const state=newProduction(),center={x:8,y:-30,z:8};
    const patches=service.sectors({id:'layout',center:{x:8,y:-1,z:8},radius:2},newExcavation())
      .map(p=>({...p,origin:{...p.origin,y:-70},cuts:[{id:'saved-deep-cave',center,radius:2}]}));
    state.excavation={...newExcavation(),patches:Object.fromEntries(patches.map(p=>[p.key,p]))};
    useProductionStore().data=state;sync();
    const face=scene.metadata.excavationSurfaces[0] as Mesh;
    expect(face?.metadata?.patchKey).toBeTruthy();
    const floor={x:8,y:-31.65,z:8};
    expect(()=>service.cut(state,floor,0.65,true,'ordinary-deep')).toThrow(/24 m/);
    expect(()=>service.cut(state,floor,2,true,'oversize',undefined,undefined,false,undefined,face.metadata.patchKey)).toThrow(/loaded cavity/);
    expect(()=>service.cut(state,floor,0.65,true,'stale',undefined,undefined,false,undefined,'missing')).toThrow(/loaded cavity/);
    const removed=service.cut(state,floor,0.65,true,'contact-shovel',undefined,undefined,false,undefined,face.metadata.patchKey);
    expect(removed.removedVolume).toBeGreaterThan(0.01);
    expect(Object.values(removed.state.patches).filter(p=>p.cuts.some(c=>c.id==='contact-shovel')).length).toBeGreaterThan(1);
    state.excavation=removed.state;state.ore=removed.ore;sync();
    const wallPoint={x:9.7,y:-30,z:8},wall=(scene.metadata.excavationSurfaces as Mesh[]).find(m=>{
      m.computeWorldMatrix();const b=m.getBoundingInfo().boundingBox;
      return b.minimumWorld.x<=wallPoint.x && b.maximumWorld.x>=wallPoint.x;
    })!;
    const deepWall=service.cut(state,wallPoint,0.65,true,'contact-wall',undefined,undefined,false,undefined,wall.metadata.patchKey);
    expect(deepWall.removedVolume).toBeGreaterThan(0.01);
    const restored=restoreProduction(JSON.parse(JSON.stringify({...state,excavation:deepWall.state,ore:deepWall.ore})));
    expect(restored.excavation).toEqual(deepWall.state);
    expect(restored.ore).toEqual(deepWall.ore);
  });

  it('breaches the surface and joins paid lift sections without a terrain cap or duplicate spoil', () => {
    const state = newProduction(),
      unit = unitFor(state, 'shaft');
    useProductionStore().data = state;
    const base = { x: 6, y: -0.05, z: -26 };
    unit.quarryPlan = {
      version: 1,
      id: 'shaft',
      frame: 'raster',
      base,
      surfaceY: base.y,
      yaw: 0,
      stageDepth: 6,
      registration: registerPoint('shaft', base, 'raster', base.y),
      opening: [
        { x: -1, z: -23 },
        { x: 13, z: -23 },
        { x: 13, z: 10 },
        { x: -1, z: 10 },
      ],
      mine: { version: 1, pattern: 'spiral', depth: 60 },
    };
    unit.mine = {
      enabled: true,
      frontier: 0,
      lift: { sections: 15, built: 0, assembly: 8, parcels: [] },
    };
    const site: ProductionSite = {
      id: 'shaft',
      blueprintId: 'excavator_01',
      position: base,
      globalPosition: base,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
    };
    expect(service.extendMineLift(site, state, 0, 4).ready).toBe(true);
    sync();
    expect(unit.mine.lift!.parcels).toHaveLength(1);
    const ray = new Ray(new Vector3(9.4, -3.8, 6), Vector3.Up(), 4);
    const faces = scene.meshes.filter((m) => m.metadata?.volumetricTerrain);
    expect(faces.length).toBeGreaterThan(0);
    expect(faces.some((m) => ray.intersectsMesh(m, false).hit)).toBe(false);
    const volume = state.excavation!.removedVolume;
    expect(service.extendMineLift(site, state, 0, 4).ready).toBe(true);
    expect(state.excavation!.removedVolume).toBeCloseTo(volume);
    expect(unit.mine.lift!.parcels).toHaveLength(1);
    const extended = service.extendMineLift(site, state, 4, 8);
    expect(extended.ready, extended.status).toBe(true);
    sync();
    const joined = new Ray(new Vector3(9.4, -7.8, 6), Vector3.Up(), 8);
    expect(
      scene.meshes
        .filter((m) => m.metadata?.volumetricTerrain)
        .some((m) => joined.intersectsMesh(m, false).hit)
    ).toBe(false);
    const saved=restoreProduction(JSON.parse(JSON.stringify(state)));
    const mergedVolume=saved.excavation!.removedVolume;
    const loads=saved.units.shaft.mine!.lift!.parcels.length;
    expect(service.extendMineLift(site,saved,0,4).ready).toBe(true);
    expect(saved.excavation!.removedVolume).toBeCloseTo(mergedVolume);
    expect(saved.units.shaft.mine!.lift!.parcels).toHaveLength(loads);
  });
  it.each(['native', 'registered'] as const)(
    'keeps %s opening scatter exclusions live across repeated cuts and JSON restore',
    (frame) => {
      const base = chunks.get('0:0')!.getMesh(),
        positions = chunks.get('0:0')!.getMutablePositions();
      const splat = new Uint8Array(64 * 64 * 4);
      const scatter = (clearances = base.metadata?.excavationOpenings ?? []) =>
        screeTransforms('0_0', positions, 17, splat, 64, clearances);
      const initial = scatter(),
        candidates = [];
      for (let i = 0; i < initial.length; i += 16)
        if (
          initial[i + 12] >= 4 &&
          initial[i + 12] <= 6 &&
          initial[i + 14] >= 4 &&
          initial[i + 14] <= 6
        )
          candidates.push({ x: initial[i + 12], z: initial[i + 14] });
      expect(candidates.length).toBeGreaterThan(0);
      const target = candidates[0],
        production = useProductionStore();
      if (frame === 'native') {
        commit(target.x, -5, target.z, 1.5);
        expect(scatter()).toEqual(initial); // A covered roof keeps its original stones.
        commit(target.x, -0.5, target.z, 1.5); // Same native sector; footprint alone is unchanged.
      } else {
        const source = {
          key: 'old-cap',
          frame: 'north' as const,
          chunkX: -1,
          chunkZ: 0,
          gridX: 12,
          gridZ: 0,
          resolution: 17,
          origin: { x: -4, y: -32, z: 0 },
          width: 8,
          depth: 8,
          nx: 9,
          nz: 9,
          heights: Array(81).fill(0),
          cuts: [{ id: 'paid-open-sphere', center: { x: 0, y: -0.5, z: 4 }, radius: 1.5 }],
          registration: {
            version: 1 as const,
            id: 'old-anchor',
            origin: { x: 0, z: 4 },
            geographic: { ...target },
            surfaceY: 0,
          },
        };
        production.data.excavation = {
          ...newExcavation(),
          patches: { [source.key]: source },
          removedVolume: 17.25,
          manualRemainder: 0.75,
        };
        sync();
      }
      const saved = JSON.stringify(production.data),
        before = Array.from(initial),
        after = Array.from(scatter());
      expect(
        base.metadata?.excavationOpenings?.some(
          (p: { x: number; z: number; radius: number }) =>
            Math.hypot(p.x - target.x, p.z - target.z) < 0.001 && p.radius >= 1.5
        )
      ).toBe(true);
      expect(after.length).toBeGreaterThan(0);
      expect(after.length).toBeLessThan(before.length);
      const originals = new Set(
        Array.from({ length: before.length / 16 }, (_, i) =>
          before.slice(i * 16, i * 16 + 16).join(',')
        )
      );
      for (let i = 0; i < after.length; i += 16)
        expect(originals.has(after.slice(i, i + 16).join(','))).toBe(true);
      const identity = base.metadata.excavationOpenings;
      sync();
      expect(base.metadata.excavationOpenings).toBe(identity);
      production.data = JSON.parse(saved);
      sync();
      expect(Array.from(scatter())).toEqual(after);
      expect(JSON.stringify(production.data)).toBe(saved);
      production.data.excavation = newExcavation();
      sync();
      expect(base.metadata.excavationOpenings).toBeUndefined();
    }
  );

  it('charges the manual arm, cuts once, changes pitch at the same mouth and preserves the cave after reload', () => {
    const anchor = { x: 7, y: 0, z: 4 };
    const site = {
      id: 'excavator',
      blueprintId: 'excavator_01',
      position: anchor,
      globalPosition: anchor,
    };
    let p = newProduction();
    const shot = { tool: 'bore' as const, heading: 180, reach: 5, pitch: 30 };
    const control: ToolSession = { id: site.id };
    const tick = (power = 1) =>
      advanceProduction(
        p,
        [site],
        () => power,
        {},
        {
          engineOrigin: { x: 0, z: 0 },
          ground: { sample: () => 0, obstacles: [] },
          control,
          operate: (s, state, aim) => service.operate(s, state, aim),
        }
      );
    for (let i = 0; i < 6; i++) tick(0);
    expect(p.units[site.id].progress).toBe(0);
    for (let i = 0; i < 8; i++) tick();
    expect(p.units[site.id].progress).toBe(5);
    expect(p.groundSpent).toEqual({});
    control.shot = shot;
    tick();
    expect(control.result?.credited).toBe(true);
    expect(p.units[site.id].stock.regolith).toBe(1);
    p = restoreProduction(JSON.parse(JSON.stringify(p)));
    const tilted = { ...shot, pitch: 50 };
    const next = toolTarget(anchor, p, site.id, tilted)!;
    expect(next.index).toBe(1);
    expect(next.center.y).toBeLessThan(-1.4);
    control.shot = tilted;
    for (let i = 0; i < 5; i++) tick();
    expect(p.units[site.id].stock.regolith).toBe(2);
    expect(Object.values(p.groundSpent)).toEqual([2]);
    expect(toolTarget(anchor, p, site.id, tilted)?.index).toBe(2);
    const volume = p.excavation!.removedVolume;
    p.units[site.id].stock.regolith = 32;
    for (let i = 0; i < 10; i++) tick();
    expect(p.excavation!.removedVolume).toBe(volume);
  });

  it('clips automated brushes at the raster edge and still waits for absent in-bounds grids', () => {
    const p = newProduction();
    const edge = service.cut(p, { x: 0.5, y: -0.5, z: 0.5 }, 1.4, false, 'edge', undefined, true);
    expect(edge.removedVolume).toBeGreaterThan(0);
    expect(edge.regolithVolume).toBeCloseTo(edge.removedVolume, 6);
    expect(Object.values(edge.state.patches).every((s) => s.chunkX >= 0 && s.chunkZ >= 0)).toBe(
      true
    );
    p.excavation = edge.state;
    const before = JSON.stringify(p);
    expect(() =>
      service.cut(p, { x: 15.5, y: -0.5, z: 8 }, 1.4, false, 'missing', undefined, true)
    ).toThrow();
    expect(JSON.stringify(p)).toBe(before);

    const site = { id: 'miner', blueprintId: 'excavator_01', position: { x: 6, y: 0, z: 6 } };
    const work = newProduction();
    const stroke = service.automateWork(site, work, true);
    expect(stroke.worked).toBe(true);
    expect(work.excavation!.removedVolume).toBeGreaterThan(0);
    const spoil = Object.values(work.excavation!.autoRemainder ?? {}).reduce(
      (sum, n) => sum + n,
      0
    );
    expect(spoil + (stroke.itemReady ? REGOLITH_VOLUME : 0)).toBeCloseTo(
      work.excavation!.removedVolume,
      6
    );
  });

  describe('B1 transit bore', () => {
    beforeEach(() => {
      vi.stubGlobal('scene', scene);
      chunks.set('1:0', makeChunk(1, 0));
      chunks.set('2:0', makeChunk(2, 0));
    });
    afterEach(() => vi.unstubAllGlobals());

    function route(rise = 0) {
      const towers = [4, 30].map((x, i) => ({
        id: 'court-' + i,
        blueprintId: TOWER,
        floorPlan: presetPlan(),
        position: { x, y: i * rise, z: 4 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: 'surveyor',
      }));
      useBuildingStore().placedBuildings = towers;
      const preview = planRoute(towers, () => 0, {
        from: 'court-0',
        to: 'court-1',
        levelA: -1,
        levelB: -1,
        kind: 'tube',
        rise: 0,
        roadLift: 0,
      });
      if (!preview.link) throw new Error(preview.error);
      return preview.link;
    }

    it('bores sloped rock across sectors and streams the sealed chambers back from a save', () => {
      const line = route(1.4);
      const state = newProduction();
      state.excavation = service.cut(state, { x: 15, y: -4.5, z: 4 }, 1, true).state;
      const manual = state.excavation.manualRemainder;
      const ore = structuredClone(state.ore);
      boreTransit(state, line);
      expect(state.excavation.manualRemainder).toBe(manual);
      expect(state.ore).toEqual(ore);
      expect(Object.keys(state.excavation.patches).length).toBeGreaterThan(3);
      expect(state.excavation.patches['0:0:8:0'].cuts[0].axis).toBeUndefined();
      const snapshot = JSON.stringify(state);
      boreTransit(state, line);
      expect(JSON.stringify(state)).toBe(snapshot);
      const restored = restoreProduction(JSON.parse(snapshot));
      const geometry = (value: unknown) =>
        JSON.parse(JSON.stringify(value, (k, v) => (k === 'registration' ? undefined : v)));
      expect(geometry(restored.excavation)).toEqual(geometry(state.excavation));
      expect(
        intersectsExcavationSupport(restored.excavation, [
          { x: 10, z: 4, radius: 0.55, top: 3, bottom: -40 },
        ])
      ).toBe(true);

      clearVolumeKernelCache();
      useProductionStore().data = restored;
      sync();
      // A ray spanning the entire passage must not hit the former inter-sector walls.
      const travel = point(line, 0).add(new Vector3(0, 1.3, 0));
      const bearing = new Vector3(1, line.slope, 0).normalize();
      expect(scene.pickWithRay(new Ray(travel, bearing, line.length + 0.1))?.hit).toBe(false);
      for (const d of [2.3, 9.9, 17, 19]) {
        const center = point(line, d).add(new Vector3(0, 1.3, 0));
        for (const direction of [Vector3.Up(), Vector3.Down(), Vector3.Forward()]) {
          const hit = scene.pickWithRay(new Ray(center, direction, 4));
          expect(hit?.pickedMesh?.metadata?.volumetricTerrain).toBe(true);
          expect(hit?.distance).toBeCloseTo(2.05, 1);
        }
        const surface = new Vector3(center.x, 2, center.z);
        expect(scene.pickWithRay(new Ray(surface, Vector3.Down(), 10))?.distance).toBeCloseTo(2, 5);
      }
      for (const { position: p } of [line.a, line.b]) {
        const corner = new Vector3(p.x + 2.29, p.y - 5, p.z + 2.29);
        expect(scene.pickWithRay(new Ray(corner, Vector3.Up(), 4))?.distance).toBeCloseTo(2.7, 4);
      }
      const sample = point(line, 9).add(new Vector3(0, 1.3, 0));
      const cut = service.cut(restored, { x: sample.x, y: sample.y, z: sample.z }, 1.8, true);
      expect(cut.removedVolume).toBe(0);
      expect(cut.regolith).toBe(0);
    });

    it('leaves native B1 lighting and picking intact until a surface excavation breaks through', () => {
      const line = route(1.4);
      const state = newProduction();
      const native = [...chunks.values()].map((chunk) => chunk.getMesh());
      const topCount = 16 * 16 * 6;
      const topFaces = (mesh: Mesh) => Array.from(mesh.getIndices()?.slice(0, topCount) ?? []);
      const tops = native.map(topFaces);
      const normals = native.map((mesh) => mesh.getVerticesData('normal')?.slice());
      boreTransit(state, line);
      useProductionStore().data = state;
      sync();
      for (const [i, mesh] of native.entries()) {
        expect(topFaces(mesh)).toEqual(tops[i]);
        expect(mesh.getVerticesData('normal')).toEqual(normals[i]);
      }
      const ray = new Ray(new Vector3(14.25, 3, 4.15), Vector3.Down(), 10);
      expect(pickWorldRay(scene, ray, () => true)?.pickedMesh).toBe(native[0]);
      // No coplanar duplicate cap on the bore, but keep the cavity ceiling.
      const roof = scene.pickWithRay(ray, (m) => !!m.metadata?.volumetricTerrain);
      expect(roof?.distance).toBeGreaterThan(4);
      state.excavation = service.cut(state, { x: 14.25, y: 0, z: 4.15 }, 1, true).state;
      sync();
      const pit = pickWorldRay(scene, ray, () => true);
      expect(pit?.pickedMesh?.metadata?.volumetricTerrain).toBe(true);
      expect(pit?.pickedPoint?.y).toBeCloseTo(roughPole(14.25, 0, 4.15, 1, 'down'), 3);
      const intact = new Ray(new Vector3(18.25, 3, 4.15), Vector3.Down(), 10);
      expect(pickWorldRay(scene, intact, () => true)?.pickedMesh).toBe(native[1]);
    });

    it('rejects an unsupported span, buried ore and missing terrain without partial cuts', () => {
      const line = route();
      const state = newProduction();
      const original = structuredClone(state);
      const buildings = useBuildingStore().placedBuildings;
      buildings.push({ ...line.a, id: 'obstacle', position: { x: 15, y: 0, z: 4 } });
      expect(() => boreTransit(state, line)).toThrow(/footings/);
      buildings.pop();
      expect(state).toEqual(original);
      state.ore = newOreState();
      state.ore.deposits['ore-v1:raster:0:0'] = {
        id: 'ore-v1:raster:0:0',
        center: { x: 15, y: -6, z: 6 },
        surfaceY: 0,
        radius: 3.5,
        capacity: 48,
        spent: 0,
        itemId: 'iron_ore',
      };
      const before = structuredClone(state);
      expect(() => boreTransit(state, line)).toThrow(/iron vein/);
      expect(state).toEqual(before);
      const positions = chunks.get('0:0')?.getMutablePositions();
      if (!positions) throw new Error('Missing test terrain');
      positions[(4 * 17 + 14) * 3 + 1] = -2.9;
      expect(() => boreTransit(state, line)).toThrow(/rock/);
      expect(state).toEqual(before);
      positions[(4 * 17 + 14) * 3 + 1] = 19;
      expect(() => boreTransit(state, line)).toThrow(/24 m/);
      expect(state).toEqual(before);
      chunks.delete('1:0');
      expect(() => boreTransit(state, line)).toThrow(/terrain to load/);
      expect(state).toEqual(before);
      expect(volumes()).toHaveLength(0);
    });

    it('rejects missing doors or malformed cylinder axes before touching the terrain', () => {
      const state = newProduction();
      const line = route();
      expect(() => boreTransit(state, { ...line, length: line.length - 1 })).toThrow(/doors/);
      expect(() => boreTransit(state, { ...line, levelA: 1 })).toThrow(/B1/);
      const center = { x: 0, y: 0, z: 0 };
      for (const x of [0, NaN, Infinity, 65]) {
        expect(isVolumeBrush({ id: 'bad', center, radius: 2, axis: { x, y: 0, z: 0 } })).toBe(
          false
        );
      }
    });
  });

  it('keeps the native mask across unrelated chunk loads and rebuilds it for a new cut', () => {
    const base = chunks.get('0:0')?.getMesh();
    if (!base) throw new Error('Missing terrain');
    commit();
    const count = base.getTotalIndices();
    const upload = vi.spyOn(base, 'setIndices');
    chunks.set('2:0', makeChunk(2, 0));
    sync();
    expect(upload).not.toHaveBeenCalled();
    commit(12, -4, 4);
    expect(upload).toHaveBeenCalledTimes(1);
    expect(base.getTotalIndices()).toBeLessThan(count);
  });

  it.each([
    { name: 'single scoop', cuts: [8] },
    { name: 'overlapping scoops', cuts: [5.8, 10.2] },
  ])('stitches cut-face normals for $name across sector boundaries', ({ cuts }) => {
    for (const x of cuts) commit(x, -1, 8, 3);
    const shared = new Map<string, { mesh: Mesh; normal: number[]; ao: number }[]>();
    for (const mesh of volumes()) {
      const p = mesh.getVerticesData('position')!,
        n = mesh.getVerticesData('normal')!,
        d = mesh.getVerticesData('tbCutDepth')!;
      for (let v = 0; v < d.length; v++) {
        const x = p[v * 3] + mesh.position.x,
          y = p[v * 3 + 1] + mesh.position.y,
          z = p[v * 3 + 2] + mesh.position.z;
        if (d[v] < 0.03 || y < -5 || (Math.abs(x - 8) > 1e-4 && Math.abs(z - 8) > 1e-4)) continue;
        const key = [x, y, z].map((q) => Math.round(q * 10000)).join(':');
        const list = shared.get(key) ?? [];
        list.push({
          mesh,
          normal: Array.from(n.slice(v * 3, v * 3 + 3)),
          ao: 1,
        });
        shared.set(key, list);
      }
    }
    let count = 0,
      maxError = 0,
      maxAOError = 0;
    for (const entries of shared.values())
      for (let i = 0; i < entries.length; i++)
        for (let j = i + 1; j < entries.length; j++) {
          if (entries[i].mesh === entries[j].mesh) continue;
          count++;
          maxAOError = Math.max(maxAOError, Math.abs(entries[i].ao - entries[j].ao));
          for (let k = 0; k < 3; k++)
            maxError = Math.max(maxError, Math.abs(entries[i].normal[k] - entries[j].normal[k]));
        }
    console.log('cave cut normal continuity', { count, maxError, maxAOError });
    expect(count).toBeGreaterThan(10);
    expect(maxError).toBeLessThan(0.0001);
    expect(maxAOError).toBeLessThan(0.0001);
  });

  it('relights the intact top when a neighbour stitches between two quarry cuts', () => {
    const base = chunks.get('0:0');
    if (!base) throw new Error('Missing native terrain');
    commit(4, -0.45, 4, 1.4);
    const mesh = base.getMesh();
    const drawCount = mesh.getTotalIndices();
    const chunk = Object.assign(Object.create(TerrainChunk.prototype), { mesh, resolution: 17 });
    chunk.commitStitchedPositions(base.getMutablePositions());
    expect(mesh.getTotalIndices()).toBe(drawCount);
    commit(6, -0.45, 4, 1.4);
    const top = volumes()[0];
    const normals = top.getVerticesData('normal');
    const depth = top.getVerticesData('tbCutDepth');
    if (!normals || !depth) throw new Error('Missing volume lighting');
    let count = 0;
    for (let i = 0; i < depth.length; i++) {
      if (depth[i] >= 0.002) continue;
      count++;
      expect(normals[3 * i + 1]).toBeCloseTo(1, 5);
    }
    expect(count).toBeGreaterThan(5);
  });

  it('clears surface rocks at an open shaft, leaving the roof over a buried cavity untouched', () => {
    const base = chunks.get('0:0')!.getMesh();
    commit(4, -4, 4, 1.4);
    expect(base.metadata.excavationOpenings).toEqual([]);
    commit(8, -0.35, 8, 1.4);
    expect(base.metadata.excavationOpenings).toEqual([{ x: 8, z: 8, radius: 1.4 }]);
    useProductionStore().data.excavation = newExcavation();
    sync();
    expect(base.metadata.excavationOpenings).toBeUndefined();
  });

  it('masks replaced top triangles and their boundary skirts and picks a retained cave ceiling', () => {
    const base = chunks.get('0:0')!.getMesh();
    const before = base.getTotalIndices();
    commit();
    // The southwest 8×8 sector replaces 128 top triangles plus eight skirt quads on each exposed edge.
    expect(base.getTotalIndices()).toBe(before - 8 * 8 * 6 - 2 * 8 * 6);
    expect(volumes()).toHaveLength(1);
    const volume = volumes()[0];
    expect(volume.checkCollisions).toBe(true);
    expect(volume.isPickable).toBe(true);
    const hit = scene.pickWithRay(new Ray(new Vector3(4, -4, 4), Vector3.Up(), 10));
    expect(hit?.pickedMesh).toBe(volume);
    expect(hit?.pickedPoint?.y).toBeCloseTo(roughPole(4, -4, 4, 2, 'up'), 4);
    expect(hit?.getNormal(true, false)?.length()).toBeCloseTo(1, 6);
    const fromAbove = scene.pickWithRay(new Ray(new Vector3(4, 4, 4), Vector3.Down(), 10));
    expect(fromAbove?.pickedPoint?.y).toBeCloseTo(0, 4);
    const nativeRay = new Ray(new Vector3(12.2, 4, 12.3), Vector3.Down(), 10);
    const mapped = pickWorldRay(scene, nativeRay, () => true);
    expect(mapped?.pickedMesh).toBe(base);
    expect(mapped?.faceId).toBeGreaterThanOrEqual(0);
    expect(mapped?.faceId).toBeLessThan(base.getTotalIndices() / 3);
    expect(mapped?.faceId).toBe(scene.pickWithRay(nativeRay)?.faceId);
    expect(mapped?.getNormal(true, false)?.length()).toBeCloseTo(1, 6);
  });

  it('picks the shaft floor through its entrance instead of the old heightfield surface', () => {
    commit(4, 0, 4);
    const hit = scene.pickWithRay(new Ray(new Vector3(4, 4, 4), Vector3.Down(), 20));
    expect(hit?.pickedMesh?.metadata?.volumetricTerrain).toBe(true);
    expect(hit?.pickedPoint?.y).toBeCloseTo(roughPole(4, 0, 4, 2, 'down'), 4);
  });

  it('shares the native material and marks intact tops separately from cave floors and ceilings', () => {
    commit();
    const volume = volumes()[0];
    expect(volume.material).toBe(chunks.get('0:0')!.getMesh().material);
    expect(volume.metadata.nativeTerrainOffset).toEqual({ x: 0, y: -32, z: 0 });
    const positions = volume.getVerticesData('position')!;
    const normals = volume.getVerticesData('normal')!;
    const depths = volume.getVerticesData('tbCutDepth')!;
    expect(depths).toHaveLength(positions.length / 3);
    let tops = 0,
      floors = 0,
      ceilings = 0;
    for (let i = 0; i < positions.length; i += 3) {
      const depth = depths[i / 3];
      const worldY = positions[i + 1] + volume.position.y;
      expect(Number.isFinite(depth)).toBe(true);
      expect(depth).toBeGreaterThanOrEqual(0);
      if (Math.abs(worldY) < 1e-5) {
        tops++;
        expect(depth).toBeCloseTo(0, 6);
        expect(normals[i + 1]).toBeCloseTo(1, 6);
      }
      if (Math.abs(positions[i] - 4) < 1e-5 && Math.abs(positions[i + 2] - 4) < 1e-5) {
        if (Math.abs(worldY - roughPole(4, -4, 4, 2, 'down')) < 1e-5) {
          floors++;
          expect(depth).toBeCloseTo(-worldY, 5);
        }
        if (Math.abs(worldY - roughPole(4, -4, 4, 2, 'up')) < 1e-5) {
          ceilings++;
          expect(depth).toBeCloseTo(-worldY, 5);
        }
      }
    }
    expect(tops).toBeGreaterThan(0);
    expect(floors).toBeGreaterThan(0);
    expect(ceilings).toBeGreaterThan(0);
  });

  it('keeps native ground until the new bore shader can render, without another cut', () => {
    scene.activeCamera = new FreeCamera('work camera', new Vector3(0, 3, 0), scene);
    let ready = false;
    const original = Mesh.prototype.isReady;
    vi.spyOn(Mesh.prototype, 'isReady').mockImplementation(function (this: Mesh, full, instances) {
      if (this.metadata?.volumetricTerrain && full) return ready;
      return original.call(this, full, instances);
    });
    const base = chunks.get('0:0')?.getMesh();
    if (!base) throw Error('Missing test ground');
    commit(4, -0.45, 4, 1.4);
    const coversMouth = () =>
      new Ray(new Vector3(4, 2, 4), Vector3.Down(), 2.1).intersectsMesh(base).hit;
    expect(coversMouth()).toBe(true);
    sync();
    expect(coversMouth()).toBe(true);
    ready = true;
    sync();
    expect(coversMouth()).toBe(false);
    expect(volumes()).toHaveLength(1);
  });

  it('masks two adjoining sectors and leaves identical ceiling heights across their seam', () => {
    const base = chunks.get('0:0')!.getMesh();
    const before = base.getTotalIndices();
    const result = commit(8, -4, 4);
    expect(volumes()).toHaveLength(2);
    // The southern half-chunk replaces south(16), west(8), and east(8) skirt quads.
    expect(base.getTotalIndices()).toBe(before - 2 * 8 * 8 * 6 - 4 * 8 * 6);
    expect(Object.keys(result.state.patches)).toHaveLength(2);
    for (const x of [7.999, 8.001]) {
      const hit = scene.pickWithRay(new Ray(new Vector3(x, -4, 4), Vector3.Up(), 10));
      expect(hit?.pickedPoint?.y).toBeCloseTo(roughPole(8, -4, 4, 2, 'up'), 2);
    }
  });

  it('opens a cross-chunk tunnel through the native border skirts for scene and accelerated rays', () => {
    chunks.set('1:0', makeChunk(1, 0));
    const bases = [chunks.get('0:0')!.getMesh(), chunks.get('1:0')!.getMesh()];
    const original = bases.map((base) => base.getTotalIndices());
    commit(16, -4, 4);
    expect(volumes()).toHaveLength(2);
    for (let i = 0; i < bases.length; i++) {
      // Each replacement touches the south edge and one side of the shared chunk boundary.
      expect(bases[i].getTotalIndices()).toBe(original[i] - 8 * 8 * 6 - 2 * 8 * 6);
      expect(bases[i].metadata.volumeFaceMap).toBeInstanceOf(Int32Array);
    }
    const across = new Ray(new Vector3(14.5, -4, 4), Vector3.Right(), 3);
    expect(scene.pickWithRay(across)?.hit).toBe(false);
    expect(pickWorldRay(scene, across, () => true)?.hit ?? false).toBe(false);
    const wall = pickWorldRay(
      scene,
      new Ray(new Vector3(14.5, -4, 4), Vector3.Right(), 5),
      () => true
    );
    expect(wall?.pickedPoint?.x).toBeCloseTo(roughPole(16, -4, 4, 2, 'right'), 4);
    expect(wall?.pickedMesh?.metadata?.volumetricTerrain).toBe(true);
    expect(wall?.getNormal(true, false)?.length()).toBeCloseTo(1, 6);
  });

  it('rebases cavity meshes and restores terrain when chunks unload and reload from JSON', () => {
    commit();
    expect(volumes()[0].material).toBe(chunks.get('0:0')!.getMesh().material);
    const saved = JSON.stringify(useProductionStore().data);
    const base = chunks.get('0:0')!.getMesh();
    WorldManager.setGlobalPlayerPosition(new Vector3(100, 0, 200), 'raster');
    base.position.set(-100, 0, -200);
    base.computeWorldMatrix(true);
    sync();
    expect(volumes()[0].material).toBe(base.material);
    expect(volumes()[0].position.x).toBe(-100);
    expect(volumes()[0].position.z).toBe(-200);
    const hit = scene.pickWithRay(new Ray(new Vector3(-96, -4, -196), Vector3.Up(), 10));
    expect(hit?.pickedPoint?.y).toBeCloseTo(roughPole(4, -4, 4, 2, 'up'), 4);
    chunks.clear();
    sync();
    expect(volumes()).toHaveLength(0);
    expect(base.getTotalIndices()).toBe(16 * 16 * 6 + 4 * 16 * 6);
    base.dispose();
    chunks.set('0:0', makeChunk());
    useProductionStore().data = JSON.parse(saved);
    sync();
    expect(volumes()[0].material).toBe(chunks.get('0:0')!.getMesh().material);
    expect(volumes()).toHaveLength(1);
    expect(chunks.get('0:0')!.getMesh().getTotalIndices()).toBe(
      16 * 16 * 6 + 4 * 16 * 6 - 8 * 8 * 6 - 2 * 8 * 6
    );
  });

  it('restores original native indices during disposal', () => {
    const base = chunks.get('0:0')!.getMesh();
    const original = Array.from(base.getIndices()!);
    commit();
    let restored: number[] = [];
    scene.onDisposeObservable.add(() => {
      restored = Array.from(base.getIndices()!);
    });
    scene.dispose();
    expect(restored).toEqual(original);
  });

  it('keeps geometry and payout unchanged for duplicate cuts and a failed transaction', async () => {
    const result = commit();
    const store = useProductionStore();
    const before = JSON.stringify(store.data);
    const duplicate = service.cut(store.data, { x: 4, y: -4, z: 4 }, 2, true);
    expect(duplicate.removedVolume).toBe(0);
    expect(duplicate.regolith).toBe(0);
    const originalMesh = volumes()[0];
    vi.spyOn(useInventoryStore(), 'productionTransaction').mockImplementation(
      async (_id, operation) => {
        const production = JSON.parse(before);
        operation({ production, items: [], colony: new ColonyDraft(initial()), polarSpent: {} });
        return { success: false, message: 'Simulated disk failure' };
      }
    );
    const success = await store.transact((draft) => {
      draft.production.excavation = service.cut(
        draft.production,
        { x: 6, y: -4, z: 4 },
        2,
        true
      ).state;
      return 'cut';
    });
    sync();
    expect(success).toBe(false);
    expect(JSON.stringify(store.data)).toBe(before);
    expect(volumes()[0]).toBe(originalMesh);
    expect(result.regolith).toBeGreaterThan(0);
  });

  it('warns before an overlapping root cut and charges both mats only on a committed, fresh scoop', async () => {
    const pack = useInventoryStore(),
      store = useProductionStore(),
      tool = useExcavationToolStore();
    const player = 'root-cut';
    usePlayerStore().setPlayerId(player);
    await pack.initializeInventory(player);
    const db = await openDB('game-inventory');
    await db.delete('player-inventories', 'terraform-production-v1');
    await db.put('player-inventories', [], player);
    db.close();
    const sites = (useBuildingStore().placedBuildings = [1, 15, 29].map((x, i) => ({
      id: 'root' + i,
      blueprintId: DOME,
      position: { x: x - 100, y: 0, z: 1 },
      globalPosition: { x, y: 0, z: 1 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: player,
    })));
    expect(
      await store.transact(({ production }) => {
        const bio = (production.biology = newBiosphere());
        for (const site of sites) bio.beds[site.id] = { ...newHabitat(site.id), growth: 1 };
        return '';
      })
    ).toBe(true);
    WorldManager.setGlobalPlayerPosition(new Vector3(100, 0, 100), 'raster');
    vi.stubGlobal('scene', scene);
    try {
      const hit = new PickingInfo();
      hit.pickedPoint = new Vector3(-92, 0, -92);
      hit.pickedMesh = chunks.get('0:0')?.getMesh() ?? null;
      const handler = new VolumetricExcavationHandler();
      tool.ready = true;
      await pack.addItem(player, pack.createItemFromId('auger')!);
      await pack.equipItem(player, pack.getItemById('auger')!.stackId);
      tool.radius = 1.5;
      expect(handler.getInteractionText(hit)[0]).toContain('roots of 2 domes');
      expect(handler.getActions(hit)[0]).toMatchObject({
        text: 'Bore',
        detail: expect.stringContaining('roots of 2 domes'),
      });
      const integrity = () => sites.map((s) => store.data.biology?.beds[s.id].rootIntegrity ?? 1);
      pack.maxInventorySize = 0;
      await handler.onInteract(hit);
      expect(tool.status).toContain('Inventory full');
      expect(integrity()).toEqual([1, 1, 1]);
      expect(store.data.excavation).toBeUndefined();
      pack.maxInventorySize = 4;
      await handler.onInteract(hit);
      expect(tool.status).toContain('Roots damaged');
      const remaining = integrity();
      if (!store.data.excavation) throw Error('Missing excavation');
      expect(remaining[0]).toBeCloseTo(1 - store.data.excavation.removedVolume / 100, 4);
      expect(remaining[1]).toBeCloseTo(remaining[0], 4);
      expect(remaining[2]).toBe(1);
      store.$reset();
      expect(await store.load()).toBe(true);
      expect(
        await store.transact(({ production }) => {
          if (!production.excavation) throw Error('Missing saved excavation');
          production.excavation.manualReadyAt = 0;
          return '';
        })
      ).toBe(true);
      await handler.onInteract(hit);
      expect(tool.status).toContain('No removable rock');
      expect(integrity()).toEqual(remaining);
      hit.pickedPoint.y = -7;
      expect(handler.getInteractionText(hit)[0]).not.toContain('roots');
      await handler.onInteract(hit);
      expect(integrity()).toEqual(remaining);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves the deck and rigid supports while automated digging affects live roots below', () => {
    const production = newProduction();
    const bio = (production.biology = newBiosphere());
    const h = (bio.beds.dome = newHabitat('dome'));
    h.growth = 1;
    const site = {
      id: 'dome',
      blueprintId: DOME,
      position: { x: 6, y: 0, z: 6 },
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'digger',
    };
    useBuildingStore().placedBuildings = [site];
    expect(service.cut(production, site.position, 0.5, true).removedVolume).toBe(0);
    const tunnel = service.cut(production, { x: 6, y: -2, z: 6 }, 0.8, true);
    expect(tunnel.rootVolumes?.get('dome')).toBeCloseTo(tunnel.removedVolume);
    expect(h.rootIntegrity).toBeUndefined();
    useBuildingStore().placedBuildings.push({ ...site, id: 'tank', blueprintId: 'water_tank_01' });
    expect(service.cut(production, { x: 6, y: -2, z: 6 }, 0.8, true).removedVolume).toBe(0);
    useBuildingStore().placedBuildings.pop();
    const siteC = { id: 'drill', blueprintId: 'excavator_01', position: { x: 6, y: 0, z: 2 } };
    production.units.drill = {
      stock: {},
      batches: 0,
      progress: 0,
      excavationPlan: { mode: 'tunnel', yaw: 0, pitch: 0 },
    };
    expect(service.automateWork(siteC, production).worked).toBe(true);
    expect(h.rootIntegrity).toBeLessThan(1);
  });

  it('does not injure roots again when an adjacent scoop removes only rock outside the mat', () => {
    const production = newProduction();
    const bio = (production.biology = newBiosphere());
    bio.beds.edge = { ...newHabitat('edge'), growth: 1 };
    useBuildingStore().placedBuildings = [
      {
        id: 'edge',
        blueprintId: DOME,
        position: { x: -6, y: 0, z: 8 },
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: 'miner',
      },
    ];
    const first = service.cut(production, { x: 5, y: -1, z: 8 }, 2.5, true);
    expect(first.rootVolumes?.get('edge')).toBeGreaterThan(0);
    production.excavation = first.state;
    const beyond = service.cut(production, { x: 7, y: -1, z: 8 }, 1.4, true);
    expect(beyond.removedVolume).toBeGreaterThan(0);
    expect(beyond.rootVolumes?.get('edge') ?? 0).toBeCloseTo(0, 6);
  });

  it('rejects non-finite brushes before enumerating sectors and rejects stale disposed services', () => {
    for (const radius of [Infinity, NaN, -1, 65])
      expect(() => service.cut(newProduction(), { x: 4, y: 0, z: 4 }, radius, true)).toThrow(
        /Invalid excavation brush/
      );
    scene.dispose();
    expect(
      service.automate(
        { id: 'old', blueprintId: 'excavator_01', position: { x: 4, y: 0, z: 4 } },
        newProduction()
      )
    ).toBe(false);
    expect(() => service.cut(newProduction(), { x: 4, y: 0, z: 4 }, 1, true)).toThrow(/preparing/);
  });

  it.each(['raster', 'north', 'south'] as const)(
    'repairs an old raster island visible in %s through the real save transaction without awarding resources',
    async (chart) => {
      const player = `support-restore-${chart}`;
      const baseZ = chart === 'south' ? 9208 : 0;
      if (chart !== 'raster') {
        for (const chunk of chunks.values()) chunk.getMesh().dispose();
        WorldManager.setGlobalPlayerPosition(
          new Vector3(0, 0, chart === 'north' ? 4 : 9212),
          chart
        );
        chunks.clear();
        const cz = chart === 'north' ? 0 : -1;
        chunks.set(`0:${cz}`, makeChunk(0, cz));
      }
      usePlayerStore().selfPlayerId = player;
      const inventory = useInventoryStore();
      await inventory.initializeInventory(player);
      const production = useProductionStore();
      const patch = {
        key: `0:${Math.floor(baseZ / 16)}:0:${baseZ % 16}`,
        origin: { x: 0, y: -10, z: baseZ },
        width: 8,
        depth: 8,
        nx: 9,
        nz: 9,
        heights: Array(81).fill(0),
        chunkX: 0,
        chunkZ: Math.floor(baseZ / 16),
        resolution: 17,
        gridX: 0,
        gridZ: baseZ % 16,
        cuts: [
          ...[
            [0, -2, 0],
            [1, 2, 0],
            [2, 0, -2],
            [3, 0, 2],
          ].map(([i, dx, dz]) => ({
            id: `legacy-trench${i}`,
            center: { x: 4 + dx, y: -1, z: baseZ + 4 + dz },
            radius: 1.5,
            axis: { x: 0, y: 2, z: 0 },
          })),
          { id: 'legacy-undercut', center: { x: 4, y: -2.5, z: baseZ + 4 }, radius: 1.5 },
        ],
      };
      await production.transact(({ production: p }) => {
        p.excavation = {
          ...newExcavation(),
          patches: { [patch.key]: patch },
          removedVolume: 88,
          manualRemainder: 0.75,
          autoOrdinal: { legacy: 37 },
          autoRemainder: { '0:0': 2.125 },
        };
        p.groundSpent['regolith-v1:0:0'] = 17;
        (p.groundCapacity ??= {})['regolith-v1:0:0'] = 48;
        return 'Existing saved cave';
      });
      const before = JSON.parse(JSON.stringify(production.data));
      const items = JSON.stringify(inventory.items);
      sync();
      for (
        let i = 0;
        i < 100 && !production.data.excavation?.patches[patch.key].settlements?.length;
        i++
      )
        await new Promise((r) => setTimeout(r, 5));
      while (production.busy) await new Promise((r) => setTimeout(r, 5));
      expect(production.data.excavation?.patches[patch.key].settlements?.length).toBeGreaterThan(0);
      expect(production.data.excavation?.patches[patch.key].cuts).toEqual(patch.cuts);
      expect(production.data.excavation?.removedVolume).toBe(88);
      expect(production.data.excavation?.manualRemainder).toBe(0.75);
      expect(production.data.excavation?.autoOrdinal).toEqual({ legacy: 37 });
      expect(production.data.groundSpent).toEqual(before.groundSpent);
      expect(production.data.groundCapacity).toEqual(before.groundCapacity);
      expect(production.data.ore).toEqual(before.ore);
      expect(JSON.stringify(inventory.items)).toBe(items);
      const saved = JSON.parse(JSON.stringify(production.data.excavation));
      await production.load();
      expect(production.data.excavation).toEqual(saved);
    }
  );

  it('does no cave serialization or geometry allocation on unchanged render frames', () => {
    commit(4, -4, 4, 2);
    const geometry = volumes().map((m) => m.getVerticesData('position'));
    const stringify = vi.spyOn(JSON, 'stringify');
    for (let i = 0; i < 60; i++) sync();
    expect(stringify).not.toHaveBeenCalled();
    stringify.mockRestore();
    expect(volumes().map((m) => m.getVerticesData('position'))).toEqual(geometry);
  });

  it('backhoe takes one shallow physical stroke per cycle and fills diagonal gaps between swaths', () => {
    const site: ProductionSite = {
      id: 'bench',
      blueprintId: 'excavator_01',
      position: { x: 5, y: 0, z: 3 },
    };
    const production = newProduction();
    production.units.bench = { stock: {}, batches: 0, progress: 0 };
    const cursor = backhoeWorkKey(site.id, site.position);
    const first = service.automateWork(site, production);
    expect(first).toMatchObject({ worked: true, itemReady: false });
    expect(production.excavation!.removedVolume).toBeGreaterThan(0);
    expect(production.excavation!.removedVolume).toBeLessThan(1.5);
    const ids = () =>
      new Set(
        Object.values(production.excavation?.patches ?? {}).flatMap((p) => p.cuts.map((c) => c.id))
      );
    for (let i = 0; i < 200 && (production.excavation!.autoOrdinal[cursor] ?? 0) < 80; i++) {
      const before = ids(),
        volume = production.excavation!.removedVolume;
      service.automateWork(site, production);
      expect([...ids()].filter((id) => !before.has(id)).length).toBeLessThanOrEqual(1);
      expect(production.excavation!.removedVolume - volume).toBeLessThan(1.5);
    }
    expect(production.excavation!.autoOrdinal[cursor]).toBeGreaterThanOrEqual(80);
    useProductionStore().data = production;
    sync();
    // These are the transverse midpoints where the old sphere lattice left needles.
    for (const x of [4.15, 5, 5.85])
      for (const z of [7.05, 7.95]) {
        const hit = scene.pickWithRay(
          new Ray(new Vector3(x, 2, z), Vector3.Down(), 40),
          (m) => !!m.metadata?.volumetricTerrain
        );
        expect(hit?.pickedPoint?.y).toBeLessThan(-0.8);
      }
  });

  it('backhoe preserves legacy cuts, spent stock and cubic-metre credit while reaching a deeper bench after reload', () => {
    const site: ProductionSite = {
      id: 'bench',
      blueprintId: 'excavator_01',
      position: { x: 5, y: 0, z: 3 },
    };
    let production = newProduction();
    production.units.bench = { stock: {}, batches: 0, progress: 0 };
    const prior = service.cut(production, { x: 2, y: -0.6, z: 3 }, 1.4, true, 'saved-old-hole');
    production.excavation = prior.state;
    production.excavation.autoOrdinal['0:0'] = 37;
    production.excavation.autoRemainder = { '0:0': 5.25 };
    production.groundSpent['regolith-v1:0:0'] = 17;
    const oldCuts = Object.values(production.excavation.patches).flatMap((p) =>
      p.cuts.map((c) => JSON.stringify(c))
    );
    const volume = production.excavation.removedVolume;
    expect(service.automateWork(site, production)).toMatchObject({
      itemReady: true,
      worked: false,
    });
    expect(production.excavation.removedVolume).toBe(volume);
    expect(production.excavation.autoRemainder['0:0']).toBe(1.25);
    const cursor = backhoeWorkKey(site.id, site.position);
    for (
      let i = 0;
      i < 750 && (production.excavation!.autoOrdinal[cursor] ?? 0) < BACKHOE_STROKES;
      i++
    ) {
      service.automateWork(site, production);
      if (i === 25) production = restoreProduction(JSON.parse(JSON.stringify(production)));
    }
    expect(production.excavation!.autoOrdinal[cursor]).toBe(BACKHOE_STROKES);
    expect(production.excavation!.autoOrdinal['0:0']).toBe(37);
    expect(production.groundSpent['regolith-v1:0:0']).toBe(17);
    const cuts = Object.values(production.excavation!.patches).flatMap((p) => p.cuts);
    for (const old of oldCuts) expect(cuts.map((c) => JSON.stringify(c))).toContain(old);
    expect(Math.min(...cuts.filter((c) => c.axis).map((c) => c.center.y - c.radius))).toBeLessThan(
      -5.5
    );
    useProductionStore().data = production;
    sync();
    // A dense interior cross-section must reach the deep floor everywhere,
    // not merely at brush centers; narrow leftover needles fail this test.
    for (const dx of [-0.85, -0.425, 0, 0.425, 0.85])
      for (const dz of [3.8, 4.15, 4.5, 4.85, 5.2]) {
        const hit = scene.pickWithRay(
          new Ray(new Vector3(site.position.x + dx, 2, site.position.z + dz), Vector3.Down(), 40),
          (m) => !!m.metadata?.volumetricTerrain
        );
        expect(hit?.pickedPoint?.y).toBeLessThan(-5.25);
      }
  }, 20000);

  it('spaces physical backhoe work at powered cycles without granting fractional rock as output', () => {
    const production = newProduction(),
      site: ProductionSite = {
        id: 'C',
        blueprintId: 'excavator_01',
        position: { x: 5, y: 0, z: 3 },
      };
    const work = vi.fn(() => ({ itemReady: false, worked: true, status: 'Scooping bench' }));
    const navigation = {
      engineOrigin: { x: 0, z: 0 },
      ground: { sample: () => 0, obstacles: [] },
      excavate: work,
    };
    for (let i = 0; i < 30; i++) advanceProduction(production, [site], () => 1, {}, navigation);
    expect(work).toHaveBeenCalledTimes(6);
    expect(production.units.C.stock).toEqual({});
    expect(production.groundSpent).toEqual({});
    expect(production.units.C.progress).toBe(0);
  });

  it('commits an exact scoop receipt with terrain, restores it, and clears it on an empty processing cycle', () => {
    const production = newProduction(),
      site: ProductionSite = {
        id: 'receipt-miner',
        blueprintId: 'excavator_01',
        position: { x: 5, y: 0, z: 3 },
      };
    const excavate = (candidate: ProductionSite, state: typeof production) =>
      service.automateWork(candidate, state);
    const nav = {
      engineOrigin: { x: 0, z: 0 },
      ground: { sample: () => 0, obstacles: [] },
      excavate,
    };
    for (let i = 0; i < 5; i++) advanceProduction(production, [site], () => 1, {}, nav);
    const scoop = production.units[site.id].excavationScoop!;
    expect(scoop.volume).toBeGreaterThan(0);
    const cut = Object.values(production.excavation!.patches)
      .flatMap((p) => p.cuts)
      .find((c) => c.id === `terr-c:${scoop.key}:${scoop.ordinal}`)!;
    expect(scoop.center).toEqual(cut.center);
    expect(scoop.axis).toEqual(cut.axis);
    const restored = restoreProduction(JSON.parse(JSON.stringify(production)));
    expect(restored.units[site.id].excavationScoop).toEqual(scoop);
    const volume = restored.excavation!.removedVolume;
    restored.excavation!.autoRemainder = { '0:0': 4 };
    for (let i = 0; i < 5; i++) advanceProduction(restored, [site], () => 1, {}, nav);
    expect(restored.units[site.id].excavationScoop).toBeUndefined();
    expect(restored.excavation!.removedVolume).toBe(volume);
  });

  it('retains a saved partial bucket cycle and restarts a changed heading without resetting stock', () => {
    const state = newProduction(),
      site: ProductionSite = {
        id: 'C',
        blueprintId: 'excavator_01',
        position: { x: 5, y: 0, z: 3 },
      };
    state.units.C = { stock: { regolith: 2 }, progress: 2, batches: 0 };
    const work = vi.fn(() => ({ itemReady: false, worked: true, status: 'Scooping bench' }));
    const nav = {
      engineOrigin: { x: 0, z: 0 },
      ground: { sample: () => 0, obstacles: [] },
      excavate: work,
    };
    advanceProduction(state, [site], () => 1, {}, nav);
    expect(state.units.C.progress).toBe(3);
    const restored = restoreProduction(JSON.parse(JSON.stringify(state)));
    advanceProduction(restored, [site], () => 1, {}, nav);
    expect(restored.units.C.progress).toBe(4);
    restored.units.C.excavationPlan = { mode: 'quarry', yaw: 90, pitch: 0 };
    advanceProduction(restored, [site], () => 1, {}, nav);
    expect(restored.units.C.progress).toBe(1);
    expect(work).not.toHaveBeenCalled();
    expect(restored.units.C.stock.regolith).toBe(2);
  });

  it('advances past an entirely protected first twelve-cell scan instead of retrying it forever', () => {
    chunks.set('-1:0', makeChunk(-1, 0));
    const production = newProduction();
    const site: ProductionSite = {
      id: 'miner',
      blueprintId: 'excavator_01',
      position: { x: 5, y: 0, z: 5 },
      globalPosition: { x: 5, y: 0, z: 5 },
    };
    const originalCut = service.cut.bind(service);
    let visited = 0;
    vi.spyOn(service, 'cut').mockImplementation((data, center, radius, manual, id) => {
      if (visited++ < 12)
        return {
          positions: new Float32Array(),
          indices: new Uint32Array(),
          volume: 0,
          removedVolume: 0,
          regolithVolume: 0,
          removedRegions: {},
          ore: data.ore ?? newOreState(),
          oreItems: {},
          updatedPatch: undefined,
          state: data.excavation ?? newExcavation(),
          regolith: 0,
        };
      return originalCut(data, center, radius, manual, id);
    });
    expect(service.automate(site, production)).toBe(false);
    const cursor = backhoeWorkKey(site.id, site.position);
    expect(production.excavation?.autoOrdinal[cursor]).toBe(12);
    expect(service.automateWork(site, production).worked).toBe(true);
    expect(production.excavation?.autoOrdinal[cursor]).toBeGreaterThan(12);
    expect(production.excavation?.removedVolume).toBeGreaterThan(0);
    expect(production.excavation?.removedVolume).toBeLessThan(4);
  });

  it('processes persisted four-cubic-metre rubble credits only within their original global deposit', () => {
    const site: ProductionSite = {
      id: 'miner',
      blueprintId: 'excavator_01',
      position: { x: 5, y: 0, z: 5 },
      globalPosition: { x: 5, y: 0, z: 5 },
    };
    let production = newProduction();
    production.excavation = {
      ...newExcavation(),
      removedVolume: 8,
      manualRemainder: 1.25,
      autoRemainder: { '0:0': 8 },
    };
    production = restoreProduction(JSON.parse(JSON.stringify(production)));
    const cut = vi.spyOn(service, 'cut').mockImplementation((data) => ({
      positions: new Float32Array(),
      indices: new Uint32Array(),
      volume: 0,
      removedVolume: 0,
      regolithVolume: 0,
      removedRegions: {},
      ore: data.ore ?? newOreState(),
      oreItems: {},
      updatedPatch: undefined,
      state: data.excavation ?? newExcavation(),
      regolith: 0,
    }));
    const relocated = { ...site, globalPosition: { x: 20, y: 0, z: 5 } };
    expect(service.automate(relocated, production)).toBe(false);
    expect(production.excavation?.autoRemainder?.['0:0']).toBe(8);
    cut.mockClear();
    expect(service.automate(site, production)).toBe(true);
    expect(service.automate({ ...site, id: 'replacement-machine' }, production)).toBe(true);
    expect(cut).not.toHaveBeenCalled();
    expect(production.excavation?.autoRemainder?.['0:0']).toBe(0);
    expect(production.excavation?.manualRemainder).toBe(1.25);
    expect(service.automate(site, production)).toBe(false);
    expect(production.excavation?.removedVolume).toBe(8);
  });

  it('processes banked rubble only with power, buffer capacity and remaining finite deposit stock', () => {
    const site: ProductionSite = {
      id: 'miner',
      blueprintId: 'excavator_01',
      position: { x: 5, y: 0, z: 5 },
      globalPosition: { x: 5, y: 0, z: 5 },
    };
    const production = newProduction();
    production.units.miner = { stock: { regolith: 32 }, batches: 0, progress: 0 };
    production.excavation = { ...newExcavation(), removedVolume: 8, autoRemainder: { '0:0': 8 } };
    const navigation = {
      engineOrigin: { x: 0, z: 0 },
      ground: { sample: () => 0, obstacles: [] },
      excavate: (candidate: ProductionSite, state: typeof production) =>
        service.automate(candidate, state),
    };
    for (let i = 0; i < 10; i++) advanceProduction(production, [site], () => 0, {}, navigation);
    for (let i = 0; i < 10; i++) advanceProduction(production, [site], () => 1, {}, navigation);
    expect(production.excavation.autoRemainder!['0:0']).toBe(8);
    expect(production.groundSpent).toEqual({});
    production.units.miner.stock.regolith = 0;
    for (let i = 0; i < 5; i++) advanceProduction(production, [site], () => 1, {}, navigation);
    expect(production.excavation.autoRemainder!['0:0']).toBe(4);
    expect(production.units.miner.stock.regolith).toBe(1);
    production.groundSpent['regolith-v1:0:0'] = 360;
    for (let i = 0; i < 10; i++) advanceProduction(production, [site], () => 1, {}, navigation);
    expect(production.excavation.autoRemainder!['0:0']).toBe(4);
    expect(production.units.miner.stock.regolith).toBe(1);
  });

  it('persists a finite tunnel cursor and does not award more output when replaying the same air', () => {
    chunks.set('0:1', makeChunk(0, 1));
    let production = newProduction();
    const site: ProductionSite = {
      id: 'tunnel',
      blueprintId: 'excavator_01',
      position: { x: 5, y: 0, z: 5 },
      globalPosition: { x: 5, y: 0, z: 5 },
    };
    production.units.tunnel = {
      stock: {},
      batches: 0,
      progress: 0,
      excavationPlan: { mode: 'tunnel', yaw: 0, pitch: 30 },
    };
    let outputs = 0;
    for (let i = 0; i < 100; i++) {
      if (service.automate(site, production)) outputs++;
      if (i === 7) production = restoreProduction(JSON.parse(JSON.stringify(production)));
      if (
        production.units.tunnel.excavationCursor === 40 &&
        (production.excavation?.autoRemainder?.['0:0'] ?? 0) < 4
      )
        break;
    }
    expect(production.units.tunnel.excavationCursor).toBe(40);
    expect(outputs).toBe(Math.floor(production.excavation!.removedVolume / 4));
    const volume = production.excavation!.removedVolume;
    const bank = production.excavation!.autoRemainder!['0:0'];
    production.units.tunnel.excavationCursor = 0;
    for (let i = 0; i < 4; i++) expect(service.automate(site, production)).toBe(false);
    expect(production.units.tunnel.excavationCursor).toBe(40);
    expect(production.excavation!.removedVolume).toBeCloseTo(volume, 7);
    expect(production.excavation!.autoRemainder!['0:0']).toBeCloseTo(bank, 7);
  });

  it.skipIf(process.env.RUN_EXCAVATION_BENCHMARK !== '1')(
    'measures 100 successive automated workface cuts without a timing pass threshold',
    () => {
      for (const x of [-1, 0])
        for (const z of [-1, 0])
          if (!chunks.has(`${x}:${z}`)) chunks.set(`${x}:${z}`, makeChunk(x, z));
      const production = newProduction();
      const site: ProductionSite = {
        id: 'benchmark-miner',
        blueprintId: 'excavator_01',
        position: { x: 5, y: 0, z: 5 },
        globalPosition: { x: 5, y: 0, z: 5 },
      };
      const durations: number[] = [];
      let accepted = 0;
      const began = performance.now();
      for (let i = 0; i < 100; i++) {
        const start = performance.now();
        // Benchmark the same physical brushes even when automation can now process saved rubble without digging.
        const cell = i % 36,
          layer = Math.floor(i / 36);
        const result = service.cut(
          production,
          { x: (cell % 6) * 2 + 1, y: -0.45 - layer * 1.75, z: Math.floor(cell / 6) * 2 + 1 },
          1.4,
          false,
          `terr-c:0:0:${i}`
        );
        production.excavation = result.state;
        const success = result.removedVolume > 1e-6;
        durations.push(performance.now() - start);
        if (!success) break;
        accepted++;
        if ((i + 1) % 10 === 0)
          console.info(
            'EXCAVATION_BENCHMARK_PROGRESS',
            JSON.stringify({
              accepted,
              elapsedMs: performance.now() - began,
              lastMs: durations.at(-1),
              maxCuts: Math.max(
                ...Object.values(production.excavation?.patches ?? {}).map((p) => p.cuts.length)
              ),
            })
          );
      }
      const sorted = [...durations].sort((a, b) => a - b);
      console.info(
        'EXCAVATION_BENCHMARK',
        JSON.stringify({
          accepted,
          totalMs: performance.now() - began,
          firstMs: durations[0],
          medianMs: sorted[Math.floor(sorted.length / 2)],
          lastMs: durations.at(-1),
          maxMs: sorted.at(-1),
          totalVolume: production.excavation?.removedVolume,
          patchCuts: Object.fromEntries(
            Object.entries(production.excavation?.patches ?? {}).map(([key, patch]) => [
              key,
              patch.cuts.length,
            ])
          ),
        })
      );
      expect(accepted).toBe(100);
    },
    180000
  );

  it.skipIf(process.env.RUN_EXCAVATION_QUARRY_STRESS !== '1')(
    'stops at the reachable bench without erasing the remaining finite reserve',
    () => {
      for (const x of [-1, 0])
        for (const z of [-1, 0])
          if (!chunks.has(`${x}:${z}`)) chunks.set(`${x}:${z}`, makeChunk(x, z));
      const state = newProduction();
      const site: ProductionSite = {
        id: 'stress-miner',
        blueprintId: 'excavator_01',
        position: { x: 5, y: 0, z: 5 },
        globalPosition: { x: 5, y: 0, z: 5 },
      };
      state.groundCapacity = { 'regolith-v1:0:0': 360 };
      const excavate = vi.fn((candidate: ProductionSite, production: typeof state) =>
        service.automateWork(candidate, production)
      );
      let collected = 0;
      const began = performance.now();
      for (let cycle = 0; cycle < 750; cycle++) {
        for (let tick = 0; tick < 5; tick++)
          advanceProduction(
            state,
            [site],
            () => 1,
            {},
            {
              engineOrigin: { x: 0, z: 0 },
              ground: { sample: () => 0, obstacles: [] },
              excavate,
            }
          );
        collected += state.units[site.id].stock.regolith ?? 0;
        state.units[site.id].stock.regolith = 0;
        if (state.units[site.id].status?.startsWith('Bench complete')) break;
      }
      console.info(
        'EXCAVATION_QUARRY_STRESS',
        JSON.stringify({
          collected,
          poweredSeconds: excavate.mock.calls.length * 5,
          regolithPerPoweredMinute: collected / ((excavate.mock.calls.length * 5) / 60),
          elapsedMs: performance.now() - began,
          ordinal: state.excavation?.autoOrdinal,
          maxCuts: Math.max(
            ...Object.values(state.excavation?.patches ?? {}).map((p) => p.cuts.length)
          ),
          removedVolume: state.excavation?.removedVolume,
        })
      );
      expect(collected).toBeGreaterThan(0);
      expect(collected).toBeLessThan(360);
      expect(state.groundCapacity['regolith-v1:0:0']).toBe(360);
      expect(state.units[site.id].status).toMatch(/^Bench complete/);
      // This workface intersects a vein. An automated scoop banks loose
      // ore separately and must never credit the same volume as regolith.
      const { excavation, ore } = state;
      if (!excavation || !ore) throw Error('Missing quarry or ore ledger');
      expect(validOreState(ore)).toBe(true);
      const oreRubble = Object.values(ore.loose).reduce((sum, volume) => sum + volume, 0);
      expect(oreRubble).toBeGreaterThanOrEqual(0);
      expect(Object.values(ore.deposits).every((d) => d.spent === 0)).toBe(true);
      expect(excavation.removedVolume).toBeCloseTo(
        collected * REGOLITH_VOLUME + (excavation.autoRemainder?.['0:0'] ?? 0) + oreRubble,
        7
      );
      expect(state.units[site.id].produced?.regolith).toBe(collected);
      expect(Object.values(state.groundSpent).reduce((a, b) => a + b, 0)).toBe(collected);
      for (let tick = 0; tick < 10; tick++)
        advanceProduction(
          state,
          [site],
          () => 1,
          {},
          { engineOrigin: { x: 0, z: 0 }, ground: { sample: () => 0, obstacles: [] }, excavate }
        );
      expect(state.units[site.id].stock.regolith).toBe(0);
    },
    180000
  );
  it('continues below spent surface reserves and beyond the opening with conserved, powered output', () => {
    for (const x of [-1, 0, 1])
      for (const z of [-1, 0, 1])
        if (!chunks.has(`${x}:${z}`)) chunks.set(`${x}:${z}`, makeChunk(x, z));
    const state = newProduction(),
      base = { x: 8, y: 0, z: 0 };
    const plan: QuarryPlan = {
      version: 1,
      id: 'deep-plan',
      frame: 'raster',
      registration: registerPoint('deep-plan', base, 'raster', 0),
      base,
      surfaceY: 0,
      yaw: 0,
      stageDepth: 6,
      opening: [
        { x: 1, z: 3 },
        { x: 15, z: 3 },
        { x: 15, z: 16 },
        { x: 1, z: 16 },
      ],
    };
    const site: ProductionSite = {
      id: 'deep-rig',
      blueprintId: 'excavator_01',
      position: { x: 8, y: -12, z: 13 },
      globalPosition: { x: 8, y: -12, z: 13 },
    };
    state.units[site.id] = {
      stock: {},
      progress: 0,
      batches: 0,
      quarryPlan: plan,
      excavationPlan: { mode: 'quarry', yaw: 0, pitch: 0 },
    };
    // Exhaust actual geographic surface cells, including the pole-wrap fixture.
    for (const stroke of quarryWorkStrokes(plan, site.position, () => 0)!) {
      const point = oreGeographicPoint({
        center: stroke.center,
        frame: plan.frame,
        registration: plan.registration,
      });
      const reserve = quarryReserve(point, 0, {}, {});
      state.groundSpent[reserve.key] = 360;
      (state.groundCapacity ??= {})[reserve.key] = 360;
    }
    state.groundSpent['regolith-v1:0:1'] = 360;
    (state.groundCapacity ??= {})['regolith-v1:0:1'] = 360;
    state.excavation = { ...newExcavation(), removedVolume: 8, autoRemainder: { '0:1': 8 } };
    const oldSpent = { ...state.groundSpent };
    const work = (candidate: ProductionSite, production: typeof state) =>
      service.automateWork(candidate, production);
    for (let i = 0; i < 1600; i++)
      advanceProduction(
        state,
        [site],
        () => 1,
        {},
        {
          engineOrigin: { x: 0, z: 0 },
          ground: { sample: () => -12, obstacles: [] },
          excavate: work,
        }
      );
    for (const [key, value] of Object.entries(oldSpent)) expect(state.groundSpent[key]).toBe(value);
    expect(state.units[site.id].stock.regolith).toBeGreaterThan(0);
    expect(
      Object.keys(state.groundSpent).some((key) => key.startsWith('regolith-stratum-v1:'))
    ).toBe(true);
    expect(state.excavation?.autoRemainder?.['0:1']).toBe(8);
    const cuts = Object.values(state.excavation!.patches).flatMap((p) => p.cuts);
    expect(cuts.some((c) => c.quarryColumn && c.center.z > 16)).toBe(true);
    expect(cuts.filter((c) => c.quarryColumn).every((c) => c.center.y + c.axis!.y < 0)).toBe(true);
    const bank = Object.values(state.excavation!.autoRemainder ?? {}).reduce((a, b) => a + b, 0);
    const ore = Object.values(state.ore?.loose ?? {}).reduce((a, b) => a + b, 0);
    expect(state.excavation!.removedVolume).toBeCloseTo(
      (state.units[site.id].stock.regolith ?? 0) * 4 + bank + ore,
      5
    );
    expect(restoreProduction(JSON.parse(JSON.stringify(state)))).toEqual(state);
  }, 90000);

  it('makes its own completed first bench drivable and deployable on the actual graded CSG floor', () => {
    for (const x of [-1, 0, 1])
      for (const z of [-1, 0, 1])
        if (!chunks.has(`${x}:${z}`)) chunks.set(`${x}:${z}`, makeChunk(x, z));
    const base = { x: 8, y: 0, z: 8 };
    const plan: QuarryPlan = {
      version: 1,
      id: 'actual-approach',
      frame: 'raster',
      registration: registerPoint('actual-approach', base, 'raster', 0),
      base,
      surfaceY: 0,
      yaw: 0,
      stageDepth: 6,
      opening: [
        { x: 1, z: 11 },
        { x: 15, z: 11 },
        { x: 15, z: 31 },
        { x: 1, z: 31 },
      ],
    };
    const site: ProductionSite = {
      id: 'approach',
      blueprintId: 'excavator_01',
      position: base,
      globalPosition: base,
    };
    const state = newProduction();
    state.units.approach = {
      stock: {},
      progress: 0,
      batches: 0,
      quarryPlan: plan,
      excavationPlan: { mode: 'quarry', yaw: 0, pitch: 0 },
    };
    let complete = false;
    for (let i = 0; i < 300; i++) {
      const result = service.automateWork(site, state);
      if (result.phase === 'complete') {
        complete = true;
        break;
      }
    }
    expect(complete).toBe(true);
    useProductionStore().data = state;
    sync();
    const motion: TrackMotion = {
      position: { ...base },
      heading: 0,
      pitch: 0,
      roll: 0,
      speed: 0,
      blocked: '',
    };
    const sample = (p: { x: number; z: number }) =>
      scene.pickWithRay(
        new Ray(new Vector3(p.x, motion.position.y + 1.2, p.z), Vector3.Down(), 24),
        (m) => !!m.metadata?.volumetricTerrain
      )?.pickedPoint?.y ?? 0;
    const ground = {
      drive: { sample, obstacles: [] },
      clear: () => true,
      clearInfrastructure: () => true,
    };
    for (let frame = 0; frame < 200 && motion.position.z < base.z + 5.7; frame++)
      driveTracks(motion, { throttle: 1, turn: 0, brake: false }, 0.05, ground);
    expect(motion.blocked).toBe('');
    expect(motion.position.z).toBeGreaterThan(base.z + 5.7);
    expect(motion.position.y).toBeLessThan(-0.5);
    expect(deploymentIssue(motion.position, ground, state, true)).toBe('');
  }, 30000);

  it('renders the quarry floor as the planned grade rather than a vertical block', () => {
    const state = newProduction();
    const cut = service.cut(
      state,
      { x: 5, y: -1.45, z: 5 },
      0.65,
      false,
      'graded-test',
      { x: 0, y: 0.55, z: 0 },
      false,
      false,
      { quarryColumn: true, floorSlope: { x: 0, z: -0.32 } }
    );
    state.excavation = cut.state;
    state.ore = cut.ore;
    useProductionStore().data = state;
    sync();
    for (const z of [4.8, 5, 5.2]) {
      const hit = scene.pickWithRay(
        new Ray(new Vector3(5, -1.1, z), Vector3.Down(), 10),
        (m) => !!m.metadata?.volumetricTerrain
      );
      expect(hit?.pickedPoint?.y).toBeCloseTo(-2 - (z - 5) * 0.32, 3);
    }
  });
});

describe('production excavation callback', () => {
  it('increments stock, output and finite depletion only after the geometry callback accepts', () => {
    const site: ProductionSite = {
      id: 'miner',
      blueprintId: 'excavator_01',
      position: { x: 20, y: 0, z: 20 },
      globalPosition: { x: 20, y: 0, z: 20 },
    };
    const state = newProduction();
    const excavate = vi.fn(() => false);
    for (let i = 0; i < 5; i++)
      advanceProduction(
        state,
        [site],
        () => 1,
        {},
        { engineOrigin: { x: 0, z: 0 }, ground: { sample: () => 0, obstacles: [] }, excavate }
      );
    expect(excavate).toHaveBeenCalledTimes(1);
    expect(state.units.miner.stock.regolith ?? 0).toBe(0);
    expect(state.units.miner.produced).toBeUndefined();
    expect(Object.values(state.groundSpent).reduce((a, b) => a + b, 0)).toBe(0);
    excavate.mockReturnValue(true);
    advanceProduction(
      state,
      [site],
      () => 1,
      {},
      { engineOrigin: { x: 0, z: 0 }, ground: { sample: () => 0, obstacles: [] }, excavate }
    );
    expect(state.units.miner.stock.regolith).toBe(1);
    expect(state.units.miner.produced?.regolith).toBe(1);
    expect(Object.values(state.groundSpent).reduce((a, b) => a + b, 0)).toBe(1);
  });
});
