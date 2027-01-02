import {
  Matrix,
  Quaternion,
  TransformNode,
  Vector3,
  type AbstractMesh,
  type Scene,
  type Skeleton,
} from '@babylonjs/core';

/** Metres in the same bind space used to fabricate the Terr-A helmet. */
export const playerEyeMount = { heightM: 1.605, forwardM: 0.26 } as const;

export interface PlayerHeadPose {
  readonly position: Vector3;
  readonly headPosition: Vector3;
  readonly headRotation: Quaternion;
  readonly eyeRotation: Quaternion;
  readonly cameraRotation: Quaternion;
  readonly bindEye: Vector3;
  readonly eyeNodeId: string;
  readonly eyeMountNodeId: string;
  valid: boolean;
  frame: number;
}

type Binding = {
  root: AbstractMesh;
  eye: TransformNode;
  pose: PlayerHeadPose;
  dispose: () => void;
};
const poses = new WeakMap<Scene, Map<string, Binding>>();

/** Observation only. Consumers copy vectors/quaternions; they do not mutate the rig. */
export function getPlayerHeadPose(scene: Scene, playerId: string | undefined) {
  if (!playerId || scene.isDisposed) return;
  const binding = poses.get(scene)?.get(playerId);
  if (!binding || binding.root.isDisposed() || binding.eye.isDisposed()) return;
  return binding.pose as Readonly<PlayerHeadPose>;
}

/** Publish only after animation, IK, action/landing overlays and additive gaze. */
export function mountPlayerHeadPose(
  scene: Scene,
  playerId: string,
  skeleton: Skeleton,
  root: AbstractMesh,
  aim: AbstractMesh,
  torso: AbstractMesh
) {
  const bone = skeleton.bones.find((joint) => joint.name.split(':').pop() === 'Head');
  const node = bone?.getTransformNode();
  if (!bone || !node) return;
  let players = poses.get(scene);
  if (!players) poses.set(scene, (players = new Map()));
  // Retire only the previous binding's owned anchors. Its actor may still be
  // finishing disposal, and must never remove this replacement later.
  players.get(playerId)?.dispose();
  const inverseBind = bone.getAbsoluteInverseBindMatrix().clone();
  const eyeMount = new TransformNode('playerEyeMount_' + playerId, scene);
  eyeMount.parent = node;
  eyeMount.rotationQuaternion = Quaternion.Identity();
  eyeMount.setPreTransformMatrix(inverseBind);
  const eye = new TransformNode('playerEye_' + playerId, scene);
  eye.parent = eyeMount;
  eye.rotationQuaternion = Quaternion.Identity();
  const skin = Matrix.Identity();
  const forward = Vector3.Forward();
  const up = Vector3.Up();
  const right = Vector3.Right();
  const fullAim = Quaternion.Identity();
  const clampedAim = Quaternion.Identity();
  const neutralAim = Quaternion.Identity();
  const appliedAim = Quaternion.Identity();
  const residual = Quaternion.Identity();
  const chassis = root.getChildMeshes().find((mesh) => mesh.name === 'Terr-A chassis');
  const pose: PlayerHeadPose = {
    position: Vector3.Zero(),
    headPosition: Vector3.Zero(),
    headRotation: Quaternion.Identity(),
    eyeRotation: Quaternion.Identity(),
    cameraRotation: Quaternion.Identity(),
    bindEye: Vector3.Zero(),
    eyeNodeId: eye.id,
    eyeMountNodeId: eyeMount.id,
    valid: false,
    frame: -1,
  };
  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    pose.valid = false;
    if (players?.get(playerId) === binding) players.delete(playerId);
    root.onDisposeObservable.remove(rootObserver);
    scene.onDisposeObservable.remove(sceneObserver);
    // Never recursively dispose attachments owned by a different system.
    if (!eye.isDisposed()) eye.dispose(true);
    if (!eyeMount.isDisposed()) eyeMount.dispose(true);
  };
  const rootObserver = root.onDisposeObservable.add(dispose);
  const sceneObserver = scene.onDisposeObservable.add(dispose);
  const binding: Binding = { root, eye, pose, dispose };
  players.set(playerId, binding);
  const orientation = (matrix: Matrix, result: Quaternion) => {
    Vector3.TransformNormalToRef(Vector3.Forward(), matrix, forward);
    Vector3.TransformNormalToRef(Vector3.Up(), matrix, up);
    forward.normalize();
    Vector3.CrossToRef(up, forward, right);
    right.normalize();
    Vector3.CrossToRef(forward, right, up);
    up.normalize();
    Quaternion.RotationQuaternionFromAxisToRef(right, up, forward, result);
    result.normalize();
  };
  return {
    eye,
    eyeMount,
    publish(gazeWeight = 1) {
      if (
        disposed ||
        root.isDisposed() ||
        node.isDisposed() ||
        eye.isDisposed() ||
        eyeMount.isDisposed()
      ) {
        pose.valid = false;
        return;
      }
      const frame = chassis?.metadata?.frame;
      const headScale = (frame?.head ?? 100) / 100;
      pose.bindEye.set(
        0,
        playerEyeMount.heightM + ((frame?.neck ?? 100) - 100) * 0.001 + (headScale - 1) * 0.117,
        Math.max(0.26, Math.min(0.28, (playerEyeMount.forwardM * (frame?.depth ?? 100)) / 100))
      );
      const world = node.computeWorldMatrix(true);
      inverseBind.multiplyToRef(world, skin);
      world.getTranslationToRef(pose.headPosition);
      // The skinned helmet's bind axes account for the imported mirrored rig.
      // Orthonormalize them instead of decomposing a possibly scaled matrix.
      orientation(skin, pose.headRotation);
      // The calibration parent carries inverse-bind scale/orientation exactly.
      // Its translation adds the fitted mount, leaving the child entirely
      // available to authored position/quaternion tracks between publications.
      Vector3.TransformNormalToRef(pose.bindEye, inverseBind, eyeMount.position);
      const eyeWorld = eye.computeWorldMatrix(true);
      eyeWorld.getTranslationToRef(pose.position);
      orientation(eyeWorld, pose.eyeRotation);

      const yawDifference = Math.atan2(
        Math.sin(aim.rotation.y - torso.rotation.y),
        Math.cos(aim.rotation.y - torso.rotation.y)
      );
      Quaternion.RotationYawPitchRollToRef(
        aim.rotation.y,
        Math.max(-Math.PI / 2, Math.min(Math.PI / 2, aim.rotation.x)),
        0,
        fullAim
      );
      Quaternion.RotationYawPitchRollToRef(
        torso.rotation.y + Math.max(-1.22, Math.min(1.22, yawDifference)),
        Math.max(-0.8, Math.min(1.05, aim.rotation.x)),
        0,
        clampedAim
      );
      Quaternion.RotationYawPitchRollToRef(torso.rotation.y, 0, 0, neutralAim);
      Quaternion.SlerpToRef(
        neutralAim,
        clampedAim,
        Math.max(0, Math.min(1, gazeWeight)),
        appliedAim
      );
      appliedAim.conjugateToRef(residual);
      fullAim.multiplyToRef(residual, residual);
      residual.multiplyToRef(pose.eyeRotation, pose.cameraRotation);
      pose.cameraRotation.normalize();
      pose.valid = [...pose.position.asArray(), ...pose.cameraRotation.asArray()].every(
        Number.isFinite
      );
      pose.frame = scene.getFrameId();
    },
    dispose,
  };
}
