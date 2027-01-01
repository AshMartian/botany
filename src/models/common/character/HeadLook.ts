import { Matrix, Quaternion, Vector3, type AbstractMesh, type Skeleton } from '@babylonjs/core';

/** Shared by the actor and rendered animation audits: release gaze around the tumble. */
export function landingRollGazeWeight(phase: number) {
  const release = Math.max(0, Math.min(1, phase / 0.12, (1 - phase) / 0.18));
  return 1 - release * release * (3 - 2 * release);
}

/** Add player gaze to the authored head pose after animation and physical overlays. */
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
  const authored = Quaternion.Identity();
  const applied = Quaternion.Identity();
  const authoredDelta = Quaternion.Identity();
  const inverseRest = rest.conjugate();
  // Calibrate gaze independently of the current animated neck/spine. Using
  // their live lean here would cancel it before reapplying an authored Head
  // counter-pose, counting that compensation twice during physical actions.
  const mountingRotation = node.rotationQuaternion.clone();
  node.rotationQuaternion.copyFrom(rest);
  const neutralToTorso = node
    .computeWorldMatrix(true)
    .multiply(Matrix.Invert(torso.computeWorldMatrix(true)));
  node.rotationQuaternion.copyFrom(mountingRotation);
  node.computeWorldMatrix(true);
  const neutralWorld = Matrix.Identity();
  const inverseNeutral = Matrix.Identity();
  let changed = false;
  let weight = 1;
  const prepare = () => {
    // Remove only this layer. A later authored write must not be mistaken for
    // our previous output, including clips that deliberately omit Head keys.
    if (changed && node.rotationQuaternion?.equalsWithEpsilon(applied, 1e-7))
      node.rotationQuaternion.copyFrom(authored);
    changed = false;
  };
  const scene = head.getScene();
  const observer = scene.onBeforeAnimationsObservable.add(prepare);
  const apply = (gazeWeight = 1) => {
    prepare();
    authored.copyFrom(node.rotationQuaternion!);
    inverseRest.multiplyToRef(authored, authoredDelta);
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
    neutralToTorso.multiplyToRef(torso.computeWorldMatrix(true), neutralWorld);
    neutralWorld.invertToRef(inverseNeutral);
    const target = Vector3.TransformNormal(wanted, inverseNeutral).normalize();
    Quaternion.FromUnitVectorsToRef(localForward, target, delta);
    node.rotationQuaternion!.multiplyInPlace(delta).normalize();
    weight = Math.max(0, Math.min(1, gazeWeight));
    Quaternion.SlerpToRef(rest, node.rotationQuaternion!, weight, node.rotationQuaternion!);
    // Head animation is an additive residual over the calibrated bind frame;
    // it remains visible instead of being flattened into the look direction.
    node.rotationQuaternion!.multiplyInPlace(authoredDelta).normalize();
    applied.copyFrom(node.rotationQuaternion!);
    changed = true;
    node.computeWorldMatrix(true);
  };
  return Object.assign(apply, {
    prepare,
    getWeight: () => weight,
    dispose() {
      prepare();
      scene.onBeforeAnimationsObservable.remove(observer);
    },
  });
}
