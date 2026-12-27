import { afterEach, expect, it, vi } from 'vitest';
import { AssetContainer, MeshBuilder, NullEngine, Scene, SceneLoader } from '@babylonjs/core';
import Prefabs from '@/models/scene/Prefabs';
afterEach(() => {
  Prefabs.disposeAll();
  vi.restoreAllMocks();
});
it('does not reuse a cached asset container from a disposed scene', async () => {
  const engine = new NullEngine(),
    first = new Scene(engine),
    second = new Scene(engine);
  const a = new AssetContainer(first),
    b = new AssetContainer(second);
  a.meshes.push(MeshBuilder.CreateBox('first', {}, first));
  b.meshes.push(MeshBuilder.CreateBox('second', {}, second));
  vi.spyOn(SceneLoader, 'LoadAssetContainerAsync')
    .mockResolvedValueOnce(a)
    .mockResolvedValueOnce(b);
  try {
    Prefabs.initialize(first);
    expect(await Prefabs.loadAssetContainer('/audit.glb')).toBe(a);
    Prefabs.initialize(second);
    expect(await Prefabs.loadAssetContainer('/audit.glb')).toBe(b);
  } finally {
    first.dispose();
    second.dispose();
    engine.dispose();
  }
});
it('discards a stale pending load after changing scenes', async () => {
  const engine = new NullEngine(),
    first = new Scene(engine),
    second = new Scene(engine);
  const a = new AssetContainer(first),
    b = new AssetContainer(second);
  let finish!: (container: AssetContainer) => void;
  vi.spyOn(SceneLoader, 'LoadAssetContainerAsync')
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = resolve;
      })
    )
    .mockResolvedValueOnce(b);
  try {
    Prefabs.initialize(first);
    const pending = Prefabs.loadAssetContainer('/pending.glb');
    Prefabs.initialize(second);
    finish(a);
    expect(await pending).toBeNull();
    expect(await Prefabs.loadAssetContainer('/pending.glb')).toBe(b);
  } finally {
    first.dispose();
    second.dispose();
    engine.dispose();
  }
});
