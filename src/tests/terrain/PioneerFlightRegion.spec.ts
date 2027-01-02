import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { createPinia, setActivePinia } from 'pinia';
import TerrainManager from '@/models/terrain/TerrainManager';
import WorldManager from '@/models/terrain/WorldManager';
import TerrainChunk from '@/models/terrain/TerrainChunk';

const state = vi.hoisted(() => ({
  active: 0,
  peak: 0,
  gate: null as Promise<void> | null,
  fail: false,
}));
const resources = vi.hoisted(() => ({
  process: vi.fn(async (_x: number, _z: number, _owner?: import('@babylonjs/core').Mesh) => {}),
}));
vi.mock('@/models/terrain/TerrainProcGen', () => ({
  default: { getInstance: () => ({ cleanupChunk: vi.fn(), processChunk: resources.process }) },
}));
vi.mock('@/services/BuildingSpawnService', () => ({ default: { reconcileCapGround: vi.fn() } }));
vi.mock('@/models/terrain/TerrainChunk', async () => {
  const { Mesh } = await import('@babylonjs/core');
  return {
    default: class {
      mesh: InstanceType<typeof Mesh>;
      ready = false;
      positions = new Float32Array([0, 75, 0, 128, 75, 0, 0, 75, 128, 128, 75, 128]);
      constructor(
        public x: number,
        public z: number,
        _size: number,
        scene: Scene
      ) {
        this.mesh = new Mesh(`flight_staged_${x}_${z}`, scene);
        this.mesh.setEnabled(false);
      }
      async generate() {
        state.active++;
        state.peak = Math.max(state.peak, state.active);
        try {
          await state.gate;
          if (state.fail) throw new Error('native failed');
          this.ready = true;
        } finally {
          state.active--;
        }
      }
      getMutablePositions() {
        return this.positions;
      }
      getResolution() {
        return 2;
      }
      getMesh() {
        return this.mesh;
      }
      isFullyReady() {
        return this.ready && !this.mesh.isDisposed();
      }
      setPosition(position: Vector3) {
        this.mesh.position.copyFrom(position);
      }
      dispose() {
        this.mesh.dispose();
      }
    },
  };
});

let engine: NullEngine, scene: Scene, manager: TerrainManager, origin: Vector3;
beforeEach(() => {
  setActivePinia(createPinia());
  state.active = state.peak = 0;
  state.gate = null;
  state.fail = false;
  resources.process.mockReset().mockResolvedValue(undefined);
  origin = WorldManager.getGlobalPlayerPosition();
  WorldManager.setGlobalPlayerPosition(new Vector3(3744, 55, 3744));
  engine = new NullEngine();
  scene = new Scene(engine);
  manager = new TerrainManager(scene);
  vi.spyOn(
    manager as unknown as { stitchChunkSeams: () => void },
    'stitchChunkSeams'
  ).mockImplementation(() => {});
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
  WorldManager.setGlobalPlayerPosition(origin);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('prepares nine hidden chunks without changing the active origin, then commits synchronously', async () => {
  const before = WorldManager.getGlobalPlayerPosition();
  const region = await manager.prepareFlightRegion({ x: 5000, y: 75, z: 4500 });
  expect(WorldManager.getGlobalPlayerPosition().equals(before)).toBe(true);
  expect(manager.loadedChunks.size).toBe(0);
  expect(scene.meshes).toHaveLength(9);
  expect(scene.meshes.every((mesh) => !mesh.isEnabled())).toBe(true);
  expect(state.peak).toBe(2);
  expect(region.heightAtOffset(0, 0)).toBe(75);
  const committed = region.commit();
  expect(committed.previousOrigin.equals(before)).toBe(true);
  expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([5000, 75, 4500]);
  expect(manager.loadedChunks.size).toBe(9);
  expect(scene.meshes.every((mesh) => mesh.isEnabled())).toBe(true);
  region.dispose();
  expect(manager.loadedChunks.size).toBe(9);
});

it('serializes canceled native IO before a replacement, never exceeding two generators', async () => {
  let release!: () => void;
  state.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const controller = new AbortController();
  const first = manager.prepareFlightRegion({ x: 5000, z: 4500 }, controller.signal);
  const rejected = expect(first).rejects.toMatchObject({ name: 'AbortError' });
  await Promise.resolve();
  await Promise.resolve();
  expect(state.active).toBe(2);
  controller.abort();
  const second = manager.prepareFlightRegion({ x: 6000, z: 4500 });
  await Promise.resolve();
  expect(state.active).toBe(2);
  release();
  await rejected;
  const ready = await second;
  expect(state.peak).toBe(2);
  expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([3744, 55, 3744]);
  ready.dispose();
  expect(scene.meshes).toHaveLength(0);
});

it('keeps the old origin when native preparation fails', async () => {
  state.fail = true;
  await expect(manager.prepareFlightRegion({ x: 5000, z: 4500 })).rejects.toThrow('native failed');
  expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([3744, 55, 3744]);
  expect(manager.loadedChunks.size).toBe(0);
  expect(scene.meshes).toHaveLength(0);
});

function cachedChunk(x: number, z: number) {
  const chunk = new TerrainChunk(x, z, 128, scene);
  (chunk as unknown as { ready: boolean }).ready = true;
  chunk.getMesh()!.setEnabled(true);
  manager.loadedChunks.set(`${x}_${z}`, chunk);
  return chunk;
}

it('shares the 50-chunk peak with a full cache, retains active coverage and releases staging capacity', async () => {
  const critical = [];
  for (let x = 28; x <= 30; x++) for (let z = 28; z <= 30; z++) critical.push(cachedChunk(x, z));
  for (let i = 0; i < 41; i++) cachedChunk(80 + (i % 20), 40 + Math.floor(i / 20));
  let peak = scene.meshes.length;
  scene.onNewMeshAddedObservable.add(() => {
    peak = Math.max(peak, scene.meshes.length);
  });
  const region = await manager.prepareFlightRegion({ x: 5000, z: 4500 });
  expect(manager.nativeChunkBudget).toEqual({ resident: 50, reserved: 9, capacity: 50 });
  expect(peak).toBe(50);
  expect(manager.loadedChunks.size).toBe(41);
  expect(critical.every((chunk) => !chunk.getMesh()!.isDisposed())).toBe(true);
  expect(await manager.loadChunk(111, 20)).toBeNull();
  expect(region.heightAtOffset(0, 0)).toBe(75);
  expect(WorldManager.getGlobalPlayerPosition().asArray()).toEqual([3744, 55, 3744]);
  region.dispose();
  expect(manager.nativeChunkBudget.resident).toBe(41);
  expect(manager.nativeChunkBudget.reserved).toBe(0);
  expect(await manager.loadChunk(111, 20)).not.toBeNull();
  expect(peak).toBe(50);
});

it('counts in-flight native jobs after a reset and refuses staging that would evict useful coverage', async () => {
  for (let i = 0; i < 48; i++) cachedChunk(26 + (i % 7), 26 + Math.floor(i / 7));
  let release!: () => void;
  state.gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const a = manager.loadChunk(100, 50),
    b = manager.loadChunk(101, 50);
  expect(manager.nativeChunkBudget.resident).toBe(50);
  await expect(manager.prepareFlightRegion({ x: 5000, z: 4500 })).rejects.toMatchObject({
    name: 'TerrainCapacityError',
  });
  expect(manager.nativeChunkBudget.reserved).toBe(0);
  expect(scene.meshes).toHaveLength(50);
  await manager.clearAllChunks();
  expect(manager.loadingChunkCount).toBe(0);
  expect(manager.nativeChunkBudget.resident).toBe(2);
  release();
  await Promise.all([a, b]);
  expect(manager.nativeChunkBudget.resident).toBe(0);
});

it('runs normal resource processing only after a synchronous commit, never for hidden or canceled preparation', async () => {
  vi.useFakeTimers();
  const hidden = await manager.prepareFlightRegion({ x: 5000, z: 4500 });
  expect(resources.process).not.toHaveBeenCalled();
  hidden.dispose();
  await vi.runAllTimersAsync();
  expect(resources.process).not.toHaveBeenCalled();
  const committed = await manager.prepareFlightRegion({ x: 5000, z: 4500 });
  committed.commit();
  expect(resources.process).not.toHaveBeenCalled();
  await vi.runAllTimersAsync();
  expect(resources.process).toHaveBeenCalledTimes(9);
  for (const [, , owner] of resources.process.mock.calls) {
    expect(owner!.isDisposed()).toBe(false);
    expect(owner!.isEnabled()).toBe(true);
    expect(owner!.name).toMatch(/^terrain_chunk_/);
  }
});

it('drops queued old generations and lets disposed owners fence late results, retaining two post-commit workers', async () => {
  vi.useFakeTimers();
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let active = 0,
    peak = 0;
  const published: import('@babylonjs/core').Mesh[] = [];
  resources.process.mockImplementation(async (_x, _z, owner) => {
    active++;
    peak = Math.max(peak, active);
    await gate;
    // Mirrors TerrainProcGen's existing post-await owner-disposal publication fence.
    if (owner && !owner.isDisposed()) published.push(owner);
    active--;
  });
  const first = await manager.prepareFlightRegion({ x: 5000, z: 4500 });
  first.commit();
  const oldOwners = [...manager.loadedChunks.values()].map((chunk) => chunk.getMesh()!);
  await vi.advanceTimersByTimeAsync(0);
  expect(resources.process).toHaveBeenCalledTimes(2);
  const next = await manager.prepareFlightRegion({ x: 6000, z: 4500 });
  next.commit();
  await vi.advanceTimersByTimeAsync(0);
  expect(resources.process).toHaveBeenCalledTimes(2);
  release();
  await vi.runAllTimersAsync();
  expect(peak).toBe(2);
  expect(resources.process).toHaveBeenCalledTimes(11);
  expect(published).toHaveLength(9);
  expect(published.every((mesh) => !oldOwners.includes(mesh))).toBe(true);
  const abandoned = await manager.prepareFlightRegion({ x: 7000, z: 4500 });
  abandoned.commit();
  await manager.clearAllChunks();
  await vi.runAllTimersAsync();
  expect(resources.process).toHaveBeenCalledTimes(11);
});
