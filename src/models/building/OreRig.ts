import { Mesh, Quaternion, TransformNode, Vector3 } from '@babylonjs/core';
import { drillPose, DRILL_TRAVEL_SECONDS } from '@/models/machines/OreDrill';
import { ORE_CYCLE_SECONDS } from '@/models/machines/OreTargets';
import type { ProductionSite, ProductionUnit } from '@/models/machines/Production';
import { registerObjectShadow } from '@/models/scene/ObjectShadows';
import type { OreDeposit } from '@/models/terrain/UndergroundOre';
import type { VolumePoint } from '@/models/terrain/VolumeTypes';
import { Parts } from './IndustrialModels';

const ink = '#242e39',
  steel = '#566471',
  alloy = '#becdd4',
  orange = '#ed702b',
  yellow = '#ffb63d';
const clamp = (n: number) => Math.max(0, Math.min(1, n));
const up = Vector3.Up();
const chuckHome = new Vector3(0, 2.48, 1.45);
const bitLength = 1.3;

// Only purchased machines working ore need this hardware. Reuse the crawler's
// materials and batch each articulated part into a single draw.
function assemble(drive: TransformNode) {
  const station = drive.parent as TransformNode;
  const scene = station.getScene();
  const prefix = drive.name.slice(0, -'_auger_drive'.length);
  const crawler = scene.getTransformNodeByName(prefix + '_crawler')!;
  const chuck = scene.getTransformNodeByName(prefix + '_chuck')!;
  const home = crawler.position.clone(),
    rest = drive.position.clone();
  const mount = new TransformNode(prefix + '_ore_mount', scene);
  mount.parent = station;
  function part(name: string, parent: TransformNode, describe: (p: Parts) => void) {
    const p = new Parts(true);
    describe(p);
    const [base, ...others] = [...p.batches.values()].flat();
    const mesh = new Mesh(prefix + '_' + name, scene);
    (others.length ? base.merge(others) : base).applyToMesh(mesh);
    mesh.parent = parent;
    mesh.material = scene.getMeshByName(prefix + '_enamel')!.material;
    mesh.isPickable = mesh.checkCollisions = false;
    mesh.metadata = { decorative: true, machineMovingPart: true };
    mesh.receiveShadows = true;
    registerObjectShadow(mesh);
    return mesh;
  }
  // Dock stays in the original building footprint as the crawler travels.
  const dock = part('ore_dock', mount, (p) => {
    p.profile(
      [
        [-0.2, 1.85, ink],
        [0.015, 1.85, steel],
        [0.07, 1.77, orange],
        [0.073, 1.64, alloy],
        [0.075, 1.56, ink],
      ],
      32
    );
    for (let i = 0; i < 16; i++) {
      const a = (i * Math.PI) / 8;
      p.box(
        [1.44 * Math.sin(a), 0.08, 1.44 * Math.cos(a)],
        [0.28, 0.012, 0.064],
        i % 4 ? steel : yellow,
        a
      );
    }
    for (const s of [-1, 1]) {
      p.casing([s * 0.7, 0.13, -1.12], [0.68, 0.1, 0.43], 0.06, steel);
      p.box([s * 0.7, 0.19, -1.12], [0.48, 0.023, 0.06], '#55e5f7');
    }
  });
  const boom = part('ore_boom', mount, (p) => {
    p.box([0, 0, 0], [0.34, 1, 0.21], steel);
    for (const s of [-1, 1]) p.box([s * 0.17, 0, 0], [0.04, 0.98, 0.1], alloy);
  });
  const cap = part('ore_head', mount, (p) => {
    p.casing([0, 0, 0], [0.53, 0.39, 0.55], 0.09, orange);
    p.drum([0, 0.21, 0], 0.2, 0.065, ink);
    p.drum([0, 0.26, 0], 0.13, 0.04, yellow);
  });
  const shaft = part('ore_shaft', mount, (p) => {
    p.drum([0, 0, 0], 0.127, 1, alloy);
    for (const y of [-0.4, -0.25, -0.1, 0.05, 0.2, 0.35]) {
      p.drum([0, y, 0], 0.158, 0.06, ink);
      p.box([0, y, 0.149], [0.108, 0.054, 0.028], yellow);
    }
  });
  const rod = part('ore_rod', mount, (p) => p.drum([0, 0, 0], 0.14, 1, steel));
  const cargo = part('ore_cargo', crawler, (p) => {
    p.casing([0, 1.37, -0.83], [1.16, 0.52, 0.52], 0.075, orange);
    p.box([0, 1.64, -0.83], [1.06, 0.02, 0.46], ink);
    for (const [i, x] of [-0.3, 0, 0.3].entries()) {
      p.box(
        [x, 1.66 + (i % 2) * 0.055, -0.83],
        [0.21, 0.235, 0.24],
        i % 2 ? '#c5dfea' : '#809198',
        0.38 * i,
        'enamel',
        i % 2 ? 0.4 : -0.25
      );
    }
    for (const x of [-0.42, 0.42]) p.box([x, 1.37, -0.83], [0.075, 0.56, 0.56], alloy);
    for (const x of [-0.22, 0, 0.22])
      p.box([x, 1.37, -1.1], [0.105, 0.15, 0.023], yellow, 0, 'enamel', 0.4);
  });
  const bearing = new TransformNode(prefix + '_ore_bearing', scene);
  bearing.parent = mount;
  return {
    station,
    crawler,
    chuck,
    home,
    rest,
    mount,
    dock,
    boom,
    cap,
    shaft,
    rod,
    cargo,
    bearing,
    key: '',
    progress: -1,
    elapsed: 0,
    travel: 0,
  };
}
const rigs = new WeakMap<TransformNode, ReturnType<typeof assemble>>();

function link(mesh: Mesh, a: Vector3, b: Vector3, spin = 0) {
  const axis = a.subtract(b);
  const length = axis.length();
  mesh.setEnabled(length > 0.01);
  if (length <= 0.01) return;
  mesh.position.copyFrom(Vector3.Center(a, b));
  mesh.scaling.y = length;
  mesh.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
    up,
    axis.scale(1 / length),
    Quaternion.Identity()
  );
  if (spin) mesh.rotationQuaternion.multiplyInPlace(Quaternion.RotationAxis(up, spin));
}

/** All positions come from the same world-space bore plan as the terrain cuts.
 * The station, wire terminals and freight pickup never follow the tracks. */
export function updateOreRig(
  drive: TransformNode,
  site: ProductionSite,
  unit: ProductionUnit | undefined,
  deposit: OreDeposit | undefined,
  seconds: number
) {
  let rig = rigs.get(drive);
  const trip = unit?.drill;
  const pose = unit && trip && deposit && !unit.borer ? drillPose(site, deposit, unit) : undefined;
  if (!trip || !unit || !pose) {
    if (rig) {
      const home = !!deposit && !unit?.borer;
      rig.mount.setEnabled(home);
      rig.dock.setEnabled(home);
      for (const part of [rig.cap, rig.shaft, rig.boom, rig.rod]) part.setEnabled(false);
      rig.cargo.setEnabled(false);
      rig.crawler.position.copyFrom(rig.home);
      if (!home) rig.crawler.rotation.setAll(0);
      else {
        rig.crawler.rotation.x = rig.crawler.rotation.z = 0;
        rig.crawler.position.y = 0.085;
      }
      rig.chuck.position.copyFrom(chuckHome);
      rig.chuck.rotationQuaternion = null;
      rig.chuck.rotation.setAll(0);
      drive.parent = home ? rig.crawler : rig.station;
      drive.position.copyFrom(rig.rest);
      rig.key = '';
    }
    return;
  }
  if (!rig) rigs.set(drive, (rig = assemble(drive)));
  const { station, crawler, chuck, mount, bearing } = rig;
  const world = station.computeWorldMatrix(true);
  const origin = station.getAbsolutePosition();
  const key = [trip.stroke, trip.phase, trip.travel].join('/');
  if (rig.key !== key) {
    if (!rig.key) rig.travel = trip.phase === 'outbound' && seconds > 0 ? 0 : trip.travel;
    rig.key = key;
    rig.elapsed = 0;
  }
  rig.dock.setEnabled(true);
  rig.cap.setEnabled(true);
  mount.setEnabled(true);
  drive.parent = bearing;
  drive.position.setAll(0);
  rig.cargo.setEnabled(!!trip.item);
  if (rig.progress !== unit.progress) {
    rig.progress = unit.progress;
    rig.elapsed = 0;
  }
  // Smooth the interval between authoritative ticks without advancing past a
  // stopped machine, including a return carrying the very last unit of ore.
  rig.elapsed = Math.min(1, rig.elapsed + seconds);
  const inverse = world.clone().invert();
  const local = (p: VolumePoint) =>
    Vector3.TransformCoordinates(new Vector3(p.x, p.y, p.z), inverse);
  const mouth = local(pose.mouth),
    tip = local(pose.tip);
  const yaw = Math.atan2(mouth.x, mouth.z);

  const dir = new Vector3(Math.sin(yaw), 0, Math.cos(yaw));
  const change =
    (trip.phase === 'return'
      ? clamp(trip.travel - rig.elapsed / DRILL_TRAVEL_SECONDS)
      : trip.travel) - rig.travel;
  rig.travel += Math.sign(change) * Math.min(Math.abs(change), seconds);

  const right = new Vector3(dir.z, 0, -dir.x);
  const at = local(pose.at(rig.travel));
  const height = (v: Vector3, scale: number) => {
    const point = Vector3.TransformCoordinates(at.add(v.scale(scale)), world);
    return (
      (window.terrainManager?.sampleHeightAtEngine(point.x, point.z)?.y ?? origin.y) - origin.y
    );
  };
  const front = height(dir, 1),
    rear = height(dir, -1),
    left = height(right, -0.9),
    rhs = height(right, 0.9);
  at.y = Math.max(0.085, (front + rear + left + rhs) / 4);
  crawler.rotation.set(-Math.atan2(front - rear, 2), yaw, Math.atan2(rhs - left, 1.8));
  crawler.position.copyFrom(at);
  const relative = crawler.computeWorldMatrix(true).multiply(inverse);
  const start = Vector3.TransformCoordinates(chuckHome, relative);
  const extend = clamp((rig.travel - 0.5) * 2);
  const head = Vector3.Lerp(start, new Vector3(mouth.x, start.y, mouth.z), extend);
  chuck.position.copyFrom(Vector3.TransformCoordinates(head, relative.clone().invert()));
  chuck.rotationQuaternion = Quaternion.RotationYawPitchRoll(
    0,
    crawler.rotation.x,
    crawler.rotation.z
  ).invert();
  rig.cap.position.copyFrom(head);
  rig.cap.rotation.y = yaw;
  link(rig.boom, start, head);
  const lower =
    trip.phase === 'boring'
      ? clamp((unit.progress + rig.elapsed) / ORE_CYCLE_SECONDS)
      : trip.phase === 'return'
        ? clamp((rig.travel - 0.5) * 2)
        : 0;
  const first = !(trip.stroke ?? unit.oreCursor);
  const reach = trip.phase === 'boring' && !first ? extend : lower;
  const joint = Vector3.Lerp(head.subtract(up.scale(1.13 + bitLength)), mouth, reach);
  const cut = trip.phase === 'boring' ? Vector3.Lerp(local(pose.from), tip, lower) : tip;
  const target = Vector3.Lerp(joint, cut, reach);
  const axis = joint.subtract(target);
  const distance = axis.length();
  const direction = distance > bitLength ? axis.normalize() : up;
  bearing.position.copyFrom(target.add(direction.scale(bitLength / 2)));
  bearing.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
    up,
    direction,
    Quaternion.Identity()
  );
  const top = target.add(direction.scale(bitLength));
  link(rig.shaft, head, distance > bitLength ? joint : top, drive.rotation.y);
  if (distance > bitLength) link(rig.rod, joint, top);
  else rig.rod.setEnabled(false);
}

const retracts = new WeakMap<
  TransformNode,
  { crawler: Vector3; parts: { mesh: Mesh; at: Vector3; length: number }[] }
>();
/** Withdraw actual shaft/carriage before changing attachments. No work/custody writes. */
export function retractOreRig(drive: TransformNode, fraction: number) {
  const rig = rigs.get(drive);
  if (!rig) return;
  let snapshot = retracts.get(drive);
  if (!snapshot || fraction <= 0) {
    snapshot = {
      crawler: rig.crawler.position.clone(),
      parts: [rig.shaft, rig.rod, rig.boom].map((mesh) => ({
        mesh,
        at: mesh.position.clone(),
        length: mesh.scaling.y,
      })),
    };
    retracts.set(drive, snapshot);
  }
  const t = Math.max(0, Math.min(1, fraction));
  for (const { mesh, at, length } of snapshot.parts) {
    mesh.scaling.y = Math.max(0.001, length * (1 - t));
    mesh.position.copyFrom(Vector3.Lerp(at, rig.cap.position, t));
  }
  rig.crawler.position.copyFrom(
    Vector3.Lerp(snapshot.crawler, rig.home, Math.max(0, (t - 0.5) * 2))
  );
  if (t === 1) {
    rig.mount.setEnabled(false);
    rig.cargo.setEnabled(false);
    drive.parent = rig.station;
    drive.position.copyFrom(rig.rest);
    rig.crawler.rotation.setAll(0);
    rig.chuck.position.copyFrom(chuckHome);
    rig.chuck.rotationQuaternion = null;
    rig.chuck.rotation.setAll(0);
    drive.rotationQuaternion = null;
    drive.rotation.x = drive.rotation.z = 0;
    rig.key = '';
    retracts.delete(drive);
  }
}
