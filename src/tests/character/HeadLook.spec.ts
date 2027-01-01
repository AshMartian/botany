import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  LoadAssetContainerAsync,
  MeshBuilder,
  NullEngine,
  Quaternion,
  Scene,
  Vector3,
} from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { mountHeadLook } from '@/models/common/character/HeadLook';

async function rig() {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  const source = await LoadAssetContainerAsync(
    new Uint8Array(readFileSync('public/resources/graphics/characters/SpaceGirl.glb')),
    scene,
    {
      pluginExtension: '.glb',
      pluginOptions: { gltf: { skipMaterials: true } },
    }
  );
  const entries = source.instantiateModelsToScene((name) => name);
  const skeleton = entries.skeletons[0];
  const bone = skeleton.bones.find((b) => b.name.split(':').pop() === 'Head')!;
  const node = bone.getTransformNode()!;
  const aim = MeshBuilder.CreateBox('eye proxy', {}, scene);
  const torso = MeshBuilder.CreateBox('torso heading', {}, scene);
  const look = mountHeadLook(skeleton, aim, torso)!;
  return { engine, scene, entries, bone, node, aim, torso, look };
}
const equivalent = (a: Quaternion, b: Quaternion) =>
  1 - Math.abs(Quaternion.Dot(a.normalizeToNew(), b.normalizeToNew()));

test('all shipped head tracks survive additive gaze on the real mirrored rig without drift', async () => {
  const r = await rig();
  try {
    const rest = Quaternion.FromRotationMatrix(r.bone.getBindMatrix().getRotationMatrix());
    let observedAuthoredMotion = 0;
    for (const clip of r.entries.animationGroups) {
      clip.start(true);
      for (const phase of [0.2, 0.5, 0.8]) {
        r.scene.onBeforeAnimationsObservable.notifyObservers(r.scene);
        clip.goToFrame(clip.from + (clip.to - clip.from) * phase);
        const authored = r.node.rotationQuaternion!.clone();
        r.aim.rotation.set(0.6, -0.8, 0);
        r.look();
        const first = r.node.rotationQuaternion!.clone();
        for (let i = 0; i < 20; i++) r.look();
        expect(equivalent(first, r.node.rotationQuaternion!), clip.name + ' no drift').toBeLessThan(
          1e-10
        );
        r.look.prepare();
        expect(
          equivalent(authored, r.node.rotationQuaternion!),
          clip.name + ' restored author'
        ).toBeLessThan(1e-10);
        r.node.rotationQuaternion!.copyFrom(rest);
        r.look();
        const gazeOnly = r.node.rotationQuaternion!.clone();
        r.look.prepare();
        r.node.rotationQuaternion!.copyFrom(authored);
        r.look();
        const retained = gazeOnly.conjugate().multiply(r.node.rotationQuaternion!);
        const original = rest.conjugate().multiply(authored);
        expect(equivalent(retained, original), clip.name + ' retained head track').toBeLessThan(
          1e-9
        );
        observedAuthoredMotion = Math.max(observedAuthoredMotion, equivalent(rest, authored));
      }
      r.look.prepare();
      clip.stop();
    }
    expect(observedAuthoredMotion).toBeGreaterThan(0.001);
  } finally {
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
  }
});

test('neutral head pose follows anatomical gaze clamps, including full player-look poles', async () => {
  const r = await rig();
  try {
    const rest = Quaternion.FromRotationMatrix(r.bone.getBindMatrix().getRotationMatrix());
    const localForward = Vector3.TransformNormal(
      Vector3.Forward(),
      r.bone.getAbsoluteInverseBindMatrix()
    ).normalize();
    for (const [pitch, yaw] of [
      [0, 0],
      [-0.7, 0.9],
      [0.9, -1.1],
      [1.55, 2.6],
      [-1.55, -2.6],
    ]) {
      r.look.prepare();
      r.node.rotationQuaternion!.copyFrom(rest);
      r.aim.rotation.set(pitch, yaw, 0);
      r.look();
      const y = Math.max(-1.22, Math.min(1.22, yaw));
      const p = Math.max(-0.8, Math.min(1.05, pitch));
      const expected = new Vector3(
        Math.sin(y) * Math.cos(p),
        -Math.sin(p),
        Math.cos(y) * Math.cos(p)
      );
      const actual = Vector3.TransformNormal(
        localForward,
        r.node.computeWorldMatrix(true)
      ).normalize();
      expect(Vector3.Distance(actual, expected)).toBeLessThan(0.001);
    }
  } finally {
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
  }
});

test('animation-owned gaze release preserves authored head pose and external writes', async () => {
  const r = await rig();
  try {
    const clip = r.entries.animationGroups.find((g) => g.name.startsWith('JumpFinish'))!;
    clip.start(false);
    clip.goToFrame((clip.from + clip.to) / 2);
    const authored = r.node.rotationQuaternion!.clone();
    r.aim.rotation.set(-1.5, 2.4, 0);
    r.look(0);
    expect(equivalent(authored, r.node.rotationQuaternion!)).toBeLessThan(1e-10);
    expect(r.look.getWeight()).toBe(0);
    r.look(1);
    const external = authored.multiply(Quaternion.RotationYawPitchRoll(0.1, 0.2, 0.3));
    r.node.rotationQuaternion!.copyFrom(external);
    r.look.prepare();
    expect(equivalent(external, r.node.rotationQuaternion!)).toBeLessThan(1e-10);
  } finally {
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
  }
});

test('parent lean and authored head counter-tilt are retained together without double compensation', async () => {
  const r = await rig();
  try {
    const rest = Quaternion.FromRotationMatrix(r.bone.getBindMatrix().getRotationMatrix());
    const neck = r.bone.getParent()!.getTransformNode()!;
    const neckRest = neck.rotationQuaternion!.clone();
    const localForward = Vector3.TransformNormal(
      Vector3.Forward(),
      r.bone.getAbsoluteInverseBindMatrix()
    ).normalize();
    const observed = () =>
      Vector3.TransformNormal(localForward, r.node.computeWorldMatrix(true)).normalize();
    r.node.rotationQuaternion!.copyFrom(rest);
    r.aim.rotation.set(1.05, 0, 0);
    r.look();
    const baseline = observed();
    for (const counterTilt of [-0.45, -0.33]) {
      r.look.prepare();
      neck.rotationQuaternion!.copyFrom(
        neckRest.multiply(Quaternion.RotationAxis(Vector3.Right(), 0.45))
      );
      r.node.rotationQuaternion!.copyFrom(
        rest.multiply(Quaternion.RotationAxis(Vector3.Right(), counterTilt))
      );
      r.look();
      const difference = Math.acos(Math.max(-1, Math.min(1, Vector3.Dot(baseline, observed()))));
      // Equal opposing authored rotations leave intent intact; incomplete
      // counter-rotation retains the remaining 0.12 rad of animation motion.
      expect(difference).toBeCloseTo(Math.abs(0.45 + counterTilt), 4);
    }
  } finally {
    r.look.dispose();
    r.scene.dispose();
    r.engine.dispose();
  }
});
