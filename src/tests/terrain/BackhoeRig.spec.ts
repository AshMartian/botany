import { describe, expect, it } from 'vitest';
import { Mesh, NullEngine, Scene, StandardMaterial, TransformNode, Vector3 } from '@babylonjs/core';
import { buildBackhoe, poseBackhoe, backhoeAngles } from '@/models/building/BackhoeRig';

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
