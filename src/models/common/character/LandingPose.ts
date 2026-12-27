import WorldManager from '@/models/terrain/WorldManager';
import { Matrix, Quaternion, Vector3, type AbstractMesh, type Skeleton } from '@babylonjs/core';
import type { Surface } from './TerrAShell';
type ContactLayer = Pick<Surface, 'positions' | 'joints'>;

const rad = Math.PI / 180;
function smooth(t: number) {
  const u = Math.max(0, Math.min(1, t));
  return u * u * (3 - 2 * u);
}

/** Align contact interpolation to the actual collision grid, including projected caps. */
export function terrainContactOrigin(position: Vector3, pitch = WorldManager.chunkSize / 127) {
  const chart = WorldManager as typeof WorldManager & { toTerrain?: (v: Vector3) => Vector3 };
  const world = chart.toTerrain?.(position) ?? chart.toGlobal(position);
  return {
    x: position.x + (Math.floor(world.x / pitch) - 2) * pitch - world.x,
    z: position.z + (Math.floor(world.z / pitch) - 2) * pitch - world.z,
  };
}

// Angles are relative to the original T-pose in chassis coordinates. Convert
// each axis to the local bind frame once. Keep the fitted socket translations.
export function landingPose(root: AbstractMesh, skeleton: Skeleton) {
  const bones = skeleton.bones.flatMap((bone) => {
    const node = bone.getTransformNode();
    if (!node?.rotationQuaternion || bone.getIndex() < 0) return [];
    const bind = bone.getBindMatrix().getRotationMatrix();
    const inverse = bone.getAbsoluteInverseBindMatrix();
    const axis = (v: Vector3) => Vector3.TransformNormal(v, inverse).normalize();
    return [
      {
        name: bone.name.slice(bone.name.lastIndexOf(':') + 1),
        node,
        index: bone.getIndex(),
        rest: Quaternion.FromRotationMatrix(bind),
        x: axis(Vector3.Right()),
        z: axis(new Vector3(0, 0, 1)),
        inverse,
        skin: Matrix.Identity(),
      },
    ];
  });
  const joints = new Map(bones.map((b) => [b.name, b]));
  const matrices: Matrix[] = [];
  const pelvis = joints.get('Hips');
  const rollAxis =
    pelvis && Vector3.TransformNormal(new Vector3(1, 0, 0.12), pelvis.inverse).normalize();
  for (const b of bones) matrices[b.index] = b.skin;
  function pose(name: string, weight: number, pitch: number, bank = 0) {
    const joint = joints.get(name);
    if (!joint?.node.rotationQuaternion) return;
    const q = joint.rest.multiply(Quaternion.RotationAxis(joint.x, pitch * rad));
    if (bank) q.multiplyInPlace(Quaternion.RotationAxis(joint.z, bank * rad));
    joint.node.rotationQuaternion = Quaternion.Slerp(joint.node.rotationQuaternion, q, weight);
  }
  // Reconstruct the same bilinear height field as TerrainManager, aligned
  // to the world grid even after an origin shift. A small patch covers the
  // whole tuck with 25 terrain lookups instead of one per skinned vertex.
  const patch = new Float64Array(25);
  const pitch = WorldManager.chunkSize / 127;
  function support(layers: Iterable<ContactLayer>, weight: number) {
    const { x, y, z } = root.position;
    const floor = y + 0.06;
    const terrain = window.terrainManager;
    const central = terrain?.sampleHeightAtEngine(x, z)?.y;
    const onTerrain = central !== undefined && Math.abs(central - floor) < 0.45;
    const { x: x0, z: z0 } = terrainContactOrigin(root.position, pitch);
    if (onTerrain)
      for (let j = 0; j < 5; j++)
        for (let i = 0; i < 5; i++)
          patch[j * 5 + i] =
            terrain?.sampleHeightAtEngine(x0 + i * pitch, z0 + j * pitch)?.y ?? central;
    for (const b of bones) b.inverse.multiplyToRef(b.node.computeWorldMatrix(true), b.skin);
    let correction = -Infinity;
    for (const { positions, joints } of layers) {
      for (let i = 0, j = 0; i < positions.length; i += 3, j += 4) {
        const m = matrices[joints[j]].m;
        const a = positions[i],
          b = positions[i + 1],
          c = positions[i + 2];
        const py = a * m[1] + b * m[5] + c * m[9] + m[13];
        let contact = floor;
        if (onTerrain) {
          const u = (a * m[0] + b * m[4] + c * m[8] + m[12] - x0) / pitch;
          const v = (a * m[2] + b * m[6] + c * m[10] + m[14] - z0) / pitch;
          const col = Math.floor(u),
            row = Math.floor(v);
          if (col >= 0 && col < 4 && row >= 0 && row < 4) {
            const k = row * 5 + col,
              tx = u - col,
              tz = v - row;
            const height =
              (patch[k] * (1 - tx) + patch[k + 1] * tx) * (1 - tz) +
              (patch[k + 5] * (1 - tx) + patch[k + 6] * tx) * tz;
            // The rendered cell is two planar triangles sharing the 00–11
            // diagonal (HeightmapParser). Clear both it and the physics sample.
            const triangle =
              tx > tz
                ? (1 - tx) * patch[k] + (tx - tz) * patch[k + 1] + tz * patch[k + 6]
                : (1 - tz) * patch[k] + (tz - tx) * patch[k + 5] + tx * patch[k + 6];
            contact = Math.max(height, triangle);
          } else
            contact = terrain?.sampleHeightAtEngine(x0 + u * pitch, z0 + v * pitch)?.y ?? floor;
        }
        correction = Math.max(correction, contact + 0.012 - py);
      }
    }
    // Blend lowering only. A penetrating hand must clear the ground immediately.
    if (Number.isFinite(correction))
      root.position.y += correction > 0 ? correction : correction * weight;
  }
  return (
    phase: number,
    fall: number,
    layers: Iterable<ContactLayer>,
    held = false,
    stroke = 0,
    landing = 0,
    carry?: () => void
  ) => {
    if (held) {
      const t = stroke ? (performance.now() - stroke) / 440 : 1;
      const swing = t > 0 && t < 1 ? Math.sin(t * Math.PI * 2) * Math.sin(t * Math.PI) : 0;
      pose('RightArm', 1, -18 - 38 * swing, phase ? 50 : 68);
      pose('RightForeArm', 1, -27 - 18 * swing);
      pose('RightHand', 1, 21 + 15 * swing);
    }
    if (!phase) {
      if (!fall) {
        if (landing) {
          // The imported human landing plants an open palm far ahead of
          // the toes. Bring the elbows back so longer robot attachments
          // stay beside the knees when bracing in front of a wall.
          for (const side of ['Left', 'Right']) {
            const sign = side === 'Left' ? 1 : -1;
            pose(side + 'Arm', landing, 26, -sign * 65);
            pose(side + 'ForeArm', landing, -52);
            pose(side + 'Hand', landing, held && sign < 0 ? -21 : -8);
          }
          carry?.();
          support(layers, 0);
        }
        return;
      }
      const w = smooth(fall) * 0.83;
      for (const side of ['Left', 'Right']) {
        const sign = side === 'Left' ? 1 : -1;
        pose(side + 'Arm', w, -20, -sign * 51);
        pose(side + 'ForeArm', w, -26);
        pose(side + 'UpLeg', w, -24 - sign * 9);
        pose(side + 'Leg', w, 36 + sign * 5);
        pose(side + 'Foot', w, -10);
      }
      pose('Spine', w, 6);
      pose('Head', w, 12);
      carry?.();
      // The collider can reach the floor one frame before the grounded
      // ray changes state. Keep the braced feet above the local surface.
      const floor = window.terrainManager?.sampleHeightAtEngine(root.position.x, root.position.z);
      if (floor && Math.abs(floor.y - root.position.y) < 0.38) support(layers, 0);
      return;
    }
    const tuck = smooth(phase / 0.19) * smooth((1 - phase) / 0.32);
    const brace = smooth(phase / 0.16) * smooth((0.53 - phase) / 0.2);
    const plant = smooth((phase - 0.49) / 0.24);
    const turn = 360 * smooth((phase - 0.125) / 0.765);
    if (!pelvis?.node.rotationQuaternion || !rollAxis) return;
    // Interpolate the crouch separately from the turn to retain a full revolution.
    pose('Hips', tuck, -14 - 23 * plant, -29 * brace);
    pelvis.node.rotationQuaternion = pelvis.node.rotationQuaternion.multiply(
      Quaternion.RotationAxis(rollAxis, rad * turn)
    );
    pose('Spine', tuck, 17);
    pose('Spine1', tuck, 22);
    pose('Spine2', tuck, 10);
    pose('Neck', tuck, 24, 4 * brace);
    pose('Head', tuck, 22, 3 * brace);
    // Spread the elbows before the knees fold, then draw the hands back
    // only after the protected head and shin guards have passed each other.
    const guard = smooth(phase / 0.093) * smooth((1 - phase) / 0.2);
    for (const side of ['Left', 'Right']) {
      const sign = side === 'Left' ? 1 : -1;
      pose(side + 'Shoulder', tuck, 0);
      pose(side + 'Arm', guard, -69 - 58 * brace - sign * 9, -sign * 58);
      pose(side + 'ForeArm', guard, -92 + 35 * brace, sign * 10);
      pose(side + 'Hand', guard, held && sign < 0 ? -42 : -12);
      pose(side + 'UpLeg', tuck, -87 + sign * 3 + 18 * plant, sign * 12);
      pose(side + 'Leg', tuck, 114 - 9 * plant);
      pose(side + 'Foot', tuck, -28);
    }
    support(layers, smooth(phase / 0.1) * smooth((1 - phase) / 0.14));
  };
}
