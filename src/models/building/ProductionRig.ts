import {
  Matrix,
  Mesh,
  MeshBuilder,
  PBRMaterial,
  Quaternion,
  TransformNode,
  Vector3,
} from '@babylonjs/core';
import { MachineParts } from './MachineParts';

type Materials = {
  hull: PBRMaterial;
  darkMetal: PBRMaterial;
  accentMetal: PBRMaterial;
  cyanGlow: PBRMaterial;
  amberGlow: PBRMaterial;
};
export interface PrintArm {
  root: TransformNode;
  upper: TransformNode;
  fore: TransformNode;
  wrist: TransformNode;
  sparks: Mesh;
  matrices: Float32Array;
}
const arms = new WeakMap<TransformNode, PrintArm>();
export function printArmFor(root: TransformNode): PrintArm | undefined {
  const direct = arms.get(root);
  if (direct) return direct;
  const children = root.getChildTransformNodes(false);
  const drive = children.find((n) => n.name.endsWith('_print_drive'));
  if (!drive) return;
  if (arms.has(drive)) {
    const rig = arms.get(drive)!;
    arms.set(root, rig);
    return rig;
  }
  const upper = children.find((n) => n.name.endsWith('_print_upper'));
  const fore = children.find((n) => n.name.endsWith('_print_fore'));
  const wrist = children.find((n) => n.name.endsWith('_print_wrist'));
  if (!upper || !fore || !wrist) return;
  // glTF supplies quaternions; the live IK uses Euler axes for each rigid joint.
  for (const joint of [drive, upper, fore, wrist]) {
    joint.rotationQuaternion = null;
    joint.rotation.setAll(0);
  }
  const material = new PBRMaterial(drive.name + '_spark_material', root.getScene());
  material.albedoColor.set(1, 0.5, 0.05);
  material.emissiveColor.set(1, 0.5, 0.05);
  material.emissiveIntensity = 1.6;
  const { sparks, matrices } = createSparks(drive.parent as TransformNode, drive.name, material);
  const rig = { root: drive, upper, fore, wrist, sparks, matrices };
  arms.set(drive, rig);
  arms.set(root, rig);
  posePrintArm(rig, new Vector3(0.248, 1.17, 0), 0, false);
  return rig;
}
const L1 = 0.788,
  L2 = 0.573;

/** Small rigid batches preserve the Terr-B's ceramic links and opposed bearing covers. */
export function buildPrintArm(parent: TransformNode, prefix: string, m: Materials) {
  const scene = parent.getScene();
  const node = (name: string, owner: TransformNode, at: Vector3) => {
    const n = new TransformNode(prefix + '_' + name, scene);
    n.parent = owner;
    n.position.copyFrom(at);
    return n;
  };
  const root = node('print_drive', parent, new Vector3(-0.54, 1.042, 0));
  root.metadata = { machineMechanism: 'print-arm' };
  const upper = node('print_upper', root, Vector3.Zero());
  const fore = node('print_fore', upper, new Vector3(0, L1, 0));
  const wrist = node('print_wrist', fore, new Vector3(0, L2, 0));
  const base = new MachineParts(parent);
  base.drum(m.darkMetal, [-0.54, 0.865, 0], 0.475, 0.134, 0.425, 16);
  base.drum(m.accentMetal, [-0.54, 0.958, 0], 0.39, 0.072);
  base.finish('arm-base');
  for (const [part, length, finish] of [
    [upper, L1, m.accentMetal],
    [fore, L2, m.hull],
  ] as const) {
    const p = new MachineParts(part);
    p.casing(finish, [0, length / 2, 0], [0.19, length - 0.07, 0.19], 0.045);
    for (const sign of [-1, 1]) {
      p.box(m.darkMetal, [0, length / 2, sign * 0.1], [0.075, length * 0.57, 0.02]);
      p.box(m.accentMetal, [0, length / 2, sign * 0.114], [0.025, length * 0.47, 0.01]);
      p.drum(m.darkMetal, [0, 0, sign * 0.05], 0.3, 0.22, 0.3, 16, [Math.PI / 2, 0, 0]);
      p.drum(m.hull, [0, 0, sign * 0.173], 0.2, 0.035, 0.2, 12, [Math.PI / 2, 0, 0]);
    }
    // A protected feed line follows each rigid link rather than stretching across joints.
    p.link(m.darkMetal, [-0.12, 0.06, 0], [-0.12, length - 0.04, 0], 0.038);
    p.finish('arm-link');
  }
  const p = new MachineParts(wrist);
  p.drum(m.hull, [0, -0.12, 0], 0.202, 0.146, 0.209);
  p.drum(m.darkMetal, [0, -0.213, 0], 0.159, 0.058);
  p.drum(m.accentMetal, [0, -0.27, 0], 0.055, 0.091, 0.146);
  p.drum(m.cyanGlow, [0, -0.322, 0], 0.048, 0.016);
  p.finish('nozzle');
  const { sparks, matrices } = createSparks(parent, prefix, m.amberGlow);
  const rig = { root, upper, fore, wrist, sparks, matrices };
  arms.set(root, rig);
  posePrintArm(rig, new Vector3(0.248, 1.17, 0), 0, false);
  return rig;
}

/** Elbow-up two-link IK. Target is the nozzle tip in the chassis frame. */
export function posePrintArm(rig: PrintArm, target: Vector3, phase: number, working: boolean) {
  const dx = target.x - rig.root.position.x,
    dz = target.z - rig.root.position.z;
  const radial = Math.hypot(dx, dz),
    dy = target.y + 0.33 - rig.root.position.y;
  const d = Math.max(0.22, Math.min(L1 + L2 - 0.01, Math.hypot(radial, dy)));
  const a = (L1 * L1 - L2 * L2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(0, L1 * L1 - a * a));
  const ex = (a * radial - h * dy) / d,
    ey = (a * dy + h * radial) / d;
  rig.root.rotation.y = -Math.atan2(dz, dx);
  rig.upper.rotation.z = -Math.atan2(ex, ey);
  rig.fore.rotation.z = -Math.atan2(radial - ex, dy - ey) - rig.upper.rotation.z;
  rig.wrist.rotation.z = -rig.upper.rotation.z - rig.fore.rotation.z;
  rig.sparks.setEnabled(working);
  if (!working) return;
  for (let i = 0; i < 12; i++) {
    const age = (((phase * 3 + i / 12) % 1) + 1) % 1;
    const angle = i * 2.399;
    const position = new Vector3(
      target.x + Math.cos(angle) * age * 0.17,
      target.y + age * 0.12 - age * age * 0.19,
      target.z + Math.sin(angle) * age * 0.17
    );
    Matrix.ComposeToRef(
      new Vector3(1 - age, 1 - age, 1 - age),
      Quaternion.RotationYawPitchRoll(angle, 0, angle),
      position,
      sparkMatrix
    );
    sparkMatrix.copyToArray(rig.matrices, i * 16);
  }
  rig.sparks.thinInstanceBufferUpdated('matrix');
  rig.sparks.thinInstanceRefreshBoundingInfo();
}
const sparkMatrix = Matrix.Identity();

export function buildPumpDrive(root: TransformNode, prefix: string, m: Materials) {
  const drive = new TransformNode(prefix + '_pump_drive', root.getScene());
  drive.parent = root;
  drive.metadata = { machineMechanism: 'water-pump' };
  const p = new MachineParts(drive);
  p.drum(m.hull, [-0.378, 1.711, 0], 0.225, 2.738);
  p.casing(m.accentMetal, [-0.378, 2.76, 0], [0.56, 0.15, 0.33], 0.035);
  p.finish('pump');
}

function createSparks(parent: TransformNode, prefix: string, material: PBRMaterial) {
  const scene = parent.getScene();
  const sparks = MeshBuilder.CreateBox(
    prefix + '_print_sparks',
    { width: 0.008, height: 0.035, depth: 0.008 },
    scene
  );
  sparks.parent = parent;
  sparks.material = material;
  sparks.metadata = { decorative: true };
  sparks.isPickable = false;
  sparks.checkCollisions = false;
  const matrices = new Float32Array(12 * 16);
  sparks.thinInstanceSetBuffer('matrix', matrices, 16, false);
  sparks.setEnabled(false);
  return { sparks, matrices };
}
