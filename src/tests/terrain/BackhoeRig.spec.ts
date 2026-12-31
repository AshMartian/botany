import { backhoeMotion } from '@/models/terrain/BackhoeMotion';
import { describe, expect, it } from 'vitest';
import {
  Mesh,
  NullEngine,
  Scene,
  StandardMaterial,
  TransformNode,
  Vector3,
  VertexBuffer,
} from '@babylonjs/core';
import {
  buildBackhoe,
  poseBackhoe,
  poseBackhoeContact,
  backhoeAngles,
} from '@/models/building/BackhoeRig';

describe('articulated bucket rig', () => {
  it('reaches deep and sideways work points with both links and telescoping hydraulics', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      root = new TransformNode('rig', scene);
    const material = new StandardMaterial('metal', scene);
    const rig = buildBackhoe(root, 'C', material, material),
      count = scene.meshes.length;
    expect(count).toBeLessThanOrEqual(5);
    expect(
      scene.meshes.reduce(
        (n, m) =>
          n + (m.getTotalIndices() / 3) * Math.max(1, m instanceof Mesh ? m.thinInstanceCount : 0),
        0
      )
    ).toBeLessThanOrEqual(600);
    const ramLengths = new Set<number>();
    for (const point of [new Vector3(0, 0.5, 5), new Vector3(-2, -4, 4), new Vector3(2, 0, 7)]) {
      poseBackhoe(rig, point, 0.8);
      rig.bucket.computeWorldMatrix(true);
      expect(Vector3.Distance(rig.bucket.getAbsolutePosition(), point)).toBeLessThan(0.0001);
      for (const ram of rig.actuators) {
        ramLengths.add(Number(ram.length.toFixed(3)));
        expect(ram.length).toBeGreaterThan(0);
      }
    }
    expect(ramLengths.size).toBeGreaterThan(4);
    expect(scene.meshes.length).toBe(count);
    expect(
      root
        .getChildMeshes()
        .every((m) => m.metadata.decorative && !m.checkCollisions && !m.isPickable)
    ).toBe(true);
    scene.dispose();
    engine.dispose();
  });
  it('places the steel cutting edge on the dig floor throughout curl, depth and slew', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine);
    const root = new TransformNode('machine', scene),
      material = new StandardMaterial('metal', scene);
    const rig = buildBackhoe(root, 'C', material, material);
    for (const point of [
      new Vector3(0, -0.15, 5),
      new Vector3(-2, -4, 4),
      new Vector3(0.15, 2.15, -1.35),
    ]) {
      for (const curl of [0, 0.5, 1]) {
        poseBackhoeContact(rig, point, curl);
        const mesh = rig.bucket.getChildMeshes(true)[0] as Mesh;
        mesh.computeWorldMatrix(true);
        const positions = mesh.getVerticesData(VertexBuffer.PositionKind)!;
        let floor = Infinity;
        for (let i = 0; i < positions.length; i += 3) {
          floor = Math.min(
            floor,
            Vector3.TransformCoordinates(Vector3.FromArray(positions, i), mesh.getWorldMatrix()).y
          );
        }
        expect(floor).toBeCloseTo(point.y, 4);
      }
    }
    scene.dispose();
    engine.dispose();
  });
  it('keeps the real wrist continuous while the lowest steel support changes during curl', () => {
    const engine = new NullEngine(),
      scene = new Scene(engine),
      root = new TransformNode('rig', scene);
    const material = new StandardMaterial('metal', scene),
      rig = buildBackhoe(root, 'C', material, material);
    let previous: Vector3 | undefined,
      maxStep = 0;
    for (let i = 0; i <= 500; i++) {
      poseBackhoeContact(rig, new Vector3(0, -1, 5), i / 500);
      rig.bucket.computeWorldMatrix(true);
      const wrist = rig.bucket.getAbsolutePosition().clone();
      if (previous) maxStep = Math.max(maxStep, Vector3.Distance(previous, wrist));
      previous = wrist;
    }
    console.info('BUCKET_WRIST_MAX_CURL_STEP', maxStep);
    expect(maxStep).toBeLessThan(0.02);
    previous = undefined;
    let maxUnloadStep = 0;
    const stroke = { start: { x: -1, y: -3, z: 5 }, end: { x: -1, y: -3, z: 3.9 } };
    for (let i = 0; i <= 120; i++) {
      const motion = backhoeMotion(0.4 + i / 1000, stroke, stroke);
      poseBackhoeContact(
        rig,
        new Vector3(motion.contact.x, motion.contact.y, motion.contact.z),
        motion.curl
      );
      rig.bucket.computeWorldMatrix(true);
      const wrist = rig.bucket.getAbsolutePosition().clone();
      if (previous) maxUnloadStep = Math.max(maxUnloadStep, Vector3.Distance(previous, wrist));
      previous = wrist;
    }
    expect(maxUnloadStep).toBeLessThan(0.05);
    scene.dispose();
    engine.dispose();
  });
  it('bounds unreachable targets without NaNs or moving either authoritative anchor', () => {
    for (const [horizontal, vertical] of [
      [0, 0],
      [100, -100],
      [1, -5],
    ]) {
      const angles = backhoeAngles(horizontal, vertical);
      expect(Object.values(angles).every(Number.isFinite)).toBe(true);
      expect(angles.distance).toBeLessThan(9.75);
    }
  });
});
