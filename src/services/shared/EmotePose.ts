import { Quaternion, Vector3, type AbstractMesh, type Skeleton } from '@babylonjs/core';
import type { Emote } from './SocialTypes';
export function emoteAngles(id: Emote['id'], seconds: number): Record<string, [number, number]> {
  const wave = Math.sin(seconds * 9),
    step = Math.sin(seconds * 5);
  const arms: Record<string, [number, number]> = { LeftArm: [0, -78], RightArm: [0, 78] };
  if (id === 'wave') return { ...arms, RightArm: [-18, -28], RightForeArm: [-35 + wave * 18, -28] };
  if (id === 'nod') return { ...arms, Head: [Math.sin(seconds * 7) * 20, 0] };
  if (id === 'cheer')
    return {
      LeftArm: [-12, 50],
      RightArm: [-12, -50],
      LeftForeArm: [-25, 0],
      RightForeArm: [-25, 0],
    };
  if (id === 'sit')
    return {
      ...arms,
      LeftUpLeg: [-80, 0],
      RightUpLeg: [-80, 0],
      LeftLeg: [80, 0],
      RightLeg: [80, 0],
      Spine: [12, 0],
    };
  if (id === 'moonwalk')
    return {
      ...arms,
      LeftUpLeg: [step * 24, 0],
      RightUpLeg: [-step * 24, 0],
      LeftLeg: [Math.max(0, -step) * 28, 0],
      RightLeg: [Math.max(0, step) * 28, 0],
      LeftFoot: [Math.max(0, step) * 30, 0],
      RightFoot: [Math.max(0, -step) * 30, 0],
    };
  return {
    LeftArm: [step * 30, -55],
    RightArm: [-step * 30, 55],
    Spine: [0, step * 10],
    LeftUpLeg: [-8 + step * 16, 0],
    RightUpLeg: [-8 - step * 16, 0],
    LeftLeg: [12, 0],
    RightLeg: [12, 0],
  };
}
/** Cosmetic poses never move the collision body or award gameplay progress. */
export function mountEmotePose(
  root: AbstractMesh,
  skeleton: Skeleton,
  read: () => Emote | null | undefined
) {
  const bones = new Map(
    skeleton.bones.flatMap((bone) => {
      const node = bone.getTransformNode();
      if (!node?.rotationQuaternion) return [];
      const inverse = bone.getAbsoluteInverseBindMatrix();
      return [
        [
          bone.name.split(':').pop()!,
          {
            node,
            rest: Quaternion.FromRotationMatrix(bone.getBindMatrix().getRotationMatrix()),
            x: Vector3.TransformNormal(Vector3.Right(), inverse).normalize(),
            z: Vector3.TransformNormal(Vector3.Forward(), inverse).normalize(),
          },
        ] as const,
      ];
    })
  );
  let active = false;
  return () => {
    const emote = read(),
      t = emote ? (Date.now() - emote.at) / 1000 : Infinity;
    if (!emote || t < 0 || t > emote.duration / 1000) {
      active = false;
      return false;
    }
    const weight = Math.min(1, t * 6, (emote.duration / 1000 - t) * 6);
    for (const [name, [pitch, bank]] of Object.entries(emoteAngles(emote.id, t))) {
      const bone = bones.get(name);
      if (!bone?.node.rotationQuaternion) continue;
      const q = bone.rest
        .multiply(Quaternion.RotationAxis(bone.x, (pitch * Math.PI) / 180))
        .multiply(Quaternion.RotationAxis(bone.z, (bank * Math.PI) / 180));
      bone.node.rotationQuaternion = Quaternion.Slerp(bone.node.rotationQuaternion, q, weight);
    }
    if (emote.id === 'sit') root.position.y -= 0.47 * weight;
    if (emote.id === 'dance' || emote.id === 'cheer')
      root.position.y += Math.abs(Math.sin(t * 5)) * 0.065 * weight;
    active = true;
    return active;
  };
}
