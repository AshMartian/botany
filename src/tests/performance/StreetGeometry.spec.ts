import { expect, it, vi } from 'vitest';
import {
  FreeCamera,
  Frustum,
  MeshBuilder,
  NullEngine,
  Ray,
  Scene,
  StandardMaterial,
  Vector3,
} from '@babylonjs/core';
import { buildTerrainMeshBuffers } from '@/models/terrain/HeightmapParser';
import {
  computeTerrainSurfaceNormals,
  updateStitchedNormals,
} from '@/models/terrain/TerrainNormals';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import { DistrictBatches } from '@/models/building/DistrictBatches';

it.each([4, 17, 128])(
  'matches every surface and skirt normal after %i-grid seam updates',
  (resolution) => {
    const { positions, indices } = buildTerrainMeshBuffers({
      heightmapData: Float32Array.from(
        { length: resolution ** 2 },
        (_, i) => 0.5 + 0.04 * Math.cos(i)
      ),
      chunkX: 0,
      chunkY: 0,
      chunkSize: 128,
      resolution,
      heightScale: 512,
    });
    const normals = computeTerrainSurfaceNormals(positions, indices, resolution);
    for (let z = 0; z < resolution; z++)
      for (let x = 0; x < resolution; x++) {
        if (x === 0 || z === 0 || x === resolution - 1 || z === resolution - 1)
          positions[3 * (z * resolution + x) + 1] += Math.sin(x + z) * 4;
      }
    const updated = updateStitchedNormals(positions, indices, resolution, normals);
    const expected = computeTerrainSurfaceNormals(positions, indices, resolution);
    expect(updated.findIndex((v, i) => v !== expected[i])).toBe(-1);
  }
);
it('skips distant detailed geometry and immediately picks it after a rebase', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    const rock = MeshBuilder.CreateSphere('rock', { diameter: 2, segments: 16 }, scene);
    rock.position.z = 75;
    rock.scaling.set(2, 0.75, 1.3);
    rock.rotation.x = 0.33;
    const ray = new Ray(Vector3.Zero(), Vector3.Forward(), 5);
    rock.computeWorldMatrix(true);
    const triangles = vi.spyOn(rock, 'intersects');
    expect(pickWorldRay(scene, ray, () => true)?.hit).toBe(false);
    expect(triangles).not.toHaveBeenCalled();
    rock.position.z = 3;
    rock.computeWorldMatrix(true);
    const hit = pickWorldRay(scene, ray, () => true);
    expect(hit?.pickedMesh).toBe(rock);
    expect(hit?.distance).toBeCloseTo(scene.pickWithRay(ray)?.distance ?? -1, 6);
  } finally {
    engine.dispose();
  }
});
it('packs only the far pickup model, retaining its near object, eligibility and lifetime', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    engine.getCaps().instancedArrays = true;
    const camera = new FreeCamera('eye', Vector3.Zero(), scene);
    const pickup = MeshBuilder.CreateBox('iron', {}, scene);
    const source = MeshBuilder.CreateBox('template', {}, scene);
    const far = source.clone('lod');
    far.material = new StandardMaterial('ore', scene);
    pickup.addLODLevel(24, far);
    pickup.checkCollisions = true;
    const groups = new DistrictBatches(scene);
    groups.registerPickup(pickup, far, source);
    const collect = (z: number) => {
      pickup.position.z = z;
      pickup.computeWorldMatrix(true);
      groups.begin(true);
      const collected = groups.collectPickup(
        pickup,
        Frustum.GetPlanes(camera.getTransformationMatrix())
      );
      const count = groups.finish([], 0);
      return { collected, count };
    };
    expect(collect(4)).toEqual({ collected: false, count: 0 });
    expect(collect(38)).toEqual({ collected: true, count: 1 });
    expect(collect(3)).toEqual({ collected: false, count: 0 });
    expect(pickup.checkCollisions && pickup.isPickable).toBe(true);
    source.dispose();
    expect(collect(48)).toEqual({ collected: false, count: 0 });
  } finally {
    engine.dispose();
  }
});
