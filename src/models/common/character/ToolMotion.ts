import {
  Matrix,
  Quaternion,
  Vector3,
  type AbstractMesh,
  type Skeleton,
  type TransformNode,
  type Scene,
  type PickingInfo,
} from '@babylonjs/core';
import WorldManager from '@/models/terrain/WorldManager';
import {
  actionMotions,
  collectionMotion,
  easeMotion,
  sampleActionMotion,
  type ActionMotion,
} from './ActionMotion';
import { pickWorldRay } from '@/models/terrain/TerrainRayPicker';
import { Ray } from '@babylonjs/core';
import {
  animationCameraDirector,
  type AnimationCameraLease,
} from '@/models/playerSelf/AnimationCamera';
import { handWorkCamera } from '@/models/playerSelf/WorkCamera';
import { usePlayerCameraStore } from '@/stores/playerCameraStore';
import { usePlayerStore } from '@/stores/playerStore';
import { getActivePinia } from 'pinia';

type Action = ActionMotion;
type Stroke = {
  action: Action;
  target: Vector3;
  mesh: AbstractMesh;
  start: number;
  origin: Vector3;
  chart: typeof WorldManager.terrainChart;
  terrainOrigin: { x: number; z: number };
  impact?: number;
  recoveryOrigin?: Vector3;
  appliedSample?: ReturnType<typeof sampleActionMotion>;
  camera?: AnimationCameraLease;
  appliedContact?: {
    baseRoot: number[];
    shoulder: number[];
    armMaxM: number;
    wristDistanceM: number;
    root: number[];
    palm: number[];
    target: number[];
    normal: number[];
    errorM: number;
  };
  resolve: (ok: boolean) => void;
};
const rigs = new WeakMap<Scene, { root: AbstractMesh; stroke?: Stroke }>();
const up = Vector3.Up();
const groundPalmHeight = 0.09;
// Collider clearance and a small downhill grade can put the surface below
// the boot anchor. This remains inside the rig's tested crouch/contact range.
const groundScoopDrop = 0.2;

export function actionMotionPending(scene: Scene): boolean {
  return !!rigs.get(scene)?.stroke;
}

function contactAnchor(scene: Scene, root: AbstractMesh): Vector3 {
  const foot = root.name.startsWith('characterRoot_')
    ? scene.getMeshByName(root.name.replace('characterRoot_', 'playerFoot_'))
    : null;
  return foot
    ? new Vector3(
        foot.position.x,
        foot.position.y - foot.getBoundingInfo().boundingBox.extendSizeWorld.y - 0.06,
        foot.position.z
      )
    : root.position;
}

/** Physical pickup range is independent of camera zoom; render-free simulations retain their adapter. */
export function collectionReach(hit: PickingInfo, scoop = false): string {
  if (!hit.pickedPoint || !hit.pickedMesh || hit.pickedMesh.isDisposed())
    return 'Resource unavailable';
  const rig = rigs.get(hit.pickedMesh.getScene());
  if (!rig) return hit.pickedMesh.getScene().activeCamera ? 'Character loading' : '';
  const anchor = contactAnchor(hit.pickedMesh.getScene(), rig.root);
  const offset = hit.pickedPoint.subtract(anchor);
  // Native scoop aim is the ground, while the existing gather solver seats
  // the cupped palm above that surface. Check the same supported contact pose.
  const nativeScoop = scoop && hit.pickedMesh.metadata?.isTerrainChunk;
  if (nativeScoop) offset.y += groundPalmHeight;
  const distance = Math.hypot(offset.x, offset.z);
  if (distance < collectionMotion.minReachM) return 'Step back';
  if (offset.y > collectionMotion.maxHeightM) return 'Aim lower';
  return distance > collectionMotion.reachM ||
    offset.y < (nativeScoop ? groundPalmHeight - groundScoopDrop : collectionMotion.minHeightM)
    ? 'Move closer'
    : '';
}

export const isCollectionMotion = (action: Action) => action === 'Collect' || action === 'Scoop';

/** A shallow support gap is not a fall: keep the physical reach/release on nearby ground. */
export function settlingCollection(scene: Scene) {
  const rig = rigs.get(scene);
  if (!rig?.stroke || !isCollectionMotion(rig.stroke.action)) return false;
  const anchor = contactAnchor(scene, rig.root);
  const floor = pickWorldRay(
    scene,
    new Ray(anchor.add(up.scale(0.4)), Vector3.Down(), 0.8),
    (mesh) =>
      !!(mesh.metadata?.isTerrainChunk || mesh.metadata?.volumetricTerrain) &&
      mesh.isEnabled() &&
      mesh.isVisible
  );
  return !!floor?.pickedPoint && Math.abs(anchor.y + 0.06 - floor.pickedPoint.y) < 0.25;
}

export function collectResource(hit: PickingInfo, scoop = false): Promise<boolean> {
  if (collectionReach(hit, scoop)) return Promise.resolve(false);
  return strike(hit, scoop ? 'Scoop' : 'Collect');
}

/** Read-only telemetry for deterministic offline audits and browser capture scripts. */
export function actionMotionSnapshot(scene: Scene) {
  const stroke = rigs.get(scene)?.stroke;
  if (!stroke) return null;
  // Contact is accepted before onAfterRender. Re-sampling with that new impact
  // time would label the just-rendered reach pose as recovery. Diagnostics must
  // describe the pose actually applied, even when a frame was delayed.
  const sample = isCollectionMotion(stroke.action)
    ? stroke.appliedSample
    : sampleActionMotion(
        stroke.action,
        performance.now() - stroke.start,
        stroke.impact === undefined ? undefined : performance.now() - stroke.impact
      );
  if (!sample) return null;
  return {
    action: stroke.action,
    ...sample,
    target: { x: stroke.target.x, y: stroke.target.y, z: stroke.target.z },
    contactPose: stroke.appliedContact,
  };
}

// Measure reach from the character, independent of camera zoom.
export function toolReach(hit: PickingInfo, pick = false) {
  const root = hit.pickedMesh && rigs.get(hit.pickedMesh.getScene())?.root;
  if (!root || !hit.pickedPoint) return '';
  const v = hit.pickedPoint.subtract(root.position);
  const distance = Math.hypot(v.x, v.z);
  if (distance < (pick ? 0.42 : 0.28)) return 'Aim farther ahead';
  // The wider shovel envelope still uses the same arm/shaft reach volume
  // and measured 25 mm contact gate, including the downhill crouch.
  const reach = !pick && v.y < 0 ? 1.61 + Math.min(0.04, -v.y * 0.1) : 1.61;
  if (distance > 1.55 || Math.hypot(distance - 0.36, v.y - 1.06) > reach) return 'Move closer';
  return '';
}

// The rendered contact frame gates the transaction. A missed frame, tool
// change, jump or destroyed target must never award material at a distance.
export function strike(hit: PickingInfo, action: Action): Promise<boolean> {
  const mesh = hit.pickedMesh;
  if (!mesh || !hit.pickedPoint) return Promise.resolve(false);
  const rig = rigs.get(mesh.getScene());
  if (!rig) return Promise.resolve(!mesh.getScene().activeCamera); // Non-rendering simulations.
  if (
    rig.stroke ||
    (isCollectionMotion(action)
      ? collectionReach(hit, action === 'Scoop')
      : toolReach(hit, action === 'Pick'))
  )
    return Promise.resolve(false);
  const target = WorldManager.toGlobal(hit.pickedPoint);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (rig.stroke === stroke) rig.stroke = undefined;
      stroke.camera?.release();
      resolve(false);
    }, 1500);
    const stroke: Stroke = {
      mesh,
      action,
      target,
      start: performance.now(),
      origin: WorldManager.toGlobal(rig.root.position),
      chart: WorldManager.terrainChart,
      terrainOrigin: WorldManager.getTerrainOrigin(),
      resolve(ok) {
        clearTimeout(timer);
        if (!ok) stroke.camera?.release();
        resolve(ok);
      },
    };
    rig.stroke = stroke;
    const playerId = rig.root.name.startsWith('characterRoot_')
      ? rig.root.name.slice('characterRoot_'.length)
      : undefined;
    const pinia = getActivePinia();
    if (
      isCollectionMotion(action) &&
      playerId &&
      pinia &&
      usePlayerStore(pinia).selfPlayerId === playerId &&
      usePlayerCameraStore(pinia).mode === 'first-person'
    ) {
      const anchor = contactAnchor(mesh.getScene(), rig.root);
      const close = Math.hypot(hit.pickedPoint!.x - anchor.x, hit.pickedPoint!.z - anchor.z) < 0.5;
      stroke.camera = animationCameraDirector(mesh.getScene(), playerId).play({
        owner: 'hand-work',
        priority: 20,
        blocksActions: false,
        maxDurationMs: 1800,
        blendInMs: 0,
        blendOutMs: 100,
        sample: (context) =>
          handWorkCamera(
            context,
            WorldManager.toEngine(stroke.target),
            stroke.appliedSample?.work ?? 0,
            close
          ),
      });
    }
  });
}

// Solve rotations in the node's local frame. The GLB has a mirrored,
// centimetre-scaled parent, so a world quaternion copy would invert twist.
function aim(node: TransformNode, from: Vector3, to: Vector3) {
  const inverse = Matrix.Invert(node.computeWorldMatrix(true));
  const local = (v: Vector3) => Vector3.TransformNormal(v, inverse).normalize();
  const q = Quaternion.Identity();
  Quaternion.FromUnitVectorsToRef(local(from), local(to), q);
  node.rotationQuaternion!.multiplyInPlace(q).normalize();
}

const pos = (node: TransformNode) => node.computeWorldMatrix(true).getTranslation();
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const planar = (v: Vector3, normal: Vector3) =>
  v.subtract(normal.scale(Vector3.Dot(v, normal))).normalize();

// Both closed palms are modelled along the bind Z axis. The right wrist also
// carries the head, so its knuckle direction determines the cutting edge.
function fittedArm(skeleton: Skeleton, name: 'Left' | 'Right') {
  const sign = name === 'Right' ? 1 : -1;
  const bone = (suffix: string) =>
    skeleton.bones.find((b) => b.name.endsWith(':' + name + suffix))!;
  const shoulder = bone('Arm').getTransformNode()!;
  const elbow = bone('ForeArm').getTransformNode()!;
  const hand = bone('Hand').getTransformNode()!;
  const bind = bone('Hand').getAbsoluteInverseBindMatrix();
  const grip = new Vector3(-sign * 0.712, 1.335, -0.014);
  const offset = grip.subtract(Matrix.Invert(bind).getTranslation());
  const skin = () => bind.multiply(hand.computeWorldMatrix(true));
  // The loader mirrors X. Recover the handedness of the fitted bind frame
  // so the palm offset includes even the small Y and Z wrist displacements.
  const parity = Math.sign(skin().determinant());
  const fromWrist = (axis: Vector3, radial: Vector3) =>
    radial
      .scale(-sign * offset.x)
      .add(Vector3.Cross(axis, radial).scale(-sign * parity * offset.y))
      .add(axis.scale(offset.z));
  const point = (local: Vector3) => Vector3.TransformCoordinates(local, skin());
  function measure() {
    const a = pos(shoulder),
      b = pos(elbow),
      c = pos(hand);
    const upper = Vector3.Distance(a, b),
      lower = Vector3.Distance(b, c);
    const max = upper + lower - 0.003;
    function solve(
      target: Vector3,
      axis: Vector3,
      radial: Vector3,
      side: Vector3,
      forward: Vector3
    ) {
      const arm = target.subtract(a);
      const r = clamp(arm.length(), Math.abs(upper - lower) + 0.002, max);
      arm.normalize();
      const mid = (upper * upper + r * r - lower * lower) / (2 * r);
      const pole = side
        .scale(sign * 1.75)
        .subtract(up.scale(0.52))
        .add(forward.scale(1.5));
      const joint = a
        .add(arm.scale(mid))
        .add(planar(pole, arm).scale(Math.sqrt(Math.max(0, upper * upper - mid * mid))));
      aim(shoulder, b.subtract(a), joint.subtract(a));
      aim(elbow, pos(hand).subtract(pos(elbow)), target.subtract(pos(elbow)));
      aim(hand, Vector3.TransformNormal(new Vector3(0, 0, 1), skin()), axis);
      aim(hand, Vector3.TransformNormal(new Vector3(-sign, 0, 0), skin()), radial);
    }
    return { a, max, solve };
  }
  return { shoulder, measure, point, fromWrist };
}

// Save each boot's current IK contact before lowering the chassis. Flex the
// knee toward the toes and counter-rotate the ankle to preserve sole pitch.
function plantedLeg(skeleton: Skeleton, side: string) {
  const joint = (name: string) =>
    skeleton.bones.find((b) => b.name.endsWith(':' + side + name))!.getTransformNode()!;
  const hip = joint('UpLeg'),
    knee = joint('Leg'),
    ankle = joint('Foot');
  return (drop: number, forward: Vector3, translation?: Vector3) => {
    const a = pos(hip),
      b = pos(knee),
      c = pos(ankle);
    const upper = Vector3.Distance(a, b),
      lower = Vector3.Distance(b, c);
    const target = c.add(up.scale(drop));
    if (translation) target.subtractInPlace(translation);
    const line = target.subtract(a);
    const distance = line.length();
    if (distance < 0.1 || distance >= upper + lower) return;
    line.normalize();
    const along = (upper * upper + distance * distance - lower * lower) / (2 * distance);
    const bend = planar(forward, line).scale(Math.sqrt(Math.max(0, upper * upper - along * along)));
    const mid = a.add(line.scale(along)).add(bend);
    const thighShin = () => hip.rotationQuaternion!.multiply(knee.rotationQuaternion!);
    const foot = thighShin().multiply(ankle.rotationQuaternion!);
    aim(hip, b.subtract(a), mid.subtract(a));
    aim(knee, pos(ankle).subtract(pos(knee)), target.subtract(pos(knee)));
    ankle.rotationQuaternion = thighShin().conjugate().multiply(foot).normalize();
  };
}

export function mountToolMotion(root: AbstractMesh, skeleton: Skeleton) {
  const scene = root.getScene();
  const rig: { root: AbstractMesh; stroke?: Stroke } = { root };
  rigs.set(scene, rig);
  const bone = (name: string) => skeleton.bones.find((b) => b.name.endsWith(':' + name))!;
  const sternum = bone('Spine2');
  const chestNode = sternum.getTransformNode();
  if (!chestNode) throw Error('Missing Terr-A chest transform');
  const spine = bone('Spine').getTransformNode()!;
  const right = fittedArm(skeleton, 'Right');
  const left = fittedArm(skeleton, 'Left');
  const legs = [plantedLeg(skeleton, 'Left'), plantedLeg(skeleton, 'Right')];
  const head = bone('Head').getTransformNode()!;
  const fingers = ['Left', 'Right'].flatMap((side) =>
    ['Index', 'Middle', 'Ring', 'Pinky'].map((finger) =>
      [1, 2, 3].map((joint) => bone(side + 'Hand' + finger + joint).getTransformNode()!)
    )
  );
  const sliders = ['RightHandIndex1', 'RightHandRing1'].map((name, index) => {
    const joint = bone(name);
    const node = joint.getTransformNode()!;
    const rest = joint.getBindMatrix();
    const axis = Vector3.TransformNormal(
      new Vector3(0, 0, index ? 0.5 : 1),
      joint.getParent()!.getAbsoluteInverseBindMatrix()
    );
    return (amount: number) => {
      node.position.copyFrom(rest.getTranslation()).addInPlace(axis.scale(amount));
      node.rotationQuaternion!.copyFrom(Quaternion.FromRotationMatrix(rest.getRotationMatrix()));
    };
  });
  const setLength = (extension: number) => sliders.forEach((set) => set(extension));
  const cancel = () => {
    rig.stroke?.resolve(false);
    rig.stroke = undefined;
  };
  root.onDisposeObservable.addOnce(() => {
    cancel();
    if (rigs.get(scene) === rig) rigs.delete(scene);
  });
  function gather(stroke: Stroke, now: number) {
    const locomotionOrigin = root.position.clone();
    if (stroke.mesh.isDisposed() && stroke.impact === undefined) return cancel();
    const origin = WorldManager.getTerrainOrigin();
    if (
      WorldManager.terrainChart !== stroke.chart ||
      origin.x !== stroke.terrainOrigin.x ||
      origin.z !== stroke.terrainOrigin.z ||
      (stroke.impact === undefined &&
        Vector3.Distance(root.position, WorldManager.toEngine(stroke.origin)) >
          collectionMotion.cancelTravelM)
    )
      return cancel();
    const sample = sampleActionMotion(
      stroke.action,
      now - stroke.start,
      stroke.impact === undefined ? undefined : now - stroke.impact
    );
    if (sample.phase === 'complete') return cancel();
    const target = WorldManager.toEngine(stroke.target);
    // Once accepted, lift the hands with the moving body while the overlay fades.
    // The collision body keeps walking; recovery must not snap off at 32 cm.
    if (stroke.recoveryOrigin) target.addInPlace(locomotionOrigin.subtract(stroke.recoveryOrigin));
    // Use actual native/CSG support, not the unexcavated heightfield above a cave.
    const floor = pickWorldRay(
      scene,
      new Ray(target.add(up.scale(0.12)), Vector3.Down(), 2),
      (mesh) =>
        !!(mesh.metadata?.isTerrainChunk || mesh.metadata?.volumetricTerrain) &&
        mesh.isEnabled() &&
        mesh.isVisible
    );
    if (floor?.pickedPoint) target.y = Math.max(target.y, floor.pickedPoint.y + groundPalmHeight);
    const groundNormal = floor?.getNormal(true) ?? up;
    target.addInPlace(groundNormal.scale(collectionMotion.palmPaddingM));
    const across = planar(pos(right.shoulder).subtract(pos(left.shoulder)), up);
    const baseForward = Vector3.Cross(across, up);
    const toward = planar(target.subtract(root.position), up);
    const forward = toward.lengthSquared() > 0.5 ? toward : baseForward;
    const side = Vector3.Cross(up, forward).normalize();
    const load = sample.load;
    const height = target.y - root.position.y;
    const distance = Math.hypot(target.x - root.position.x, target.z - root.position.z);
    // A close, low target needs a squat behind the eye, rather than the long
    // forward fold used at arm's reach. Blend it away before normal reach.
    const near = (1 - easeMotion((distance - 0.3) / 0.3)) * easeMotion((0.55 - height) / 0.3);
    const extraDrop = collectionMotion.nearExtraDropM * near;
    // A backward squat occupies higher support when the surface falls away
    // ahead. Reserve that rise under the rear chassis instead of sinking it.
    const supportLift =
      near *
      collectionMotion.nearSupportSpanM *
      clamp(Vector3.Dot(groundNormal, forward) / Math.max(0.5, groundNormal.y), 0, 0.4);
    const drop =
      load *
      Math.max(
        0,
        clamp((0.83 - height) * 0.8 + extraDrop, 0, collectionMotion.maxDropM + extraDrop) -
          supportLift
      );
    // Beyond the original comfortable envelope, carry the chassis toward the
    // hands instead of asking the arm to stretch. Boot IK cancels this visual
    // translation; collision and the camera mount remain at their normal origin.
    const extendedShift = clamp(
      distance - collectionMotion.extendedShiftStartM,
      0,
      collectionMotion.maxExtendedShiftM
    );
    const shift = forward.scale(
      (collectionMotion.weightShiftM +
        extendedShift +
        near * (collectionMotion.nearShiftM - collectionMotion.weightShiftM)) *
        load
    );
    for (const flex of legs) flex(drop, forward, shift);
    root.position.addInPlace(shift);
    root.position.y -= drop;
    // Establish the target-facing shoulder frame before bending. A diagonal
    // target must turn the torso, rather than becoming an asymmetric side bend.
    const turn =
      Math.atan2(Vector3.Dot(forward, across), Vector3.Dot(forward, baseForward)) * sample.work;
    aim(spine, across, across.scale(Math.cos(turn)).subtract(baseForward.scale(Math.sin(turn))));
    const farBend = clamp(1.5 - height * 0.75, 0.12, 1.5);
    const bend = load * (farBend + near * (collectionMotion.nearBendRad - farBend));
    const normal = up
      .scale(Math.cos(bend))
      .add(forward.scale(Math.sin(bend)))
      .normalize();
    aim(spine, pos(head).subtract(pos(spine)).normalize(), normal);
    aim(head, normal, Vector3.Lerp(normal, up, 0.42 * sample.work).normalize());
    for (const arm of [right, left]) {
      const collar = arm.shoulder.parent as TransformNode;
      const axis = pos(arm.shoulder).subtract(pos(collar));
      // Depress the shoulder for the low squat instead of sinking the rigid
      // pelvis farther into support. Bone lengths and palm contact stay fixed.
      aim(
        collar,
        axis,
        axis
          .add(forward.scale(0.12 * load))
          .subtract(up.scale((0.025 + collectionMotion.nearCollarDropM * near) * load))
      );
    }
    const scoop = stroke.action === 'Scoop';
    const rear = right.measure(),
      lead = left.measure();
    const center = Vector3.Center(rear.a, lead.a);
    const ready = center.add(forward.scale(0.23)).subtract(up.scale(0.3));
    const lift = sample.release * (1 - sample.release) * 0.8;
    const axis = planar(forward, groundNormal);
    const radial = Vector3.Cross(groundNormal, axis).normalize();
    const contact = target.add(radial.scale(scoop ? 0.085 : 0)).add(up.scale(lift));
    const palm = Vector3.Lerp(ready, contact, sample.load);
    const rightPalm = radial.negate();
    const fitNearWrist = (arm: typeof right, wrist: Vector3) => {
      let measured = arm.measure();
      if (near > 0) {
        const excess = Vector3.Distance(measured.a, wrist) - measured.max + 0.015;
        if (excess > 0) {
          const collar = arm.shoulder.parent as TransformNode;
          const socket = pos(arm.shoulder).subtract(pos(collar));
          // Rotate the real collar only when the wrist lies beyond the fitted
          // arm, with a bounded allowance for changing terrain/idle support.
          aim(
            collar,
            socket,
            socket.subtract(up.scale(Math.min(0.08, excess * 1.5) * near * load))
          );
          measured = arm.measure();
        }
      }
      return measured;
    };
    const wrist = palm.subtract(right.fromWrist(axis, rightPalm));
    const fittedRear = fitNearWrist(right, wrist);
    fittedRear.solve(wrist, axis, rightPalm, side, forward);
    const support = scoop
      ? Vector3.Lerp(ready, target.subtract(radial.scale(0.085)).add(up.scale(lift)), sample.load)
      : root.position.add(side.scale(-0.26)).add(forward.scale(0.25)).add(up.scale(0.85));
    if (!scoop) {
      const braceFloor = pickWorldRay(
        scene,
        new Ray(support.add(up.scale(0.12)), Vector3.Down(), 2),
        (mesh) =>
          !!(mesh.metadata?.isTerrainChunk || mesh.metadata?.volumetricTerrain) &&
          mesh.isEnabled() &&
          mesh.isVisible
      );
      if (braceFloor?.pickedPoint) support.y = Math.max(support.y, braceFloor.pickedPoint.y + 0.2);
    }
    const supportWrist = support.subtract(left.fromWrist(axis, radial));
    fitNearWrist(left, supportWrist).solve(supportWrist, axis, radial, side, forward);
    const profile = actionMotions[stroke.action];
    const curl =
      easeMotion((now - stroke.start - profile.contact * 0.7) / (profile.contact * 0.3)) *
      (1 - sample.release);
    const cup = groundNormal.scale(scoop ? 1 : -1);
    for (const chain of fingers)
      for (let index = 0; index < chain.length; index++) {
        const node = chain[index];
        const line =
          index < 2
            ? pos(chain[index + 1]).subtract(pos(node))
            : pos(node).subtract(pos(chain[index - 1]));
        aim(node, line, Vector3.Lerp(line.normalize(), cup, curl * 0.5).normalize());
      }
    stroke.appliedSample = sample;
    const actual = right.point(new Vector3(-0.712, 1.335, -0.014));
    stroke.appliedContact = {
      baseRoot: locomotionOrigin.asArray(),
      shoulder: fittedRear.a.asArray(),
      armMaxM: fittedRear.max,
      wristDistanceM: Vector3.Distance(fittedRear.a, wrist),
      root: root.position.asArray(),
      palm: actual.asArray(),
      target: contact.asArray(),
      normal: groundNormal.asArray(),
      errorM: Vector3.Distance(actual, contact),
    };
    if (sample.contactDue && stroke.impact === undefined) {
      if (Vector3.Distance(actual, contact) > collectionMotion.contactToleranceM) return cancel();
      stroke.impact = now;
      stroke.recoveryOrigin = locomotionOrigin;
      scene.onAfterRenderObservable.addOnce(() => {
        if (rig.stroke === stroke && !stroke.mesh.isDisposed()) stroke.resolve(true);
      });
    }
  }
  return (item?: string, interrupted = false, settling = false) => {
    const wielded = item === 'pickaxe' || item === 'shovel' || item === 'auger';
    if (rig.stroke && isCollectionMotion(rig.stroke.action)) {
      if (item || interrupted || settling) return cancel();
      return gather(rig.stroke, performance.now());
    }
    if (interrupted || !wielded) {
      if (wielded) setLength(-0.41);
      return cancel();
    }
    const pick = item === 'pickaxe';
    const now = performance.now();
    let s = rig.stroke;
    if (
      s &&
      ((settling && !s.impact) ||
        pick !== (s.action === 'Pick') ||
        (!s.impact && s.mesh.isDisposed()) ||
        (s.impact && now - s.impact >= 280))
    ) {
      cancel();
      s = undefined;
    }
    const point = s && WorldManager.toEngine(s.target);
    if (point && s?.impact && !pick) {
      const surface = window.terrainManager?.sampleHeightAtEngine(point.x, point.z);
      if (surface) point.y = Math.max(point.y, surface.y);
    }
    const elapsed = s ? now - s.start : 0;
    const sampled = sampleActionMotion(
      s?.action ?? (pick ? 'Pick' : 'Dig'),
      elapsed,
      s?.impact === undefined ? undefined : now - s.impact
    );
    const { drive, release, work, load } = sampled;
    const impactTime = actionMotions[s?.action ?? (pick ? 'Pick' : 'Dig')].contact;
    const level = s?.action === 'Smooth' || s?.action === 'Flatten';

    // Keep the gait's boot contacts. Turn the shoulder line into the stroke,
    // lean farther downhill and bank across the grade between the two boots.
    const lateral = planar(pos(right.shoulder).subtract(pos(left.shoulder)), up);
    const facing = Vector3.Cross(lateral, up);
    const toward = point ? planar(point.subtract(root.position), up) : facing;
    const yaw = Math.atan2(Vector3.Dot(toward, lateral), Vector3.Dot(toward, facing)) * work;
    const forward = facing.scale(Math.cos(yaw)).add(lateral.scale(Math.sin(yaw)));
    const side = Vector3.Cross(up, forward).normalize();
    if (point) {
      const height = (k: number) => {
        const p = root.position.add(side.scale(k));
        return window.terrainManager?.sampleHeightAtEngine(p.x, p.z)?.y ?? p.y;
      };
      const bank = clamp(height(0.25) - height(-0.25), -0.18, 0.18);
      const slope = point.y - root.position.y;
      const pitch = clamp((pick ? 0.87 : 0.97) - slope * 0.8, 0.13, 1.14);
      if (load > 0 && !settling) {
        // The collision body resets root each frame. Offset the visual pose
        // only, using less compression when the terrain rises to meet the blade.
        const drop =
          load * clamp((level ? 0.034 : pick ? 0.055 : 0.073) - slope * 0.09, 0.02, 0.102);
        for (const flex of legs) flex(drop, facing);
        root.position.y -= drop;
      }
      const bend = load * pitch - (work - load) * (pick ? 0.14 : -0.1);
      const line = up
        .scale(Math.cos(bend))
        .add(forward.scale(Math.sin(bend)))
        .subtract(side.scale(bank * load))
        .normalize();
      const back = pos(head).subtract(pos(spine)).normalize();
      const normal = Vector3.Lerp(back, up, work).normalize().add(line.subtract(up)).normalize();
      aim(spine, back, normal);
      const twist = (work - load) * 0.24 - load * 0.31;
      const across = side.add(forward.scale(twist));
      aim(
        spine,
        planar(pos(right.shoulder).subtract(pos(left.shoulder)), normal),
        planar(across, normal)
      );
      aim(head, normal, Vector3.Lerp(normal, up, 0.58 * work));
    }
    const chestAxis = Vector3.TransformNormal(
      Vector3.Forward(),
      sternum.getAbsoluteInverseBindMatrix().multiply(chestNode.computeWorldMatrix(true))
    ).normalize();
    // Swing the clavicles around the chest before measuring arm reach.
    for (const arm of [right, left]) {
      const collar = arm.shoulder.parent as TransformNode;
      const axis = pos(arm.shoulder).subtract(pos(collar));
      aim(collar, axis, axis.add(chestAxis.scale(0.104 + 0.06 * work)));
    }
    const rear = right.measure(),
      lead = left.measure();
    const center = Vector3.Center(rear.a, lead.a);
    const span = Vector3.Distance(rear.a, lead.a);
    const gap = clamp(0.22 + (span - 0.5) * 0.24, 0.208, 0.285) - load * (pick ? 0.064 : 0.059);
    const place = (x: number, y: number, z: number) =>
      center.add(side.scale(x)).add(up.scale(y)).add(forward.scale(z));
    const ready = place(gap * 0.49, -0.235, settling ? 0.223 : 0.29);
    const raised = pick ? place(0.11, 0.087, 0.36) : place(0.114, level ? -0.19 : -0.125, 0.304);
    const contact = place(0.035, -0.15, 0.31);
    if (point) {
      const reach = point.subtract(contact);
      // The head must have enough room to retract on high, close targets.
      if (reach.length() < 0.68) contact.copyFrom(point.subtract(reach.normalize().scale(0.68)));
    }
    const rearGrip = Vector3.Lerp(ready, Vector3.Lerp(raised, contact, drive), work);
    if (!pick) rearGrip.subtractInPlace(forward.scale(0.022 * Math.sin(Math.PI * release)));
    // Carry across the chest so the blade clears a wall even during the landing brace.
    const carry = side
      .scale(-0.92)
      .add(forward.scale(settling ? 0.07 : 0.22))
      .add(up.scale(0.32))
      .normalize();
    const windup = forward
      .scale(pick ? 0.035 : 0.55)
      .subtract(side.scale(pick ? 0.33 : 0.84))
      .add(up.scale(pick ? 1 : level ? -0.39 : 0.22))
      .normalize();
    const axial = pick ? 0.903 : 1.021;
    const edge = pick ? 0.23 : 0;

    // A shared shaft, not two independent wrist animations. Project its rear
    // grip into the intersection of both reach volumes. Recompute pitch and
    // sleeve travel after each adjustment to preserve the selected impact.
    function handle() {
      const delta = point ? point.subtract(rearGrip) : forward;
      const distance = delta.length();
      const along = Math.sqrt(Math.max(0.001, distance * distance - edge * edge));
      const direction = delta.normalize();
      const down = Vector3.Cross(side, direction).normalize();
      const strikeAxis = direction.scale(along).subtract(down.scale(edge)).normalize();
      const extension = clamp(along - axial, -0.41, 0.59);
      const axis = Vector3.Lerp(
        carry,
        Vector3.SlerpToRef(windup, strikeAxis, drive, Vector3.Zero()),
        work
      ).normalize();
      const blade = Vector3.Cross(side, axis).normalize();
      const palm = planar(side, axis).add(blade.scale(0.32)).normalize();
      const backWrist = rearGrip.subtract(right.fromWrist(axis, blade));
      const frontWrist = rearGrip.add(axis.scale(gap)).subtract(left.fromWrist(axis, palm));
      return { axis, blade, palm, backWrist, frontWrist, extension, distance };
    }
    let h = handle();
    for (let i = 0; i < 12; i++) {
      const r = h.backWrist.subtract(rear.a),
        l = h.frontWrist.subtract(lead.a);
      const dr = r.length() - rear.max,
        dl = l.length() - lead.max;
      const excess = h.distance - Math.hypot(axial + 0.59, edge);
      if (point && load === 1 && excess > 0.0005) {
        rearGrip.addInPlace(point.subtract(rearGrip).normalize().scale(excess));
      } else if (Math.max(dr, dl) > 0.0005) {
        rearGrip.subtractInPlace(dr > dl ? r.normalize().scale(dr) : l.normalize().scale(dl));
      } else break;
      h = handle();
    }
    const travel = -0.41 + work * (0.44 + drive * (h.extension - 0.03));
    setLength(travel);
    rear.solve(h.backWrist, h.axis, h.blade, side, forward);
    lead.solve(h.frontWrist, h.axis, h.palm, side, forward);
    if (s && point && !s.impact && elapsed >= impactTime) {
      const tip = new Vector3(pick ? -0.942 : -0.712, 1.335, axial - 0.014 + travel);
      if (Vector3.Distance(right.point(tip), point) > 0.025) return cancel();
      s.impact = now;
      const stroke = s;
      scene.onAfterRenderObservable.addOnce(() => {
        if (rig.stroke === stroke && !stroke.mesh.isDisposed()) stroke.resolve(true);
      });
    }
  };
}
