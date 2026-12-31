import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { Mesh, NullEngine, Scene, StandardMaterial, Vector3, VertexData } from '@babylonjs/core';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import { clearVolumeKernelCache, initVolumeKernel } from '@/models/terrain/VolumeKernel';
import {
  candidatesNear,
  discoverOre,
  newOreState,
  validOreState,
  type OreDeposit,
} from '@/models/terrain/UndergroundOre';
import {
  advanceProduction,
  newProduction,
  restoreProduction,
  type ProductionNavigation,
  type ProductionSite,
  type ProductionState,
} from '@/models/machines/Production';
import { drillPose } from '@/models/machines/OreDrill';
import WorldManager from '@/models/terrain/WorldManager';
import { ExcavationService } from '@/services/ExcavationService';
import { useBuildingStore } from '@/stores/buildingStore';

type Chunk = {
  key: string;
  getMesh: () => Mesh;
  getMutablePositions: () => Float32Array;
  getResolution: () => number;
};
let engine: NullEngine, scene: Scene, service: ExcavationService;
let chunks: Map<string, Chunk>, deposit: OreDeposit, site: ProductionSite, state: ProductionState;
let oldManager: typeof window.terrainManager, oldOrigin: Vector3;

function chunk(cx: number, cz: number): Chunk {
  const buffers = buildTerrainMeshBuffers({
    heightmapData: new Float32Array(25 * 25),
    chunkX: cx,
    chunkY: cz,
    chunkSize: 24,
    resolution: 25,
    heightScale: 1,
  });
  for (let i = 0; i < buffers.positions.length; i += 3)
    buffers.positions[i + 1] = i / 3 < 25 * 25 ? 0 : -12;
  const mesh = new Mesh(`ore-native:${cx}:${cz}`, scene),
    data = new VertexData();
  data.positions = buffers.positions;
  data.indices = buffers.indices;
  data.uvs = buffers.uvs;
  data.applyToMesh(mesh);
  mesh.material = new StandardMaterial(`ore-native-material:${cx}:${cz}`, scene);
  mesh.position.copyFrom(WorldManager.toEngine(new Vector3(cx * 24, 0, cz * 24)));
  mesh.computeWorldMatrix(true);
  return {
    key: `${cx}:${cz}`,
    getMesh: () => mesh,
    getMutablePositions: () => buffers.positions,
    getResolution: () => 25,
  };
}
function place(actualSite = site): void {
  useBuildingStore().placedBuildings = [
    {
      ...actualSite,
      rotation: { x: 0, y: 0, z: 0, w: 1 },
      placedByPlayerId: 'ore-automation-test',
    },
  ];
}
function seedVein(tile = 0): void {
  deposit = candidatesNear({ x: tile * 24 + 12, y: 0, z: 12 }, 48, () => 0).find(
    (candidate) => candidate.id === `ore-v1:raster:${tile}:0`
  )!;
  site = {
    id: 'ore-C',
    blueprintId: 'excavator_01',
    position: { x: deposit.center.x - 12, y: 0, z: deposit.center.z },
    globalPosition: { x: deposit.center.x - 12, y: 0, z: deposit.center.z },
  };
  place();
  state = newProduction();
  state.ore = discoverOre(newOreState(), [deposit]);
  state.units[site.id] = {
    stock: {},
    batches: 0,
    progress: 0,
    oreDepositId: deposit.id,
    oreCursor: 0,
  };
}
function navigation(): ProductionNavigation {
  const p = WorldManager.getGlobalPlayerPosition();
  return {
    engineOrigin: { x: p.x, z: p.z },
    ground: { sample: () => 0, obstacles: [] },
    mineOre: (candidate, production) => service.mineOre(candidate, production),
  };
}
function tick(
  seconds = 1,
  sites: ProductionSite[] = [site],
  power: (candidate: ProductionSite) => number = () => 1
): void {
  for (let i = 0; i < seconds; i++) advanceProduction(state, sites, power, {}, navigation());
}
function mobileTick(
  seconds = 1,
  power = 1,
  ground: ProductionNavigation['ground'] = navigation().ground
) {
  for (let t = 0; t < seconds; t++)
    advanceProduction(
      state,
      [site],
      () => power,
      {},
      { ...navigation(), ground, mobileDrill: true }
    );
}
function produce(count: number): void {
  for (let t = 0; t < 1500 && (state.units[site.id].stock[deposit.itemId] ?? 0) < count; t++)
    tick();
  expect(state.units[site.id].stock[deposit.itemId]).toBeGreaterThanOrEqual(count);
}
function evidence(label: string, extra: Record<string, unknown> = {}): void {
  console.info(
    'ORE_AUTOMATION',
    JSON.stringify({
      label,
      item: deposit.itemId,
      spent: state.ore?.deposits[deposit.id].spent,
      loose: state.ore?.loose[deposit.id] ?? 0,
      delivered: state.ore?.delivered[deposit.itemId],
      cursor: state.units[site.id]?.oreCursor,
      removedVolume: state.excavation?.removedVolume ?? 0,
      ...extra,
    })
  );
}

describe('real ore automation and physical delivery', () => {
  beforeAll(async () => {
    await initVolumeKernel(new Uint8Array(readFileSync('node_modules/manifold-3d/manifold.wasm')));
  });
  beforeEach(async () => {
    setActivePinia(createPinia());
    oldManager = window.terrainManager;
    oldOrigin = WorldManager.getGlobalPlayerPosition();
    // Engineering mesh fixtures below use legacy raster metric addresses.
    WorldManager.setGlobalPlayerPosition(Vector3.Zero(), 'raster');
    engine = new NullEngine();
    scene = new Scene(engine);
    chunks = new Map();
    for (let x = -1; x <= 1; x++)
      for (let z = -1; z <= 1; z++) chunks.set(`${x}:${z}`, chunk(x, z));
    window.terrainManager = {
      loadedChunks: chunks,
      getChunkKey: (x: number, z: number) => `${x}:${z}`,
      getChunkSize: () => 24,
      sampleHeightAtEngine: () => ({ y: 0 }),
    } as unknown as NonNullable<typeof window.terrainManager>;
    deposit = candidatesNear({ x: 12, y: 0, z: 12 }, 48, () => 0).find(
      (candidate) => candidate.id === 'ore-v1:raster:0:0'
    )!;
    site = {
      id: 'ore-C',
      blueprintId: 'excavator_01',
      position: { x: deposit.center.x - 12, y: 0, z: deposit.center.z },
      globalPosition: { x: deposit.center.x - 12, y: 0, z: deposit.center.z },
    };
    place();
    state = newProduction();
    state.ore = discoverOre(newOreState(), [deposit]);
    state.units[site.id] = {
      stock: {},
      batches: 0,
      progress: 0,
      oreDepositId: deposit.id,
      oreCursor: 0,
    };
    service = new ExcavationService(scene);
    await Promise.resolve();
  });
  afterEach(() => {
    scene.dispose();
    engine.dispose();
    clearVolumeKernelCache();
    window.terrainManager = oldManager;
    WorldManager.setGlobalPlayerPosition(oldOrigin);
  });

  it('drives to the shaft and cuts at the visible tip, then saves and unloads one paid unit back at the dock', () => {
    const unit = state.units[site.id];
    const dock = site.position.x;
    mobileTick();
    expect(unit.drill).toMatchObject({ phase: 'outbound', travel: 0.5 });
    expect(drillPose(site, deposit, unit)!.base.x).toBeCloseTo(dock + 0.65);
    mobileTick();
    const first = drillPose(site, deposit, unit)!;
    expect(first.base.x).toBeCloseTo(dock + 1.3);
    expect(first.mouth.x - first.base.x).toBeCloseTo(2.7);
    expect(first.tip).toEqual(first.mouth);
    expect(unit.drill?.phase).toBe('boring');
    mobileTick(5);
    const stroke = Object.values(state.excavation!.patches).flatMap((p) => p.cuts)[0];
    expect(stroke.center).toMatchObject({ x: first.tip.x, y: first.tip.y, z: first.tip.z });
    const second = drillPose(site, deposit, unit)!;
    expect(second.from).toEqual(first.tip);
    expect(second.tip.y).toBeLessThan(first.tip.y);
    mobileTick(5);
    const cuts = Object.values(state.excavation!.patches).flatMap((p) => p.cuts);
    expect(
      cuts.some(
        (c) =>
          Math.hypot(
            c.center.x - second.tip.x,
            c.center.y - second.tip.y,
            c.center.z - second.tip.z
          ) < 1e-6
      )
    ).toBe(true);
    for (let i = 0; i < 100 && !unit.drill?.item; i++) mobileTick();
    expect(unit.drill).toMatchObject({ phase: 'return', travel: 1, item: deposit.itemId });
    expect(state.ore!.deposits[deposit.id].spent).toBe(1);
    expect(unit.stock[deposit.itemId]).toBeUndefined();
    expect(unit.produced).toBeUndefined();
    mobileTick(3, 0);
    expect(unit.drill?.travel).toBe(1);
    mobileTick();
    expect(unit.drill?.travel).toBe(0.5);
    state = restoreProduction(JSON.parse(JSON.stringify(state)));
    const saved = state.units[site.id];
    expect(saved.drill?.item).toBe(deposit.itemId);
    WorldManager.setGlobalPlayerPosition(new Vector3(120, 0, 40), 'raster');
    const shifted = drillPose(site, deposit, saved)!;
    expect(shifted.mouth.x).toBeCloseTo(first.mouth.x - 120);
    mobileTick();
    expect(saved.drill).toBeUndefined();
    expect(saved.stock[deposit.itemId]).toBe(1);
    expect(saved.produced?.[deposit.itemId]).toBe(1);
    expect(state.ore!.deposits[deposit.id].spent).toBe(1);
    expect(state.ore!.delivered[deposit.itemId]).toBe(0);
    expect(site.position.x).toBe(dock);
  }, 30000);

  it('holds a final load for safe clearance and output space before retiring the vein', () => {
    const unit = state.units[site.id];
    const vein = state.ore!.deposits[deposit.id];
    vein.spent = 47;
    state.ore!.loose[deposit.id] = 2;
    const blocked = {
      sample: () => 0,
      obstacles: [{ ...site.position, radius: 0.5, id: 'player' }],
    };
    mobileTick(4, 1, blocked);
    expect(unit.drill?.travel).toBe(0);
    expect(unit.status).toMatch(/Shaft approach blocked/);
    mobileTick(7);
    expect(unit.drill?.item).toBe(deposit.itemId);
    expect(vein.spent).toBe(48);
    mobileTick(4, 1, blocked);
    expect(unit.drill?.travel).toBe(1);
    unit.stock.regolith = 32;
    mobileTick(3);
    expect(unit.drill?.item).toBe(deposit.itemId);
    unit.stock.regolith = 0;
    mobileTick(2);
    expect(unit.status).toMatch(/reserve exhausted/);
    expect(unit.stock[deposit.itemId]).toBe(1);
    expect(unit.drill).toBeUndefined();
    mobileTick(12);
    expect(unit.stock[deposit.itemId]).toBe(1);
  });

  it('rejects unpaid, wrong-resource or duplicated travelling loads on restore', () => {
    const unit = state.units[site.id];
    unit.drill = { phase: 'return', travel: 0.5, item: deposit.itemId };
    const restore = () => restoreProduction(JSON.parse(JSON.stringify(state)));
    expect(restore).toThrow(/drill/);
    state.ore!.deposits[deposit.id].spent = 1;
    expect(restore).not.toThrow();
    unit.drill.item = deposit.itemId === 'iron_ore' ? 'silica_ore' : 'iron_ore';
    expect(restore).toThrow(/drill/);
    unit.drill.item = deposit.itemId;
    state.units.duplicate = { ...unit };
    expect(restore).toThrow(/drill/);
  });

  it.each([0, 1])(
    'bores access before ore, produces all 48 finite units, and stops without a 49th or fake delivery (tile %i)',
    (tile) => {
      seedVein(tile);
      tick(5);
      expect(state.units[site.id].oreCursor).toBe(1);
      expect(state.units[site.id].status).toMatch(/Boring access/);
      expect(state.excavation!.removedVolume).toBeGreaterThan(0);
      expect(state.ore!.deposits[deposit.id].spent).toBe(0);
      expect(state.units[site.id].stock[deposit.itemId] ?? 0).toBe(0);
      evidence('access-before-ore');
      let collected = 0;
      for (let t = 0; t < 1800 && collected < 48; t++) {
        tick();
        const output = state.units[site.id].stock[deposit.itemId] ?? 0;
        collected += output;
        state.units[site.id].stock[deposit.itemId] = 0;
      }
      expect(collected).toBe(48);
      expect(state.ore!.deposits[deposit.id].spent).toBe(48);
      expect(state.units[site.id].produced?.[deposit.itemId]).toBe(48);
      expect(state.ore!.delivered[deposit.itemId]).toBe(0);
      const geometry = JSON.stringify(state.excavation),
        loose = state.ore!.loose[deposit.id];
      tick(30);
      expect(state.units[site.id].stock[deposit.itemId]).toBe(0);
      expect(state.ore!.deposits[deposit.id].spent).toBe(48);
      expect(state.ore!.loose[deposit.id]).toBe(loose);
      expect(JSON.stringify(state.excavation)).toBe(geometry);
      expect(validOreState(state.ore)).toBe(true);
      evidence('finite48-complete', { collected });
    },
    60000
  );

  it('changes neither geometry nor reserve while unpowered or when the machine output buffer is full', () => {
    const original = JSON.stringify(state);
    tick(30, [site], () => 0);
    expect(state.excavation).toBeUndefined();
    expect(state.ore!.deposits[deposit.id].spent).toBe(0);
    expect(state.units[site.id].oreCursor).toBe(0);
    state.units[site.id].stock.regolith = 32;
    const full = JSON.stringify({ excavation: state.excavation, ore: state.ore });
    tick(30);
    expect(JSON.stringify({ excavation: state.excavation, ore: state.ore })).toBe(full);
    expect(state.units[site.id].oreCursor).toBe(0);
    expect(state.units[site.id].status).toMatch(/full/);
    expect(state.ore!.delivered[deposit.itemId]).toBe(0);
    evidence('power-and-buffer-paused', { initialStateBytes: original.length });
  });

  it('retains spent reserve through a partial JSON reload and replacement excavator', () => {
    produce(4);
    const before = JSON.parse(JSON.stringify(state.ore!.deposits[deposit.id]));
    const savedVolume = state.excavation!.removedVolume;
    state = restoreProduction(JSON.parse(JSON.stringify(state)));
    const previous = site.id;
    state.units[previous].stock[deposit.itemId] = 0; // Collected before dismantling; this test does not grant inventory.
    delete state.units[previous];
    site = { ...site, id: 'replacement-C' };
    place();
    state.units[site.id] = {
      stock: {},
      batches: 0,
      progress: 0,
      oreDepositId: deposit.id,
      oreCursor: 0,
    };
    produce(1);
    expect(state.ore!.deposits[deposit.id].center).toEqual(before.center);
    expect(state.ore!.deposits[deposit.id].radius).toBe(before.radius);
    expect(state.ore!.deposits[deposit.id].spent).toBe(5);
    expect(state.excavation!.removedVolume).toBeGreaterThanOrEqual(savedVolume);
    expect(state.ore!.delivered[deposit.itemId]).toBe(0);
    let replacementOutputs = 0;
    for (let t = 0; t < 1800 && replacementOutputs < 44; t++) {
      tick();
      replacementOutputs += state.units[site.id].stock[deposit.itemId] ?? 0;
      state.units[site.id].stock[deposit.itemId] = 0;
    }
    expect(replacementOutputs).toBe(44);
    expect(state.ore!.deposits[deposit.id].spent).toBe(48);
    expect(state.units[site.id].produced?.[deposit.itemId]).toBe(44);
    expect(state.units[site.id].oreCursor).toBeGreaterThan(0);
    tick(20);
    expect(state.units[site.id].stock[deposit.itemId]).toBe(0);
    expect(state.ore!.delivered[deposit.itemId]).toBe(0);
    evidence('reload-and-replacement', { originalOutputs: 4, replacementOutputs });
  }, 60000);

  it('drains saved loose ore after an engine-origin rebase without digging again or resetting its reserve', () => {
    for (let t = 0; t < 1200 && (state.ore!.loose[deposit.id] ?? 0) < 2; t++) tick();
    expect(state.ore!.loose[deposit.id]).toBeGreaterThanOrEqual(2);
    state = restoreProduction(JSON.parse(JSON.stringify(state)));
    const spent = state.ore!.deposits[deposit.id].spent,
      loose = state.ore!.loose[deposit.id],
      cursor = state.units[site.id].oreCursor,
      volume = state.excavation!.removedVolume;
    WorldManager.setGlobalPlayerPosition(new Vector3(1000, 0, 2000));
    for (const [id, terrain] of chunks) {
      const [x, z] = id.split(':').map(Number);
      terrain.getMesh().position.copyFrom(WorldManager.toEngine(new Vector3(x * 24, 0, z * 24)));
    }
    site = {
      ...site,
      position: { x: site.globalPosition!.x - 1000, y: 0, z: site.globalPosition!.z - 2000 },
    };
    place();
    // Finish the pending five-second processing cycle without changing the saved bank.
    for (let t = 0; t < 5 && state.ore!.deposits[deposit.id].spent === spent; t++) tick();
    expect(state.ore!.deposits[deposit.id].spent).toBe(spent + 1);
    expect(state.ore!.loose[deposit.id]).toBeCloseTo(loose - 2, 8);
    expect(state.units[site.id].oreCursor).toBe(cursor);
    expect(state.excavation!.removedVolume).toBe(volume);
    expect(state.ore!.delivered[deposit.itemId]).toBe(0);
    evidence('rebase-bank-drain');
  }, 60000);

  it('counts the first four units only after a real Terr-D drive and unload into Storage', () => {
    produce(4);
    expect(state.ore!.delivered[deposit.itemId]).toBe(0);
    const p = site.globalPosition!;
    const depot: ProductionSite = {
      id: 'depot',
      blueprintId: 'storage_depot_01',
      position: { x: p.x + 20, y: 0, z: p.z },
      globalPosition: { x: p.x + 20, y: 0, z: p.z },
    };
    const rover: ProductionSite = {
      id: 'ore-D',
      blueprintId: 'hauler_01',
      position: { x: p.x + 6, y: 0, z: p.z + 6 },
      globalPosition: { x: p.x + 6, y: 0, z: p.z + 6 },
    };
    state.units[rover.id] = {
      stock: {},
      batches: 0,
      progress: 0,
      sourceId: site.id,
      destinationId: depot.id,
      itemId: deposit.itemId,
    };
    const sites = [site, rover, depot],
      haulingPower = (candidate: ProductionSite) => (candidate.id === rover.id ? 1 : 0);
    for (let t = 0; t < 200 && !state.units[rover.id].cargo; t++) tick(1, sites, haulingPower);
    expect(state.units[rover.id].cargo?.quantity).toBe(4);
    expect(state.units[site.id].stock[deposit.itemId]).toBe(0);
    expect(state.ore!.delivered[deposit.itemId]).toBe(0);
    expect(state.units[depot.id].stock[deposit.itemId] ?? 0).toBe(0);
    const loadedDistance = state.units[rover.id].motion!.odometer;
    for (let t = 0; t < 250 && (state.units[depot.id].stock[deposit.itemId] ?? 0) < 4; t++)
      tick(1, sites, haulingPower);
    expect(state.units[depot.id].stock[deposit.itemId]).toBe(4);
    expect(state.ore!.delivered[deposit.itemId]).toBe(4);
    expect(state.hauled).toBe(4);
    expect(state.units[rover.id].motion!.odometer).toBeGreaterThan(loadedDistance);
    expect(state.units[rover.id].cargo).toBeUndefined();
    evidence('physical-storage-unload', {
      odometer: state.units[rover.id].motion!.odometer,
      stored: state.units[depot.id].stock[deposit.itemId],
    });
  }, 60000);
});
