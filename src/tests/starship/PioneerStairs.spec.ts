import { it, expect } from 'vitest';
import { NullEngine, Scene, TransformNode, Ray, Vector3, MeshBuilder } from '@babylonjs/core';
import { createPioneerStairs } from '@/models/starship/PioneerStairs';
import {
  landingDustStrength,
  createPioneerLandingDust,
} from '@/models/starship/PioneerLandingDust';
it('supports foot rays continuously from the ground lip into the hatch and follows the ship anchor', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode('ship', scene),
    stairs = createPioneerStairs(scene, root);
  root.position.set(20, 30, 40);
  stairs.mesh.computeWorldMatrix(true);
  for (let z = 0.6; z <= 5.1; z += 0.15) {
    const hit = new Ray(new Vector3(20, 35, 40 + z), Vector3.Down(), 10).intersectsMesh(
      stairs.mesh
    );
    expect(hit.hit, `stair support at ${z}`).toBe(true);
    expect(hit.pickedPoint!.y).toBeGreaterThan(29.9);
  }
  stairs.setDeployed(false);
  expect(stairs.mesh.checkCollisions).toBe(false);
  expect(stairs.mesh.isEnabled()).toBe(false);
  stairs.dispose();
  scene.dispose();
  engine.dispose();
});
it('allows an ellipsoid to walk up the sloped collision surface without teleporting', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode('ship', scene),
    stairs = createPioneerStairs(scene, root);
  scene.collisionsEnabled = true;
  stairs.conformGround(() => -0.65);
  stairs.mesh.computeWorldMatrix(true);
  const ground = MeshBuilder.CreateGround('ground', { width: 20, height: 20 }, scene);
  ground.position.y = -0.65;
  ground.checkCollisions = true;
  ground.computeWorldMatrix(true);
  const body = MeshBuilder.CreateBox(
    'walking actor',
    { width: 0.6, height: 1.78, depth: 0.6 },
    scene
  );
  body.ellipsoid = new Vector3(0.3, 0.89, 0.3);
  body.position.set(0, 0.32, 7.1);
  for (let i = 0; i < 500 && body.position.z > 1.1; i++) {
    body.computeWorldMatrix(true);
    const support = scene.pickWithRay(
      new Ray(body.position.clone(), Vector3.Down(), 1.15),
      (m) => m.checkCollisions && m.isEnabled()
    );
    const vertical = support?.pickedPoint ? support.pickedPoint.y + 0.96 - body.position.y : -0.01;
    body.moveWithCollisions(new Vector3(0, vertical, -0.04));
  }
  expect(body.position.z).toBeLessThan(2);
  expect(body.position.y).toBeGreaterThan(2.5);
  for (let i = 0; i < 260 && body.position.z < 7.3; i++) {
    body.computeWorldMatrix(true);
    const support = scene.pickWithRay(
      new Ray(body.position.clone(), Vector3.Down(), 1.15),
      (m) => m.checkCollisions && m.isEnabled()
    );
    body.moveWithCollisions(
      new Vector3(
        0,
        support?.pickedPoint ? support.pickedPoint.y + 0.96 - body.position.y : -0.01,
        0.04
      )
    );
  }
  expect(body.position.z).toBeGreaterThan(7);
  expect(body.position.y).toBeLessThan(0.45);
  stairs.dispose();
  scene.dispose();
  engine.dispose();
});
it('emits bounded dust only under nearby thrust and stops the residual cloud', () => {
  expect(landingDustStrength(50, 1)).toBe(0);
  expect(landingDustStrength(0, 0)).toBe(0);
  expect(landingDustStrength(2, 0.8)).toBeGreaterThan(0.6);
  const engine = new NullEngine(),
    scene = new Scene(engine),
    dust = createPioneerLandingDust(scene);
  dust.update(new Vector3(0, 2, 0), 0, 0.8, 0.1);
  expect(dust.system.emitRate).toBeGreaterThan(0);
  for (let i = 0; i < 20; i++) dust.update(Vector3.Zero(), 0, 0, 0.1);
  expect(dust.system.emitRate).toBe(0);
  expect(dust.active).toBe(false);
  dust.dispose();
  scene.dispose();
  engine.dispose();
});
it('conforms both stair lip edges to ground after parent yaw and tilt', () => {
  const engine = new NullEngine(),
    scene = new Scene(engine),
    root = new TransformNode('tilted ship', scene),
    stairs = createPioneerStairs(scene, root);
  root.position.set(12, 20, -30);
  root.rotation.set(0.08, 0.6, -0.06);
  stairs.conformGround(() => 20.1);
  const vertices = stairs.mesh.getVerticesData('position')!;
  for (const index of [18, 21]) {
    const end = Vector3.TransformCoordinates(
      Vector3.FromArray(vertices, index),
      root.getWorldMatrix()
    );
    expect(end.y).toBeCloseTo(20.125, 4);
  }
  stairs.dispose();
  scene.dispose();
  engine.dispose();
});
