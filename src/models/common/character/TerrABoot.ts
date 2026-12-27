import { Bone, Matrix, Quaternion, Vector3 } from '@babylonjs/core';

// The Humanoit toe joint bends at push-off, but a single rigid sole cannot.
// Limit the angle of a line from ankle to sole edge by the available height.
export function maxSolePitch(height: number, reach: number, drop: number) {
  const ratio = Math.max(0, height) / Math.hypot(reach, drop);
  // Continue on the tangent near the vertical to avoid a snap at asin(1).
  const limit =
    Math.asin(Math.min(0.94, ratio)) + Math.max(0, ratio - 0.94) / Math.sqrt(1 - 0.94 ** 2);
  return Math.max(0, limit - Math.atan2(drop, reach));
}

export const sole = {
  center: 0.059,
  halfLength: 0.128,
  halfWidth: 0.0715,
  bottom: 0.003,
  thickness: 0.058,
};

export function bootContact(bone: Bone) {
  const node = bone.getTransformNode();
  if (!node) return;
  const inverse = bone.getAbsoluteInverseBindMatrix();
  const ankle = inverse.clone().invert().getTranslation();
  const axis = Vector3.TransformNormal(Vector3.Right(), inverse).normalize();
  const skin = Matrix.Identity();
  return (scale: number, weight: number) => {
    if (!node.rotationQuaternion) return;
    inverse.multiplyToRef(node.computeWorldMatrix(true), skin);
    const m = skin.m;
    const pitch = Math.atan2(-m[9], m[5]);
    const pos = node.getAbsolutePosition();
    const direction = pitch < 0 ? -1 : 1;
    const reach = sole.halfLength * scale + direction * (sole.center - ankle.z);
    // Sample the leading edge, including camber across the sole.
    const offset = direction * reach;
    const drop = ankle.y - sole.bottom;
    const terrain = window.terrainManager;
    if (!terrain) return;
    const ground = terrain.sampleHeightAtEngine(
      pos.x + offset * m[8] - drop * m[4],
      pos.z + offset * m[10] - drop * m[6]
    );
    if (!ground) return;
    const height = pos.y - ground.y - Math.abs(m[1]) * sole.halfWidth * scale;
    const excess = Math.abs(pitch) - maxSolePitch(height, reach, drop);
    if (excess > 0.001) {
      const correction = -direction * excess * weight;
      node.rotationQuaternion = node.rotationQuaternion.multiply(
        Quaternion.RotationAxis(axis, correction)
      );
      inverse.multiplyToRef(node.computeWorldMatrix(true), skin);
    }
    // Recheck both bevels after rotation. On slopes the heel can be
    // supporting the robot even when the toe is lower in world space.
    let gap = Infinity;
    for (let side = -1; side <= 1; side += 2) {
      const z = sole.center - ankle.z + side * (sole.halfLength * scale - 0.005);
      for (const edge of [-1, 1]) {
        const x = edge * (sole.halfWidth * scale - 0.01);
        const floor = terrain.sampleHeightAtEngine(
          pos.x + x * m[0] + z * m[8] - drop * m[4],
          pos.z + x * m[2] + z * m[10] - drop * m[6]
        );
        if (floor) gap = Math.min(gap, pos.y + x * m[1] + z * m[9] - drop * m[5] - floor.y);
      }
    }
    return gap;
  };
}
