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
  // A newly requested attachment starts from the hardware already visible at
  // the dock; its lazy links have not received a bore pose yet.
  const inverse = station.computeWorldMatrix(true).clone().invert();
  const head = Vector3.TransformCoordinates(
    chuck.computeWorldMatrix(true).getTranslation(),
    inverse
  );
  const center = Vector3.TransformCoordinates(
    drive.computeWorldMatrix(true).getTranslation(),
    inverse
  );
  cap.position.copyFrom(head);
  bearing.position.copyFrom(center);
  link(shaft, head, center.add(up.scale(bitLength / 2)));
  rod.setEnabled(false);
  boom.setEnabled(false);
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
    compact: false,
    redeploy: undefined as { from: OreRigPose; elapsed: number } | undefined,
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
      rig.compact = false;
      rig.redeploy = undefined;
      retracts.delete(drive);
    }
    return;
  }
  if (!rig) rigs.set(drive, (rig = assemble(drive)));
  const redeployRequested = drive.metadata?.oreRedeploy === true;
  if (rig.compact && !redeployRequested && seconds <= 0) return;
  if (redeployRequested) {
    delete drive.metadata.oreRedeploy;
    rig.redeploy = { from: capturePose(rig, drive), elapsed: 0 };
    rig.compact = false;
  } else if (rig.compact && seconds > 0) {
    rig.redeploy = { from: capturePose(rig, drive), elapsed: 0 };
    rig.compact = false;
  }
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
  if (rig.redeploy) {
    const target = capturePose(rig, drive);
    rig.redeploy.elapsed = Math.min(3, rig.redeploy.elapsed + Math.max(0, seconds));
    const t = smooth(rig.redeploy.elapsed / 3);
    applyPose(rig, drive, interpolatePose(rig.redeploy.from, target, t));
    if (t === 1) rig.redeploy = undefined;
  }
}

type Rig = ReturnType<typeof assemble>;
type OreRigPose = {
  crawler: Vector3;
  crawlerRotation: Quaternion;
  head: Vector3;
  joint: Vector3;
  center: Vector3;
  axis: Vector3;
};
const smooth = (n: number) => {
  const t = clamp(n);
  return t * t * (3 - 2 * t);
};
function capturePose(rig: Rig, drive: TransformNode): OreRigPose {
  const inverse = rig.station.computeWorldMatrix(true).clone().invert();
  const relative = drive.computeWorldMatrix(true).multiply(inverse);
  const head = rig.cap.position.clone();
  const shaft = rig.shaft.computeWorldMatrix(true).multiply(inverse);
  const a = Vector3.TransformCoordinates(new Vector3(0, 0.5, 0), shaft);
  const b = Vector3.TransformCoordinates(new Vector3(0, -0.5, 0), shaft);
  return {
    crawler: rig.crawler.position.clone(),
    crawlerRotation:
      rig.crawler.rotationQuaternion?.clone() ?? Quaternion.FromEulerVector(rig.crawler.rotation),
    head,
    joint: Vector3.Distance(a, head) > Vector3.Distance(b, head) ? a : b,
    center: Vector3.TransformCoordinates(Vector3.Zero(), relative),
    axis: Vector3.TransformNormal(up, relative).normalize(),
  };
}
function interpolatePose(from: OreRigPose, to: OreRigPose, t: number): OreRigPose {
  return {
    crawler: Vector3.Lerp(from.crawler, to.crawler, t),
    crawlerRotation: Quaternion.Slerp(from.crawlerRotation, to.crawlerRotation, t),
    head: Vector3.Lerp(from.head, to.head, t),
    joint: Vector3.Lerp(from.joint, to.joint, t),
    center: Vector3.Lerp(from.center, to.center, t),
    axis: Vector3.Lerp(from.axis, to.axis, t).normalize(),
  };
}
function applyPose(rig: Rig, drive: TransformNode, pose: OreRigPose) {
  rig.crawler.position.copyFrom(pose.crawler);
  rig.crawler.rotationQuaternion = null;
  rig.crawler.rotation.copyFrom(pose.crawlerRotation.toEulerAngles());
  const relative = rig.crawler
    .computeWorldMatrix(true)
    .multiply(rig.station.computeWorldMatrix(true).clone().invert());
  rig.chuck.position.copyFrom(Vector3.TransformCoordinates(pose.head, relative.clone().invert()));
  rig.chuck.rotationQuaternion = Quaternion.RotationYawPitchRoll(
    0,
    rig.crawler.rotation.x,
    rig.crawler.rotation.z
  ).invert();
  rig.cap.position.copyFrom(pose.head);
  rig.cap.rotation.y = rig.crawler.rotation.y;
  rig.bearing.position.copyFrom(pose.center);
  rig.bearing.rotationQuaternion = Quaternion.FromUnitVectorsToRef(
    up,
    pose.axis,
    Quaternion.Identity()
  );
  drive.parent = rig.bearing;
  drive.position.setAll(0);
  drive.rotationQuaternion = null;
  drive.rotation.x = drive.rotation.z = 0;
  const top = pose.center.add(pose.axis.scale(bitLength / 2));
  link(rig.boom, Vector3.TransformCoordinates(chuckHome, relative), pose.head);
  link(rig.shaft, pose.head, pose.joint, drive.rotation.y);
  link(rig.rod, pose.joint, top);
}
const retracts = new WeakMap<TransformNode, OreRigPose>();
/** Withdraw the actual cutter, telescope its links, then return the head and crawler.
 * The caller supplies a held fraction; no wall-clock or resource writes occur here. */
export function retractOreRig(drive: TransformNode, fraction: number): boolean {
  const rig = rigs.get(drive);
  if (!rig) return false;
  if (rig.compact) return true;
  if (!rig.mount.isEnabled() || !rig.cap.isEnabled()) return false;
  let from = retracts.get(drive);
  if (!from || fraction <= 0) {
    from = capturePose(rig, drive);
    retracts.set(drive, from);
    rig.redeploy = undefined;
  }
  const t = clamp(fraction),
    withdraw = smooth(t / 0.45),
    fold = smooth((t - 0.45) / 0.55),
    returning = smooth((t - 0.7) / 0.3);
  const withdrawal = Math.max(0, Vector3.Dot(from.head.subtract(from.center), from.axis) - 0.88);
  const withdrawn = from.center.add(from.axis.scale(withdrawal));
  const compact = rig.rest.add(new Vector3(0, 0.9, 0));
  const center =
    t <= 0.45
      ? Vector3.Lerp(from.center, withdrawn, withdraw)
      : Vector3.Lerp(withdrawn, compact, fold);
  const axis = Vector3.Lerp(from.axis, up, fold).normalize();
  const head = Vector3.Lerp(from.head, rig.home.add(chuckHome), fold);
  const top = center.add(axis.scale(bitLength / 2));
  const joint = t <= 0.45 ? Vector3.Lerp(from.joint, top, withdraw) : top;
  applyPose(rig, drive, {
    crawler: Vector3.Lerp(from.crawler, rig.home, returning),
    crawlerRotation: Quaternion.Slerp(from.crawlerRotation, Quaternion.Identity(), returning),
    head,
    joint,
    center,
    axis,
  });
  if (t === 1) {
    // The bit already has this exact transform before reparenting.
    drive.parent = rig.station;
    drive.position.copyFrom(compact);
    drive.rotationQuaternion = null;
    drive.rotation.x = drive.rotation.z = 0;
    rig.crawler.position.copyFrom(rig.home);
    rig.crawler.rotation.setAll(0);
    rig.chuck.position.copyFrom(chuckHome);
    rig.chuck.rotationQuaternion = null;
    rig.chuck.rotation.setAll(0);
    rig.mount.setEnabled(false);
    rig.cargo.setEnabled(false);
    rig.key = '';
    rig.compact = true;
    retracts.delete(drive);
  }
  return true;
}
