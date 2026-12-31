import { expect, it } from 'vitest';
import { MeshBuilder, NullEngine, Ray, Scene, Vector3 } from '@babylonjs/core';
import PlayerIKController from '@/models/common/character/PlayerIKController';

it('samples solid cave floors across a sector join while ignoring decorative or disabled support', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine);
  const ground = (name: string, x: number, y: number, width: number, metadata: unknown) => {
    const mesh = MeshBuilder.CreateGround(name, { width, height: 4 }, scene);
    mesh.position.set(x, y, 0);
    mesh.metadata = metadata;
    mesh.computeWorldMatrix(true);
    return mesh;
  };
  try {
    ground('original lower native grid', 0, -5, 8, { isTerrainChunk: true });
    const left = ground('left cave floor', -1, -4, 2, { volumetricTerrain: true }),
      right = ground('right cave floor', 1, -4, 2, { volumetricTerrain: true });
    ground('spoil preview is not support', 0, -3, 8, {
      volumetricTerrain: true,
      presentationOnly: true,
    });
    ground('falling rock is not settled support', 0, -3.2, 8, { fallingTerrain: true });
    ground('hidden old solid', 0, -3.4, 8, { volumetricTerrain: true }).isVisible = false;
    ground('disabled replacement', 0, -3.6, 8, { volumetricTerrain: true }).setEnabled(false);
    // Exercise the real bounded IK ray against real Babylon geometry, without
    // constructing an unrelated animation rig or replacing the picker.
    const sampler = Object.create(PlayerIKController.prototype) as any;
    sampler.scene = scene;
    sampler.ray = new Ray(Vector3.Zero(), Vector3.Down(), 3.2);
    for (const x of [-0.01, 0.01]) {
      const hit = { y: null as number | null, normal: null as Vector3 | null };
      sampler.raycastTerrainHit(x, -3.8, 0, hit);
      expect(hit.y).toBeCloseTo(-4, 8);
      expect(hit.normal?.y).toBeGreaterThan(0.99);
    }
    left.setEnabled(false);
    right.setEnabled(false);
    const fallback = { y: null as number | null, normal: null as Vector3 | null };
    sampler.raycastTerrainHit(0, -3.8, 0, fallback);
    expect(fallback.y).toBeCloseTo(-5, 8);
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
