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

it('retires resources on chunk unload and rejects late results from the old mesh', async () => {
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
  const tile = () => {
    const m = MeshBuilder.CreateGround('terrain_chunk_0_0', { width: 256, height: 256 }, scene);
    m.metadata = { isTerrainChunk: true };
    m.computeWorldMatrix(true);
    return m;
  };
  const chunk = tile();
  const ore = MeshBuilder.CreateBox('ore', {}, scene);
  ore.metadata = { chunkId: '0_0' };
  spawn.mockResolvedValueOnce(ore);
  vi.spyOn(
    (await import('@/models/terrain/WorldManager')).default,
    'terrainToEngine'
  ).mockReturnValue(new Vector3(2, 1, 1));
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
