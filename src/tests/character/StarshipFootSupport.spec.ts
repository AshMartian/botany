import { it, expect } from 'vitest';
import { NullEngine, Scene, TransformNode, MeshBuilder, Ray, Vector3 } from '@babylonjs/core';
import PlayerIKController from '@/models/common/character/PlayerIKController';
import { createPioneerStairs } from '@/models/starship/PioneerStairs';
it('plants feet on deployed invisible stair physics while preserving hidden terrain exclusion', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode('ship', scene),
    stairs = createPioneerStairs(scene, root);
  const floor = MeshBuilder.CreateGround('terrain', { width: 20, height: 20 }, scene);
  floor.metadata = { isTerrainChunk: true };
  floor.computeWorldMatrix(true);
  stairs.mesh.computeWorldMatrix(true);
  const sampler = Object.create(PlayerIKController.prototype) as any;
  sampler.scene = scene;
  sampler.ray = new Ray(Vector3.Zero(), Vector3.Down(), 3.2);
  const hit = { y: null as number | null, normal: null as Vector3 | null };
  sampler.raycastTerrainHit(0, 1.5, 2, hit);
  expect(hit.y).toBeGreaterThan(1.5);
  expect(hit.normal?.y).toBeGreaterThan(0.7);
  stairs.setDeployed(false);
  sampler.raycastTerrainHit(0, 1.5, 2, hit);
  expect(hit.y).toBeCloseTo(0);
  floor.isVisible = false;
  sampler.raycastTerrainHit(0, 1.5, 2, hit);
  expect(hit.y).toBeNull();
  stairs.dispose();
  scene.dispose();
  engine.dispose();
});
