import { expect, it, vi } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { NullEngine, Scene, SceneLoader } from '@babylonjs/core';
// Import the base class first, as happens on a hot update of a spawner.
import { Spawner } from '@/models/terrain/Spawner';
import { useTerrainStore } from '@/stores/terrainStore';
it('generates repeatable resource data without starting the scene loaders or physics timers', async () => {
  setActivePinia(createPinia());
  const saved = globalThis.scene;
  const engine = new NullEngine();
  const scene = new Scene(engine);
  globalThis.scene = scene;
  const timers = vi.spyOn(window, 'setInterval');
  expect(Spawner).toBeDefined();
  const loads = vi.spyOn(SceneLoader, 'ImportMeshAsync');
  try {
    const store = useTerrainStore();
    const generate = async () =>
      Promise.all(
        Array.from(
          { length: 16 },
          async (_, i) => (await store.generateNewChunk(i, 3)).resourceNodes
        )
      );
    const nodes = await generate();
    expect(nodes.flat().some((n) => n.type === 'iron')).toBe(true);
    expect(await generate()).toEqual(nodes);
    expect(loads).not.toHaveBeenCalled();
    expect(timers).not.toHaveBeenCalled();
    expect(scene.meshes).toHaveLength(0);
  } finally {
    vi.restoreAllMocks();
    scene.dispose();
    engine.dispose();
    globalThis.scene = saved;
  }
});
