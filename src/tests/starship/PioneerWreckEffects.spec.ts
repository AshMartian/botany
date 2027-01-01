import { expect, it } from 'vitest';
import { NullEngine, Scene, TransformNode, Vector3 } from '@babylonjs/core';
import {
  createWreckDebris,
  createWreckParticles,
  WRECK_SMOKE_CAPACITY,
  WRECK_SPARK_CAPACITY,
} from '@/models/starship/PioneerWreckEffects';

it('bounds wreck smoke and spark pools and releases their resources', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const effects = createWreckParticles(scene);
  const [smoke, sparks] = scene.particleSystems;
  expect(scene.particleSystems).toHaveLength(2);
  expect(smoke.getCapacity()).toBe(WRECK_SMOKE_CAPACITY);
  expect(sparks.getCapacity()).toBe(WRECK_SPARK_CAPACITY);
  effects.update(new Vector3(3, 2, 1), 1000);
  expect(sparks.manualEmitCount).toBe(4);
  sparks.manualEmitCount = 0;
  effects.update(new Vector3(4, 2, 1), 2000);
  expect(sparks.manualEmitCount).toBe(0);
  effects.update(new Vector3(4, 2, 1), 4100);
  expect(sparks.manualEmitCount).toBe(4);
  effects.dispose();
  expect(scene.particleSystems).toHaveLength(0);
  expect(scene.textures).toHaveLength(0);
  scene.dispose();
  engine.dispose();
});

it('creates decorative noncolliding fragments and disposes the damaged parts', () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const ship = new TransformNode('ship', scene);
  const wing = new TransformNode('pioneer-folding-wing-1', scene);
  wing.parent = ship;
  const debris = createWreckDebris(scene, ship);
  const fragments = scene.meshes.filter((mesh) => mesh.name === 'pioneer-wreck-fragment');
  expect(fragments).toHaveLength(5);
  expect(fragments.every((mesh) => !mesh.isPickable && !mesh.checkCollisions)).toBe(true);
  expect(wing.rotation.z).toBeGreaterThan(0);
  debris.dispose();
  expect(scene.meshes.filter((mesh) => mesh.name === 'pioneer-wreck-fragment')).toHaveLength(0);
  ship.dispose();
  scene.dispose();
  engine.dispose();
});
