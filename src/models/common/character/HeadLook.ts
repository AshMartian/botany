import { Matrix, Quaternion, Vector3, type AbstractMesh, type Skeleton } from '@babylonjs/core';

/** Apply the gaze after animation/IK, without ever feeding it into the eye camera. */
export function mountHeadLook(skeleton: Skeleton, head: AbstractMesh, torso: AbstractMesh) {
  const bone = skeleton.bones.find((joint) => joint.name.split(':').pop() === 'Head');
  const node = bone?.getTransformNode();
  if (!bone || !node?.rotationQuaternion) return;
  const rest = Quaternion.FromRotationMatrix(bone.getBindMatrix().getRotationMatrix());
  const localForward = Vector3.TransformNormal(
    Vector3.Forward(),
    bone.getAbsoluteInverseBindMatrix()
  ).normalize();
  const delta = Quaternion.Identity();
  return () => {
    // An absolute rest-based correction prevents drift when an animation has
    // no head track, and wins over tracks that do key the head every frame.
    node.rotationQuaternion!.copyFrom(rest);
    const yawDifference = Math.atan2(
      Math.sin(head.rotation.y - torso.rotation.y),
      Math.cos(head.rotation.y - torso.rotation.y)
    );
    const yaw = torso.rotation.y + Math.max(-1.22, Math.min(1.22, yawDifference));
    const pitch = Math.max(-0.8, Math.min(1.05, head.rotation.x));
    const wanted = new Vector3(
      Math.sin(yaw) * Math.cos(pitch),
      -Math.sin(pitch),
      Math.cos(yaw) * Math.cos(pitch)
    );
    const inverse = Matrix.Invert(node.computeWorldMatrix(true));
    const target = Vector3.TransformNormal(wanted, inverse).normalize();
    Quaternion.FromUnitVectorsToRef(localForward, target, delta);
    node.rotationQuaternion!.multiplyInPlace(delta).normalize();
    node.computeWorldMatrix(true);
  };
}
