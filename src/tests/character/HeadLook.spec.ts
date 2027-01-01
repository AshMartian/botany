import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { LoadAssetContainerAsync, MeshBuilder, NullEngine, Scene, Vector3 } from '@babylonjs/core';
import '@babylonjs/loaders/glTF';
import { mountHeadLook } from '@/models/common/character/HeadLook';

test('the real mirrored Terr-A rig looks toward player aim after animated head tracks without drift', async () => {
  const engine = new NullEngine();
  const scene = new Scene(engine);
  try {
    const source = await LoadAssetContainerAsync(
      new Uint8Array(readFileSync('public/resources/graphics/characters/SpaceGirl.glb')),
      scene,
      {
        pluginExtension: '.glb',
        pluginOptions: { gltf: { skipMaterials: true } },
      }
    );
    const rig = source.instantiateModelsToScene((name) => name);
    const skeleton = rig.skeletons[0];
    const bone = skeleton.bones.find((b) => b.name.split(':').pop() === 'Head')!;
    const node = bone.getTransformNode()!;
    const aim = MeshBuilder.CreateBox('eye proxy', {}, scene);
    const torso = MeshBuilder.CreateBox('torso heading', {}, scene);
    const look = mountHeadLook(skeleton, aim, torso)!;
    expect(look).toBeTypeOf('function');
    const localForward = Vector3.TransformNormal(
      Vector3.Forward(),
      bone.getAbsoluteInverseBindMatrix()
    ).normalize();
    const observed = () =>
      Vector3.TransformNormal(localForward, node.computeWorldMatrix(true)).normalize();
    for (const clip of rig.animationGroups.filter((g) => /Idle|Walk|Run|Jump/.test(g.name))) {
      clip.start(true);
      for (const [pitch, yaw] of [
        [0, 0],
        [-0.7, 0.9],
        [0.9, -1.1],
        [1.55, 2.6],
        [-1.55, -2.6],
      ]) {
        clip.goToFrame((clip.from + clip.to) / 2);
        aim.rotation.set(pitch, yaw, 0);
        const y = Math.max(-1.22, Math.min(1.22, yaw));
        const p = Math.max(-0.8, Math.min(1.05, pitch));
        const expected = new Vector3(
          Math.sin(y) * Math.cos(p),
          -Math.sin(p),
          Math.cos(y) * Math.cos(p)
        );
        for (let i = 0; i < 20; i++) look();
        expect(Vector3.Distance(observed(), expected), clip.name + ' gaze').toBeLessThan(0.001);
      }
      clip.stop();
    }
  } finally {
    scene.dispose();
    engine.dispose();
  }
});
