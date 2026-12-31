import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { Mesh, NullEngine, Scene, Vector3, VertexData } from '@babylonjs/core';
import { expect, it } from 'vitest';
import { setManualFreight } from '@/models/machines/FreightOrders';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  unitFor,
  type ProductionSite,
} from '@/models/machines/Production';
import {
  advanceQuarryOrders,
  cancelOrder,
  commissionQuarries,
  dispatchProblem,
  orderFor,
  setQuarryOrder,
  type QuarryContext,
} from '@/models/machines/QuarryOrders';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import {
  candidatesNear,
  discoverOre,
  newOreState,
  validOreState,
} from '@/models/terrain/UndergroundOre';
import { initVolumeKernel } from '@/models/terrain/VolumeKernel';
import WorldManager from '@/models/terrain/WorldManager';
import { ExcavationService } from '@/services/ExcavationService';
import { sceneGroundNavigation } from '@/services/RoverService';
import { useBuildingStore } from '@/stores/buildingStore';
import { useProductionStore } from '@/stores/productionStore';

function loadTerrain(scene: Scene) {
  const size = 128,
    resolution = size + 1;
  const buffers = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(resolution ** 2),
    chunkX: 0,
    chunkY: 0,
    chunkSize: size,
    resolution,
    heightScale: 0,
  });
  // Keep the native grid in sync with the flat height sampler, including its skirt.
  for (let i = 0; i < buffers.positions.length; i += 3)
    buffers.positions[i + 1] = i / 3 < buffers.mainVertexCount ? 0 : -12;
  const mesh = new Mesh('quarry-ground', scene);
  const data = new VertexData();
  data.positions = buffers.positions;
  data.indices = buffers.indices;
  data.applyToMesh(mesh);
  const chunk = {
    key: '0:0',
    getMesh: () => mesh,
    getMutablePositions: () => buffers.positions,
    getResolution: () => resolution,
  };
  window.terrainManager = {
    loadedChunks: new Map([[chunk.key, chunk]]),
    getChunkKey: (x: number, z: number) => x + ':' + z,
    getChunkSize: () => size,
    sampleHeightAtEngine: (x: number, z: number) =>
      x >= 0 && x < size && z >= 0 && z < size ? { y: 0 } : undefined,
  } as unknown as NonNullable<typeof window.terrainManager>;
}

it('bores both veins, debits the old body completely and earns autonomy only after a real replacement unload', async () => {
  await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
  setActivePinia(createPinia());
  const original = window.terrainManager;
  const origin = WorldManager.getGlobalPlayerPosition();
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
    loadTerrain(scene);
    const excavation = new ExcavationService(scene);
    await Promise.resolve();
    const seed = candidatesNear({ x: 60, y: 0, z: 60 }, 24, () => 0).find(
      (d) => d.id === 'ore-v1:raster:2:2'
    );
    if (!seed) throw Error('Expected a known starting body.');
    const { itemId } = seed;
    const site = (id: string, blueprintId: string, dx: number, dz: number) => {
      const position = { x: seed.center.x + dx, y: 0, z: seed.center.z + dz };
      return { id, blueprintId, position, globalPosition: position };
    };
    const sites: (ProductionSite & { replacesQuarryId?: string })[] = [
      site('old', 'excavator_01', 12, 0),
      site('truck', 'hauler_01', 19, 5),
      site('storage', 'storage_depot_01', 25, 0),
      site('service', 'rover_pad_01', 22, 14),
    ];
    const mount = () => {
      useBuildingStore().placedBuildings = sites.map((s) => ({
        ...s,
        rotation: { x: 0, y: 0, z: 0, w: 1 },
        placedByPlayerId: 'operator',
      }));
    };
    mount();
    const store = useProductionStore();
    store.ready = true;
    let state = newProduction();
    state.ore = discoverOre(newOreState(), [seed]);
    unitFor(state, 'old').oreDepositId = seed.id;
    setManualFreight(unitFor(state, 'truck'), {
      sourceId: 'old',
      destinationId: 'storage',
      itemId,
    });
    setQuarryOrder(state, sites, 'old', ['truck'], 0);
    const context: QuarryContext = {
      powered: true,
      disabled: {},
      sites,
      navigation: {
        ...sceneGroundNavigation(scene, false),
        mineOre: (s, draft) => excavation.mineOre(s, draft),
      },
    };
    const step = () => {
      advanceProduction(
        state,
        sites,
        (s) => (context.disabled[s.id] ? 0 : 1),
        {},
        context.navigation
      );
      store.data = state;
      scene.onBeforeRenderObservable.notifyObservers(scene);
      return advanceQuarryOrders(state, context);
    };
    for (let t = 0; t < 1000 && !orderFor(state, 'old')?.candidate; t++) step();
    const proposal = orderFor(state, 'old');
    if (!proposal?.candidate) throw Error('No proposal: ' + JSON.stringify(proposal));
    const early = proposal.candidate;
    expect(early.itemId).toBe(itemId);
    expect(early.key).not.toBe(seed.id);
    expect(state.ore.deposits[early.key].spent).toBe(0);
    expect(state.ore.deposits[seed.id].spent).toBeLessThan(seed.capacity);
    expect(dispatchProblem(state, proposal, context)).toMatch(/run dry/);
    for (let t = 0; t < 1200 && state.hauled < seed.capacity; t++) step();
    expect(state.hauled).toBe(seed.capacity);
    expect(state.ore.deposits[seed.id].spent).toBe(seed.capacity);
    expect(state.units.storage.stock[itemId]).toBe(seed.capacity);
    expect(state.quarries?.proven).toBeUndefined();

    // A final cut touched a new terrain sector inside the original proposal's support margin.
    expect(dispatchProblem(state, proposal, context)).toMatch(/access changed/);
    expect(state.ore.deposits[early.key].spent).toBe(0);
    cancelOrder(state, 'old');
    setQuarryOrder(state, sites, 'old', ['truck'], 0);
    for (let t = 0; t < 50 && !orderFor(state, 'old')?.candidate; t++) step();
    const revised = orderFor(state, 'old');
    if (!revised?.candidate) throw Error('No safe replacement found.');
    const candidate = revised.candidate;
    expect(candidate.position).not.toEqual(early.position);
    expect(candidate.itemId).toBe(itemId);
    expect(dispatchProblem(state, revised, context)).toBeNull();
    const priorVolume = state.excavation?.removedVolume ?? 0;
    expect(priorVolume).toBeGreaterThan(0);
    // Simulate a restart between the paid building commit and production's receipt replay.
    sites.push({
      id: 'next',
      blueprintId: 'excavator_01',
      replacesQuarryId: 'old',
      position: candidate.position,
      globalPosition: candidate.position,
    });
    mount();
    state = restoreProduction(JSON.parse(JSON.stringify(state)));
    expect(commissionQuarries(state, sites)).toEqual(['old']);
    expect(commissionQuarries(state, sites)).toEqual([]);
    context.disabled.old = true;
    expect(state.units.next.oreDepositId).toBe(candidate.key);
    for (let t = 0; t < 150 && !state.units.truck.cargo; t++) step();
    expect(state.units.truck.cargo?.itemId).toBe(itemId);
    expect(state.units.truck.sourceId).toBe('next');
    expect(state.units.next.oreCursor).toBeGreaterThan(0);
    expect(state.excavation?.removedVolume).toBeGreaterThan(priorVolume);
    expect(state.ore?.deposits[candidate.key].spent).toBeGreaterThan(0);
    expect(state.quarries?.proven).toBeUndefined();
    const travel = state.units.truck.motion?.odometer ?? 0;
    for (let t = 0; t < 400 && !state.quarries?.proven; t++) step();
    expect(state.quarries?.proven).toBe(true);
    expect(state.units.truck.motion?.odometer).toBeGreaterThan(travel);
    expect(state.hauled).toBeGreaterThan(seed.capacity);
    expect(state.ore?.delivered[itemId]).toBe(state.hauled);
    expect(state.units.storage.stock[itemId]).toBe(state.hauled);
    expect(state.ore?.deposits[seed.id].spent).toBe(seed.capacity);
    expect(state.ore?.deposits[candidate.key].spent).toBe(
      state.hauled - seed.capacity + (state.units.next.stock[itemId] ?? 0)
    );
    expect(validOreState(state.ore)).toBe(true);
    expect(state.groundSpent).toEqual({});
  } finally {
    scene.dispose();
    engine.dispose();
    window.terrainManager = original;
    WorldManager.setGlobalPlayerPosition(origin);
  }
}, 60000);
