import { expect, it, vi } from 'vitest';
import {
  Mesh,
  MeshBuilder,
  NullEngine,
  Ray,
  Scene,
  StandardMaterial,
  Vector3,
} from '@babylonjs/core';
import { indexTransit } from '@/models/building/TransitQueries';
import { installTerrainCollisions } from '@/models/terrain/TerrainCollisions';

it('keeps walkway face IDs, nearest hits, and contacts across the whole baked route', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  try {
    installTerrainCollisions(scene);
    const boxes = Array.from({ length: 80 }, (_, i) => {
      const box = MeshBuilder.CreateBox('deck', { size: 1 }, scene);
      box.position.x = i * 2;
      box.computeWorldMatrix(true);
      return box;
    });
    const mesh = Mesh.MergeMeshes(boxes, true, true)!;
    mesh.material = new StandardMaterial('walkway', scene);
    mesh.checkCollisions = true;
    mesh.position.set(8, 2, 5);
    mesh.rotation.y = 0.67;
    const world = mesh.computeWorldMatrix(true);
    const coordinator = scene.collisionCoordinator;
    function query(x: number) {
      const start = Vector3.TransformCoordinates(new Vector3(x, 2, 0.1), world);
      const ray = new Ray(start, Vector3.Down(), 5);
      const probe = vi.spyOn(Ray.prototype, 'intersectsTriangle');
      const hit = scene.pickWithRay(ray);
      const visits = probe.mock.calls.length;
      probe.mockRestore();
      const collider = coordinator.createCollider();
      collider._radius.set(0.25, 0.75, 0.25);
      let name: string | undefined;
      const pos = coordinator.getNewPosition(
        start,
        new Vector3(0.1, -3, 0.1),
        collider,
        3,
        null,
        (_, __, m) => {
          name = m?.name;
        },
        0
      );
      return {
        visits,
        answer: [hit?.hit, hit?.faceId, hit?.subMeshFaceId, hit?.distance, name, ...pos.asArray()],
      };
    }
    const samples = [0, 3, 15.8, 54, 81, 110, 158];
    const before = samples.map(query);
    expect(before[0].answer[0]).toBe(true);
    expect(before[0].answer[4]).toBe(mesh.name);
    expect(before[1].answer[0]).toBe(false);
    indexTransit(mesh);
    indexTransit(mesh);
    const after = samples.map(query);
    for (const [i, sample] of after.entries()) {
      expect(sample.answer).toEqual(before[i].answer);
      expect(sample.visits).toBeLessThan(before[i].visits / 2);
    }
    expect(mesh.subMeshes).toHaveLength(1);
  } finally {
    vi.restoreAllMocks();
    engine.dispose();
  }
});
