import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import { watch } from 'vue';
import { usePlayerStore } from '@/stores/playerStore';
import { useTerrainStore } from '@/stores/terrainStore';
import { collectPrompt, crosshairService } from '@/services/CrosshairService';
import TerrainProcGen from '@/models/terrain/TerrainProcGen';
import TerrainManager from '@/models/terrain/TerrainManager';
import TerrainChunk from '@/models/terrain/TerrainChunk';
import WorldManager from '@/models/terrain/WorldManager';

vi.mock('@/models/terrain/spawners', () => ({
  IronSpawner: class {
    getResourceType() {
      return 'iron';
    }
    spawn() {}
    dispose() {}
  },
}));

let scene: Scene;
beforeEach(() => {
  setActivePinia(createPinia());
  scene = new Scene(new NullEngine());
});
afterEach(() => {
  scene.getEngine().dispose();
  vi.restoreAllMocks();
});

it('publishes only changed prompts with the same ordering, replacement and immediate clearing', () => {
  const player = usePlayerStore();
  const changed = vi.fn();
  const stop = watch(() => player.interactions, changed, { flush: 'sync' });
  const prompts = () => {
    const list: typeof player.interactions = [];
    collectPrompt(list, 'Sample', 'F', 1);
    collectPrompt(list, 'Rotate', 'R', 2);
    collectPrompt(list, 'Collect', 'F', 2);
    return list;
  };
  for (let i = 0; i < 120; i++) player.publishInteractions(prompts());
  expect(changed).toHaveBeenCalledTimes(1);
  expect(player.interactions.map((x) => x.text)).toEqual(['Rotate', 'Collect']);
  player.publishInteractions([{ text: 'Collect x2', priority: 2, key: 'F' }]);
  expect(player.interactions[0].text).toBe('Collect x2');
  player.clearInteractions();
  player.clearInteractions();
  expect(changed).toHaveBeenCalledTimes(3);
  stop();
});

it('owns one generator per scene and releases its reticle handler on teardown', () => {
  const add = vi.spyOn(crosshairService, 'registerInteractionHandler');
  const remove = vi.spyOn(crosshairService, 'unregisterInteractionHandler');
  const gen = TerrainProcGen.getInstance(scene);
  new TerrainManager(scene);
  new TerrainChunk(0, 0, 128, scene);
  expect(add).toHaveBeenCalledTimes(1);
  const spawner = gen.getSpawner('iron')!;
  const dispose = vi.spyOn(spawner, 'dispose');
  const other = new Scene(scene.getEngine());
  expect(TerrainProcGen.getInstance(other)).not.toBe(gen);
  scene.dispose();
  expect(dispose).toHaveBeenCalledOnce();
  expect(remove).toHaveBeenCalledWith(add.mock.calls[0][0]);
  other.dispose();
});

function resourceFixture() {
  const gen = TerrainProcGen.getInstance(scene);
  const spawn = vi.spyOn(gen.getSpawner('iron')!, 'spawn');
  const store = useTerrainStore();
  const node = {
    type: 'iron',
    nodeId: 'iron_0_0_1',
    quantity: 1,
    mined: false,
    x: 2,
    y: 1,
    z: 0,
    loose: true,
  };
  vi.spyOn(store, 'getOrCreateChunk').mockResolvedValue({ resourceNodes: [node] } as Awaited<
    ReturnType<typeof store.getOrCreateChunk>
  >);
  const tile = (height = 0) => {
    const m = MeshBuilder.CreateGround('terrain_chunk_0_0', { width: 256, height: 256 }, scene);
    m.metadata = { isTerrainChunk: true };
    m.position.y = height;
    m.computeWorldMatrix(true);
    return m;
  };
  vi.spyOn(WorldManager, 'terrainToEngine').mockReturnValue(new Vector3(2, 1, 1));
  return { gen, spawn, tile, node };
}

it('retires resources on chunk unload and rejects late results from the old mesh', async () => {
  const { gen, spawn, tile } = resourceFixture();
  const chunk = tile();
  const ore = MeshBuilder.CreateBox('ore', {}, scene);
  ore.metadata = { chunkId: '0_0' };
  spawn.mockResolvedValueOnce(ore);
  await gen.processChunk(0, 0, chunk);
  expect(spawn).toHaveBeenCalledOnce();
  gen.cleanupChunk(0, 0);
  expect(ore.isDisposed()).toBe(true);
  const late = MeshBuilder.CreateBox('late', {}, scene);
  spawn.mockImplementationOnce(async () => {
    chunk.dispose();
    return late;
  });
  await gen.processChunk(0, 0, chunk);
  expect(late.isDisposed()).toBe(true);
  const replacement = tile();
  const fresh = MeshBuilder.CreateBox('fresh', {}, scene);
  spawn.mockResolvedValueOnce(fresh);
  await gen.processChunk(0, 0, replacement);
  expect(spawn).toHaveBeenCalledTimes(3);
  expect(fresh.isDisposed()).toBe(false);
});

it('grounds ore on its native surface during overlapping terrain loads', async () => {
  const { gen, spawn, tile } = resourceFixture();
  const owner = tile(7);
  // A regular chunk awaiting material compilation is enabled but still hidden at the origin.
  const loading = tile(32);
  loading.isVisible = false;
  loading.isPickable = false;
  const ore = MeshBuilder.CreateBox('ore', {}, scene);
  spawn.mockImplementationOnce(async (_, position) => {
    ore.position.copyFrom(position);
    return ore;
  });
  await gen.processChunk(0, 0, owner);
  expect(ore.position.asArray()).toEqual([2, 7, 1]);
  expect(ore.parent).toBeNull();
  expect(ore.metadata.nativeChunkId).toBe('0_0');
  owner.dispose();
  expect(ore.isDisposed()).toBe(true);
});

it('retires disabled native resources without consuming or removing a replacement', async () => {
  const { gen, spawn, tile, node } = resourceFixture();
  const original = tile();
  const observers = original.onEffectiveEnabledStateChangedObservable.observers;
  const before = observers.length;
  const ore = MeshBuilder.CreateBox('ore', {}, scene);
  const fresh = MeshBuilder.CreateBox('fresh', {}, scene);
  spawn.mockResolvedValueOnce(ore).mockResolvedValueOnce(fresh);
  await gen.processChunk(0, 0, original);
  await gen.processChunk(0, 0, original);
  expect(observers).toHaveLength(before + 1);
  original.setEnabled(false);
  expect(ore.isDisposed()).toBe(true);
  expect(node).toMatchObject({ quantity: 1, mined: false });
  await gen.processChunk(0, 0, original);
  expect(spawn).toHaveBeenCalledOnce();
  const replacement = tile();
  await gen.processChunk(0, 0, replacement);
  original.dispose();
  await gen.processChunk(0, 0, replacement);
  expect(spawn).toHaveBeenCalledTimes(2);
  expect(fresh.isDisposed()).toBe(false);
  replacement.dispose();
  expect(fresh.isDisposed()).toBe(true);
});

it.each(['hidden', 'disabled', 'replaced'])(
  'discards a delayed spawn when its native owner is %s',
  async (state) => {
    const { gen, spawn, tile } = resourceFixture();
    const owner = tile();
    const late = MeshBuilder.CreateBox('late', {}, scene);
    const fresh = MeshBuilder.CreateBox('fresh', {}, scene);
    let current = owner;
    spawn.mockImplementationOnce(async () => {
      if (state === 'hidden') owner.isVisible = false;
      if (state === 'disabled') owner.setEnabled(false);
      if (state === 'replaced') {
        current = tile();
        await gen.processChunk(0, 0, current);
      }
      return late;
    });
    spawn.mockResolvedValueOnce(fresh);
    await gen.processChunk(0, 0, owner);
    expect(late.isDisposed()).toBe(true);
    if (state === 'replaced') owner.dispose();
    current.isVisible = true;
    current.setEnabled(true);
    await gen.processChunk(0, 0, current);
    expect(spawn).toHaveBeenCalledTimes(2);
    expect(fresh.isDisposed()).toBe(false);
    current.dispose();
    expect(fresh.isDisposed()).toBe(true);
  }
);
