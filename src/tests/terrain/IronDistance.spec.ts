import '@/stores/terrainStore';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import {
  FreeCamera,
  LoadAssetContainerAsync,
  Mesh,
  NullEngine,
  Scene,
  Vector3,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { attachIronDistanceModel } from '@/models/terrain/spawners/IronSpawner';

it('keeps the pickup full-size up close and shares its reduced geometry at a distance', async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const camera = new FreeCamera('observer', Vector3.Zero(), scene);
    const load = async (file: string) => {
      const bytes = new Uint8Array(
        readFileSync('public/resources/graphics/prefabs/resources/' + file + '.glb')
      );
      const container = await LoadAssetContainerAsync(bytes, scene, { pluginExtension: '.glb' });
      const mesh = container.meshes.find((m): m is Mesh => m instanceof Mesh && !!m.geometry);
      if (!mesh) throw Error(file + ' is missing geometry');
      return { container, mesh };
    };
    const near = await load('iron'),
      far = await load('iron-distance');
    expect(near.mesh.getTotalIndices() / 3).toBe(40000);
    expect(far.mesh.getTotalIndices() / 3).toBeLessThan(1500);
    expect(far.mesh.getTotalIndices() / 3).toBeGreaterThan(500);
    expect(far.container.textures).toHaveLength(0);
    for (const attr of ['normal', 'uv']) expect(far.mesh.isVerticesDataPresent(attr)).toBe(true);
    for (const corner of ['minimum', 'maximum'] as const) {
      const bound = (mesh: Mesh) => mesh.getBoundingInfo().boundingBox[corner];
      expect(Vector3.Distance(bound(near.mesh), bound(far.mesh))).toBeLessThan(0.07);
    }
    const pickup = near.mesh.clone('resource_iron', null);
    pickup.scaling.setAll(0.3);
    pickup.position.set(0, 0, 2);
    pickup.computeWorldMatrix(true);
    attachIronDistanceModel(pickup, far.mesh);
    attachIronDistanceModel(pickup, far.mesh);
    expect(pickup.getLODLevels()).toHaveLength(1);
    expect(pickup.getLOD(camera)).toBe(pickup);
    pickup.position.z = 50;
    pickup.computeWorldMatrix(true);
    const lod = pickup.getLOD(camera);
    if (!lod || lod === pickup) throw Error('Expected the lower-detail geometry');
    expect(lod.geometry).toBe(far.mesh.geometry);
    expect(lod.material).toBe(pickup.material);
    expect(lod.isPickable).toBe(false);
    expect(lod.checkCollisions).toBe(false);
    pickup.dispose();
    expect(lod.isDisposed()).toBe(true);
    expect(far.mesh.geometry?.isDisposed()).toBe(false);
    near.container.dispose();
    far.container.dispose();
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
