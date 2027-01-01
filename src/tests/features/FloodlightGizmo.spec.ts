import { afterEach, beforeEach, expect, it } from 'vitest';
import { FreeCamera, Mesh, NullEngine, Quaternion, Ray, Scene, Vector3 } from '@babylonjs/core';
import { beamEndpoints, createFloodlightGizmo, gripPosition } from '@/services/FloodlightGizmo';
import { floodlightSettings } from '@/models/building/FloodlightSpec';

let scene: Scene, engine: NullEngine, camera: FreeCamera;
beforeEach(() => {
  engine = new NullEngine();
  scene = new Scene(engine);
  camera = new FreeCamera('drone', new Vector3(0, 7, -12), scene);
});
afterEach(() => {
  scene.dispose();
  engine.dispose();
});

const site = {
  position: { x: 1, y: 2, z: 3 },
  rotation: Quaternion.RotationYawPitchRoll(Math.PI / 2, 0, 0),
};
it('keeps the center hollow at the rotated lens, facing the drone at a constant screen size', () => {
  const points = beamEndpoints(site, floodlightSettings());
  expect(Vector3.Distance(points.head, new Vector3(1.9, 6.2, 3))).toBeLessThan(1e-6);
  expect(points.target.y).toBeCloseTo(2);
  expect(points.target.x).toBeCloseTo(5.05);
  const grip = createFloodlightGizmo(scene);
  const mesh = scene.getMeshByName('floodlight-grip') as Mesh;
  for (const orbit of [new Vector3(10, 16, 7), new Vector3(-22, 9, 30)]) {
    camera.position.copyFrom(orbit);
    camera.setTarget(points.head);
    camera.getViewMatrix(true);
    const center = gripPosition(camera, points.head, 800, 0, -44);
    grip.update({ ...points, grip: center }, 800, false);
    const projected = Vector3.TransformCoordinates(center, camera.getTransformationMatrix());
    expect(projected.y * 400).toBeCloseTo(44, 2);
    const matrix = mesh.computeWorldMatrix(true);
    const ray = Ray.CreateNewFromTo(orbit, center);
    ray.length += 1;
    expect(scene.pickWithRay(ray, (m) => m === mesh)?.hit).toBe(false);
    const axis = Vector3.TransformNormal(Vector3.Forward(), matrix).normalize();
    expect(Vector3.Dot(axis, camera.getForwardRay().direction)).toBeCloseTo(1);
    const radius = Vector3.TransformCoordinates(new Vector3(12, 0, 0), matrix);
    const ndc = Vector3.TransformCoordinates(radius, camera.getTransformationMatrix());
    expect(ndc.x * engine.getAspectRatio(camera) * 400).toBeCloseTo(12, 2);
  }
  grip.dispose();
});

it('does not intercept scene picking or leak geometry or materials when leaving Manage', () => {
  const points = beamEndpoints(site, floodlightSettings());
  const materialCount = scene.materials.length;
  const grip = createFloodlightGizmo(scene);
  grip.update({ ...points, grip: points.head.add(Vector3.Up()) }, 720, true);
  expect(scene.meshes).toHaveLength(4);
  for (const mesh of scene.meshes) {
    expect(mesh.isPickable).toBe(false);
    expect(mesh.renderingGroupId).toBe(3);
  }
  grip.update(undefined, 720, false);
  expect(scene.meshes.every((m) => !m.isEnabled())).toBe(true);
  grip.dispose();
  expect(scene.meshes).toHaveLength(0);
  expect(scene.materials.length).toBe(materialCount);
});
