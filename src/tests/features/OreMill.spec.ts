import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import {
  FreeCamera,
  LoadAssetContainerAsync,
  NullEngine,
  Ray,
  Scene,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import Prefabs from '@/models/scene/Prefabs';
import { createPlacedArcology } from '@/models/building/Arcology';
import { setSurfaceQuality } from '@/models/scene/SurfaceMaterials';
import { equipFactory, millLane, rollerTop } from '@/models/building/OreMill';

it('shares the exported mill, fits the rollers, and preserves the same collision path through LOD switches', async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const camera = new FreeCamera('aisle', Vector3.Zero(), scene);
  const load = vi.spyOn(Prefabs, 'loadAssetContainer').mockImplementation(async (path) => {
    const bytes = new Uint8Array(readFileSync('public' + path));
    expect(bytes.length).toBeLessThan(256 * 1024);
    return LoadAssetContainerAsync(bytes, scene, { pluginExtension: '.glb' });
  });
  const tick = () => scene.onBeforeRenderObservable.notifyObservers(scene);
  const enabled = () => scene.meshes.filter((m) => m.metadata?.oreMill && m.isEnabled());
  try {
    const a = new TransformNode('factory', scene);
    const b = new TransformNode('factory two', scene);
    b.position.x = 42;
    b.rotation.y = Math.PI / 2;
    equipFactory(a);
    equipFactory(b);
    tick();
    expect(load).not.toHaveBeenCalled();
    setSurfaceQuality(scene, 'high');
    tick();
    await load.mock.results[0].value;
    await vi.waitFor(() => {
      tick();
      expect(enabled()).toHaveLength(2);
    });
    const [left, right] = enabled();
    expect(left.geometry).toBe(right.geometry);
    for (const mesh of enabled()) {
      expect(mesh.checkCollisions).toBe(false);
      expect(mesh.isPickable).toBe(false);
      expect(mesh.getTotalIndices() / 3).toBeLessThanOrEqual(3200);
      for (const key of ['uv', 'color', 'normal'])
        expect(mesh.isVerticesDataPresent(key)).toBe(true);
      mesh.computeWorldMatrix(true);
      const box = mesh.getBoundingInfo().boundingBox;
      expect(Math.abs(box.centerWorld.x)).toBeCloseTo(millLane, 4);
      expect(box.minimumWorld.y).toBeCloseTo(rollerTop, 4);
      expect(box.maximumWorld.y).toBeLessThan(2.515);
      expect(box.extendSizeWorld.x).toBeLessThan(0.6);
    }
    camera.position.x = 15;
    tick();
    expect(enabled()).toHaveLength(2);
    camera.position.x = 19;
    tick();
    expect(enabled()).toHaveLength(0);
    camera.position.x = 42;
    tick();
    expect(enabled()).toHaveLength(2);
    expect(enabled()[0].geometry).toBe(left.geometry);
    a.dispose();
    expect(left.isDisposed()).toBe(true);
    setSurfaceQuality(scene, 'low');
    tick();
    expect(enabled()).toHaveLength(0);
    setSurfaceQuality(scene, 'balanced');
    tick();
    expect(enabled()).toHaveLength(2);
    expect(load).toHaveBeenCalledOnce();
    b.dispose();
    tick();
    expect(enabled()).toHaveLength(0);
  } finally {
    load.mockRestore();
    engine.dispose();
  }
});

it('keeps the cabinet when the optional asset fails to load', async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const load = vi.spyOn(Prefabs, 'loadAssetContainer').mockResolvedValue(null);
  try {
    new FreeCamera('eye', Vector3.Zero(), scene);
    setSurfaceQuality(scene, 'high');
    const site = createPlacedArcology(scene, 'placed_mill', 'industrial_factory');
    const original = site.getChildMeshes();
    for (let i = 0; i < 4; i++) {
      scene.onBeforeRenderObservable.notifyObservers(scene);
      await Promise.resolve();
    }
    expect(load).toHaveBeenCalledOnce();
    expect(site.getChildMeshes()).toEqual(original);
    // The assembly remains a physical, pickable surface above the belt.
    for (const mesh of original) mesh.computeWorldMatrix(true);
    const ray = new Ray(new Vector3(0, rollerTop + 0.47, -0.582), Vector3.Right(), 5);
    const hit = scene.pickWithRay(ray);
    expect(hit?.distance).toBeGreaterThan(3);
    expect(hit?.distance).toBeLessThan(millLane);
  } finally {
    load.mockRestore();
    engine.dispose();
  }
});
