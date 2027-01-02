import { Quaternion, TransformNode, Vector3 } from '@babylonjs/core';
const clocks = new WeakMap<TransformNode, { time: number }>();
/** Reconstruct once at the saved location; subsequent motion consumes simulation time. */
export function poseTerrCBody(
  root: TransformNode,
  position: Vector3,
  rotation: Quaternion,
  clock: number,
  seconds: number,
  enabled: boolean,
  holding: boolean
) {
  const sample = clocks.get(root);
  const desired = rotation.clone().normalize();
  if (!sample || clock < sample.time) {
    root.position.copyFrom(position);
    root.rotationQuaternion = desired;
    clocks.set(root, { time: clock });
    root.computeWorldMatrix(true);
    return;
  }
  if (!enabled) {
    sample.time = clock;
    return;
  }
  const dt = Math.min(
    4,
    Math.max(0, Number.isFinite(seconds) ? seconds : 0),
    Math.max(0, clock - sample.time)
  );
  sample.time += dt;
  if (holding || dt === 0) return;
  const delta = position.subtract(root.position),
    distance = delta.length();
  const step = Math.min(distance * (1 - Math.exp(-8 * dt)), 2 * dt);
  if (distance > 1e-9) root.position.addInPlace(delta.scale(step / distance));
  const current = root.rotationQuaternion ?? Quaternion.FromEulerVector(root.rotation);
  const angle = 2 * Math.acos(Math.min(1, Math.abs(Quaternion.Dot(current, desired))));
  root.rotationQuaternion = Quaternion.Slerp(
    current,
    desired,
    Math.min(1, (1.5 * dt) / Math.max(0.001, angle))
  );
  root.computeWorldMatrix(true);
}
