import { tracks } from './ActivityTracks';
import { Matrix, Quaternion, TransformNode, Vector3 } from '@babylonjs/core';
import { smooth, type CrewPose } from './CrewRoute';

const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
const position = (n: TransformNode) => n.computeWorldMatrix(true).getTranslation();
const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

// The pole picks the bending plane. Project unreachable targets onto the
// chain's reach sphere rather than stretching skinned geometry.
export function bendPoint(start: Vector3, goal: Vector3, pole: Vector3, a: number, b: number) {
  const axis = goal.subtract(start);
  const d = clamp(axis.length(), Math.abs(a - b) + 0.0001, a + b - 0.0001);
  if (axis.lengthSquared() < 1e-9) axis.set(0, -1, 0);
  axis.normalize();
  const bend = pole.subtract(axis.scale(Vector3.Dot(pole, axis)));
  if (bend.lengthSquared() < 1e-8)
    Vector3.CrossToRef(axis, Math.abs(axis.x) < 0.8 ? Vector3.Right() : Vector3.Up(), bend);
  const along = (a * a - b * b + d * d) / (2 * d);
  return start
    .add(axis.scale(along))
    .add(bend.normalize().scale(Math.sqrt(Math.max(0, a * a - along * along))));
}
function aim(node: TransformNode, child: TransformNode, target: Vector3, weight: number) {
  // Transform both vectors into the same joint space. This handles glTF's
  // handedness conversion and avoids assuming a particular bind axis.
  const inverse = Matrix.Invert(node.computeWorldMatrix(true));
  const local = Vector3.TransformCoordinates(target, inverse);
  if (local.lengthSquared() < 1e-9 || !node.rotationQuaternion) return;
  const change = Quaternion.Identity();
  Quaternion.FromUnitVectorsToRef(child.position.normalizeToNew(), local.normalize(), change);
  const q = node.rotationQuaternion;
  Quaternion.SlerpToRef(q, q.multiply(change), weight, q);
}
export function solveChain(
  upper: TransformNode,
  lower: TransformNode,
  end: TransformNode,
  target: Vector3,
  pole: Vector3,
  weight = 1
) {
  const a = position(upper),
    b = position(lower),
    c = position(end);
  const elbow = bendPoint(a, target, pole, Vector3.Distance(a, b), Vector3.Distance(b, c));
  aim(upper, lower, elbow, weight);
  aim(lower, end, target, weight);
}

export function crewMotion(
  root: TransformNode,
  bones: Map<string, TransformNode>,
  helmet?: TransformNode
) {
  const scene = root.getScene();
  const hips = bones.get('Hips'),
    head = bones.get('Head');
  const sides = ['Left', 'Right'].map((side, index) => ({
    sign: index === 0 ? -1 : 1,
    thigh: bones.get(side + 'UpLeg'),
    shin: bones.get(side + 'Leg'),
    boot: bones.get(side + 'Foot'),
    arm: bones.get(side + 'Arm'),
    forearm: bones.get(side + 'ForeArm'),
    hand: bones.get(side + 'Hand'),
    middle: bones.get(side + 'HandMiddle1'),
  }));
  if (!hips || !head) return;
  const original = new Map<TransformNode, Quaternion>();
  const baseScale = helmet?.scaling.clone();
  let originalHips: Vector3 | undefined;
  const reset = scene.onBeforeAnimationsObservable.add(() => {
    for (const [node, q] of original) node.rotationQuaternion?.copyFrom(q);
    original.clear();
    if (originalHips) hips.position.copyFrom(originalHips);
  });
  root.onDisposeObservable.addOnce(() => scene.onBeforeAnimationsObservable.remove(reset));
  function remember(node: TransformNode) {
    if (node.rotationQuaternion && !original.has(node))
      original.set(node, node.rotationQuaternion.clone());
  }
  return (speed: number, removal: number, route?: CrewPose) => {
    const p = root.position;
    const world = root.computeWorldMatrix(true);
    const point = (x: number, y: number, z: number) =>
      Vector3.TransformCoordinates(v(x, y, z), world);
    const dir = (x: number, y: number, z: number) => Vector3.TransformNormal(v(x, y, z), world);
    const activity = route?.activity ?? 0;
    const rest = route?.job === 'rest',
      lounge = route?.job === 'gather';
    const seat = rest || lounge ? activity : 0;
    const floor = route?.floor ?? 0;
    originalHips = hips.position.clone();
    const hipHeight = position(hips).y - p.y;
    // Keep the preview's hip height, foot spacing and swing phase. Only adapt
    // supporting boots to local relief, without pulling a lifted foot down.
    const contacts = sides.map(({ boot }) => {
      if (!boot) return;
      const ankle = position(boot);
      const ground =
        floor === 1 ? p.y : window.terrainManager?.sampleHeightAtEngine(ankle.x, ankle.z)?.y;
      const support = 1 - smooth((ankle.y - p.y - 0.09) / 0.07);
      const rise = ground == null ? 0 : clamp(ground - p.y, -0.12, 0.16) * (1 - floor) * support;
      return { ankle, rise, support };
    });
    const drop = Math.min(0, contacts[0]?.rise ?? 0, contacts[1]?.rise ?? 0);
    hips.position.y += seat * ((rest ? 0.66 : 0.59) - hipHeight) + (1 - seat) * drop;
    // Sample Kimodo in local joint space, then constrain contacts in world space.
    // The inward wave crosses the next seat. That occupant rests both hands on their lap.
    const wave = lounge && route.seatSide !== 1 && activity > 0;
    const name = activity
      ? wave
        ? 'wave'
        : rest || lounge
          ? 'sit'
          : route?.job === 'operate'
            ? 'console'
            : 'tend'
      : 'helmet';
    const envelope = activity || smooth(removal / 0.15) * (1 - smooth((removal - 0.76) / 0.24));
    if (envelope > 0) {
      const u = activity ? clamp(((route?.phase ?? 12) - 10) / 4, 0, 1) : removal;
      const frame = 39 * u,
        i = Math.floor(frame),
        j = Math.min(39, i + 1);
      for (const [key, samples] of Object.entries(tracks[name])) {
        const joint = bones.get(key),
          q = joint?.rotationQuaternion;
        if (!joint || !q) continue;
        remember(joint);
        const from = Quaternion.FromArray(samples, 4 * i).normalize(),
          to = Quaternion.FromArray(samples, 4 * j).normalize();
        const weight = key.startsWith('Right')
          ? 1
          : name === 'tend'
            ? 0.46
            : name === 'sit'
              ? 0.42
              : 0.8;
        Quaternion.SlerpToRef(q, Quaternion.Slerp(from, to, frame - i), weight * envelope, q);
      }
    }
    const crown = position(head);
    const grip = smooth(removal / 0.22) * (1 - smooth((removal - 0.79) / 0.21));
    const lift = smooth((removal - 0.22) / 0.23),
      forward = smooth((removal - 0.33) / 0.25);
    const lower = smooth((removal - 0.52) / 0.31),
      stow = smooth((removal - 0.72) / 0.23);
    const center = crown.add(dir(0, 0.092 + 0.174 * lift - 0.56 * lower, 0.255 * forward));
    if (helmet && baseScale) {
      helmet.setEnabled(removal < 0.95);
      helmet.setAbsolutePosition(center);
      helmet.scaling.copyFrom(baseScale).scaleInPlace(1 - 0.99 * stow);
      helmet.rotation.x = -0.29 * forward;
    }
    const approach =
      route && !rest && !lounge && route.job !== 'patrol'
        ? smooth((Math.min(route.phase, 24 - route.phase) - 8.45) / 0.56)
        : 0;
    const use = Math.max(activity, grip);
    for (const [i, chain] of sides.entries()) {
      const { sign, thigh, shin, boot, arm, forearm, hand, middle } = chain;
      const contact = contacts[i];
      if (
        thigh &&
        shin &&
        boot &&
        contact &&
        (seat || (contact.support && Math.abs(contact.rise - drop) > 0.002))
      ) {
        const goal = contact.ankle;
        goal.y += drop + (contact.rise - drop) * contact.support;
        if (seat) Vector3.LerpToRef(goal, point(sign * 0.115, 0.095, 0.432), seat, goal);
        remember(thigh);
        remember(shin);
        remember(boot);
        solveChain(thigh, shin, boot, goal, dir(0.075 * sign, 0, 1));
        const toe = bones.get((sign < 0 ? 'Left' : 'Right') + 'ToeBase');
        if (toe)
          aim(
            boot,
            toe,
            position(boot).add(dir(0, -0.042, 0.145)),
            0.92 * Math.max(seat, contact.support)
          );
      }
      if (!arm || !forearm || !hand) continue;
      // Leave the arms and wrists in the same phase as the legs during free travel.
      const outward = dir(sign, 0, 0).normalize();
      const swingGoal = position(hand);
      const width = Vector3.Dot(swingGoal.subtract(p), outward);
      // Give bulky gloves thigh clearance by opening the shoulder a few
      // degrees. Keep the clip's elbow bend, wrist angle and forward swing.
      if (width < 0.31) {
        remember(arm);
        const elbow = position(forearm);
        const shoulderY = position(arm).y;
        const reach = shoulderY - swingGoal.y;
        const offset = ((0.31 - width) * (shoulderY - elbow.y)) / Math.max(0.25, reach);
        aim(arm, forearm, elbow.add(outward.scale(offset)), 1);
      }
      if (!use && !approach) continue;
      // Standing mocap swings below the cushion on the way down. Crossfade
      // the lowering hand onto the lap while preserving the high wave.
      const control =
        Math.max(approach, smooth(use / 0.25)) *
        (wave && sign > 0 ? 1 - smooth((position(hand).y - p.y - 0.78) / 0.22) : 1);
      if (control === 0) continue;
      remember(arm);
      remember(forearm);
      const pulse = Math.sin((route?.phase ?? 0) * 5 + sign);
      const gardening = route?.job === 'tend';
      // Separate the wrist goal from palm orientation. Otherwise a folded
      // elbow points the fingers through the console, legs or pressure glass.
      swingGoal.addInPlace(
        outward.scale(Math.max(0, 0.286 + 0.036 * smooth(speed / 0.095) - width))
      );
      // Slow the forward arm swing before the final step into a worktop.
      if (approach) {
        const forward = dir(0, 0, 1);
        const reach = Vector3.Dot(swingGoal.subtract(p), forward);
        swingGoal.subtractInPlace(forward.scale(Math.max(0, reach - 0.075) * approach));
      }
      const target =
        !grip && !activity
          ? swingGoal
          : grip
            ? center.add(dir(sign * (0.205 - 0.066 * stow), -0.048, -0.06))
            : seat
              ? point(sign * 0.22, (lounge ? 0.77 : 0.815) + 0.013 * pulse, 0.24)
              : point(
                  sign * (0.15 + 0.046 * pulse),
                  gardening ? 1.142 + 0.093 * pulse : 1.127 + 0.015 * pulse,
                  gardening ? 0.42 : 0.32
                );
      const atDesk = activity && !seat;
      const goal = Vector3.Lerp(swingGoal, target, use);
      if (activity) goal.addInPlace(outward.scale(0.053 * Math.sin(Math.PI * activity)));
      if (atDesk) {
        const forward = dir(0, 0, 1).normalize();
        const reach = Vector3.Dot(target.subtract(swingGoal), forward);
        goal.addInPlace(forward.scale(reach * (smooth((activity - 0.56) / 0.44) - activity)));
        goal.y = swingGoal.y + (target.y - swingGoal.y) * smooth(activity / 0.52);
      }

      solveChain(arm, forearm, hand, goal, dir(sign * 0.82, -0.81, 0.18), control);
      if (middle) {
        remember(hand);
        const palm = grip
          ? dir(-sign * 0.01, 0.76, 0.82)
          : dir(-sign * 0.12, seat ? -0.1 : gardening ? -0.39 : -0.08, 1);
        const fingers = Vector3.Lerp(
          dir(sign * 0.14, -1, 0.12),
          palm,
          atDesk ? smooth(activity / 0.55) : use
        );
        aim(hand, middle, position(hand).add(fingers), control);
      }
    }
  };
}
