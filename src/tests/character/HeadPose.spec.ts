import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  LoadAssetContainerAsync,
  Animation,
  AnimationGroup,
  Matrix,
  Mesh,
  NullEngine,
  Quaternion,
  Scene,
  Skeleton,
  Vector3,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { mountHeadLook } from '@/models/common/character/HeadLook';
import {
  getPlayerHeadPose,
  mountPlayerHeadPose,
  playerEyeMount,
} from '@/models/common/character/HeadPose';

async function rig() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const source = await LoadAssetContainerAsync(
    new Uint8Array(readFileSync('public/resources/graphics/characters/SpaceGirl.glb')),
    scene,
    { pluginExtension: '.glb', pluginOptions: { gltf: { skipMaterials: true } } }
  );
  const entries = source.instantiateModelsToScene((name) => name);
  const root = new Mesh('head-pose-root', scene);
  for (const node of entries.rootNodes) node.parent = root;
  const skeleton = entries.skeletons[0];
  const bone = skeleton.bones.find((joint) => joint.name.split(':').pop() === 'Head')!;
  const head = bone.getTransformNode()!;
  const aim = new Mesh('look intent', scene);
  const torso = root;
  const chassis = new Mesh('Terr-A chassis', scene);
  chassis.parent = root;
  chassis.metadata = { frame: { head: 100, neck: 100, depth: 100 } };
  const look = mountHeadLook(skeleton, aim, torso)!;
  const publisher = mountPlayerHeadPose(scene, 'self', skeleton, root, aim, torso)!;
  return {
    engine,
    scene,
    source,
    entries,
    root,
    skeleton,
    bone,
    head,
    aim,
    torso,
    chassis,
    look,
    publisher,
  };
}

test('each shipped clip publishes its actual transformed eye after authored head and gaze', async () => {
  const r = await rig();
  try {
    expect(getPlayerHeadPose(r.scene, 'self')?.valid).toBe(false);
    for (const clip of r.entries.animationGroups) {
      clip.start(true);
      for (const phase of [0.2, 0.5, 0.8]) {
        r.scene.onBeforeAnimationsObservable.notifyObservers(r.scene);
        clip.goToFrame(clip.from + (clip.to - clip.from) * phase);
        r.aim.rotation.set(0.4, -0.5, 0);
        r.look();
        r.publisher.publish(r.look.getWeight());
        const pose = getPlayerHeadPose(r.scene, 'self')!;
        const skin = r.bone
          .getAbsoluteInverseBindMatrix()
          .multiply(r.head.computeWorldMatrix(true));
        const expectedEye = Vector3.TransformCoordinates(
          new Vector3(0, playerEyeMount.heightM, playerEyeMount.forwardM),
          skin
        );
        expect(pose.valid, clip.name).toBe(true);
        expect(pose.frame).toBe(r.scene.getFrameId());
        expect(Vector3.Distance(pose.position, expectedEye), clip.name + ' eye').toBeLessThan(1e-6);
        expect(Vector3.Distance(pose.headPosition, r.head.getAbsolutePosition())).toBeLessThan(
          1e-6
        );
        expect(pose.cameraRotation.length()).toBeCloseTo(1, 8);
        expect(pose.eyeNodeId).toBe(r.publisher.eye.id);
        expect(r.publisher.eye.parent).toBe(r.publisher.eyeMount);
        expect(r.publisher.eyeMount.parent).toBe(r.head);
        expect(Math.abs(Quaternion.Dot(pose.eyeRotation, pose.headRotation))).toBeCloseTo(1, 8);
      }
      r.look.prepare();
      clip.stop();
    }
  } finally {
    r.publisher.dispose();
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
  }
});

test('authored eye tracks move the camera mount without changing the head or being reset', async () => {
  const r = await rig();
  try {
    r.look();
    r.publisher.publish();
    const before = getPlayerHeadPose(r.scene, 'self')!;
    const oldPosition = before.position.clone();
    const headPosition = before.headPosition.clone();
    const headRotation = before.headRotation.clone();
    const boneRotation = r.head.rotationQuaternion!.clone();
    const offset = new Vector3(0.04, -0.02, 0.08);
    const rotation = Quaternion.RotationYawPitchRoll(0.2, 0.1, 0.15);
    const positionTrack = new Animation(
      'authored eye translation',
      'position',
      30,
      Animation.ANIMATIONTYPE_VECTOR3
    );
    positionTrack.setKeys([
      { frame: 0, value: Vector3.Zero() },
      { frame: 10, value: offset },
    ]);
    const rotationTrack = new Animation(
      'authored eye rotation',
      'rotationQuaternion',
      30,
      Animation.ANIMATIONTYPE_QUATERNION
    );
    rotationTrack.setKeys([
      { frame: 0, value: Quaternion.Identity() },
      { frame: 10, value: rotation },
    ]);
    const shot = new AnimationGroup('eye motion only', r.scene);
    shot.addTargetedAnimation(positionTrack, r.publisher.eye);
    shot.addTargetedAnimation(rotationTrack, r.publisher.eye);
    shot.start(false);
    shot.goToFrame(10);
    for (let i = 0; i < 3; i++) r.publisher.publish();
    const pose = getPlayerHeadPose(r.scene, 'self')!;
    expect(Vector3.Distance(pose.position, oldPosition)).toBeGreaterThan(0.02);
    expect(Vector3.Distance(pose.position, r.publisher.eye.getAbsolutePosition())).toBeLessThan(
      1e-7
    );
    expect(Vector3.Distance(r.publisher.eye.position, offset)).toBeLessThan(1e-7);
    expect(Math.abs(Quaternion.Dot(r.publisher.eye.rotationQuaternion!, rotation))).toBeCloseTo(
      1,
      8
    );
    expect(Math.abs(Quaternion.Dot(pose.cameraRotation, pose.eyeRotation))).toBeCloseTo(1, 8);
    expect(Math.abs(Quaternion.Dot(pose.cameraRotation, headRotation))).toBeLessThan(0.999);
    expect(Vector3.Distance(pose.headPosition, headPosition)).toBeLessThan(1e-7);
    expect(Math.abs(Quaternion.Dot(pose.headRotation, headRotation))).toBeCloseTo(1, 8);
    expect(Math.abs(Quaternion.Dot(r.head.rotationQuaternion!, boneRotation))).toBeCloseTo(1, 8);
    r.chassis.metadata.frame.neck = 120;
    r.publisher.publish();
    expect(Vector3.Distance(r.publisher.eye.position, offset)).toBeLessThan(1e-7);
    expect(Math.abs(Quaternion.Dot(r.publisher.eye.rotationQuaternion!, rotation))).toBeCloseTo(
      1,
      8
    );
    shot.dispose();
  } finally {
    r.publisher.dispose();
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
  }
});

test('eye follows final head/root motion instead of proxy position and retains full vertical aim', async () => {
  const r = await rig();
  try {
    const rest = Quaternion.FromRotationMatrix(r.bone.getBindMatrix().getRotationMatrix());
    for (const [pitch, yaw] of [
      [Math.PI / 2, 0],
      [-Math.PI / 2, 0.8],
      [0.6, -2.3],
    ]) {
      r.look.prepare();
      r.head.rotationQuaternion!.copyFrom(rest);
      r.aim.rotation.set(pitch, yaw, 0);
      r.look();
      r.publisher.publish();
      const pose = getPlayerHeadPose(r.scene, 'self')!;
      const rotation = Matrix.Identity();
      pose.cameraRotation.toRotationMatrix(rotation);
      const actual = Vector3.TransformNormal(Vector3.Forward(), rotation).normalize();
      const expected = new Vector3(
        Math.sin(yaw) * Math.cos(pitch),
        -Math.sin(pitch),
        Math.cos(yaw) * Math.cos(pitch)
      );
      expect(Vector3.Distance(actual, expected)).toBeLessThan(0.001);
    }
    const original = getPlayerHeadPose(r.scene, 'self')!.position.clone();
    r.aim.position.set(1000, 1000, 1000);
    r.publisher.publish();
    expect(Vector3.Distance(original, getPlayerHeadPose(r.scene, 'self')!.position)).toBeLessThan(
      1e-7
    );
    r.root.position.addInPlace(new Vector3(4, -2, 7));
    r.publisher.publish();
    expect(
      Vector3.Distance(
        original.add(new Vector3(4, -2, 7)),
        getPlayerHeadPose(r.scene, 'self')!.position
      )
    ).toBeLessThan(1e-6);
  } finally {
    r.publisher.dispose();
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
  }
});

test('pose ownership is player/scene scoped and old disposal cannot remove a replacement', async () => {
  const r = await rig();
  const otherEngine = new NullEngine();
  const otherScene = new Scene(otherEngine);
  try {
    r.look();
    r.publisher.publish();
    expect(getPlayerHeadPose(otherScene, 'self')).toBeUndefined();
    expect(getPlayerHeadPose(r.scene, 'other')).toBeUndefined();
    const replacement = mountPlayerHeadPose(r.scene, 'self', r.skeleton, r.root, r.aim, r.torso)!;
    expect(r.publisher.eye.isDisposed()).toBe(true);
    expect(r.publisher.eyeMount.isDisposed()).toBe(true);
    r.publisher.dispose();
    replacement.publish();
    expect(getPlayerHeadPose(r.scene, 'self')?.valid).toBe(true);
    expect(replacement.eye.isDisposed()).toBe(false);
    r.root.dispose();
    expect(getPlayerHeadPose(r.scene, 'self')).toBeUndefined();
    expect(replacement.eye.isDisposed()).toBe(true);
    expect(replacement.eyeMount.isDisposed()).toBe(true);
    replacement.dispose();
    const empty = new Skeleton('empty', 'empty', otherScene);
    const root = new Mesh('missing head', otherScene);
    expect(mountPlayerHeadPose(otherScene, 'self', empty, root, root, root)).toBeUndefined();
  } finally {
    r.publisher.dispose();
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
    otherScene.dispose();
    otherEngine.dispose();
  }
});

test('head-attached camera retains full look intent through a parent lean and counter-pose', async () => {
  const r = await rig();
  try {
    const rest = Quaternion.FromRotationMatrix(r.bone.getBindMatrix().getRotationMatrix());
    const neck = r.bone.getParent()!.getTransformNode()!;
    const neckRest = neck.rotationQuaternion!.clone();
    r.head.rotationQuaternion!.copyFrom(rest);
    r.aim.rotation.set(1.1, 0, 0);
    r.look();
    r.publisher.publish();
    const baseline = getPlayerHeadPose(r.scene, 'self')!;
    const cameraRotation = baseline.cameraRotation.clone();
    const eye = baseline.position.clone();
    const head = baseline.headPosition.clone();
    r.look.prepare();
    neck.rotationQuaternion!.copyFrom(
      neckRest.multiply(Quaternion.RotationAxis(Vector3.Right(), 0.6))
    );
    r.head.rotationQuaternion!.copyFrom(
      rest.multiply(Quaternion.RotationAxis(Vector3.Right(), -0.6))
    );
    r.look();
    r.publisher.publish();
    const moved = getPlayerHeadPose(r.scene, 'self')!;
    expect(Math.abs(Quaternion.Dot(moved.cameraRotation, cameraRotation))).toBeCloseTo(1, 8);
    expect(Vector3.Distance(moved.headPosition, head)).toBeGreaterThan(0.01);
    expect(
      Vector3.Distance(moved.position.subtract(eye), moved.headPosition.subtract(head))
    ).toBeLessThan(1e-5);
  } finally {
    r.publisher.dispose();
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
  }
});
