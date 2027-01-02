import { Quaternion, Vector3 } from '@babylonjs/core';
import type { AnimationCameraContext, AnimationCameraPose } from './AnimationCamera';

/** Frame hand contact without replacing the animated eye or changing player aim. */
export function handWorkCamera(
  context: AnimationCameraContext,
  target: Vector3,
  work: number,
  close: boolean
): AnimationCameraPose {
  const forward = new Vector3(Math.sin(context.yaw), 0, Math.cos(context.yaw));
  const actorRight = new Vector3(Math.cos(context.yaw), 0, -Math.sin(context.yaw));
  const position = context.eye.clone();
  // A normal reach can bring the animated eye very close to its target at
  // contact. Ease the same shoulder clearance in before portrait framing
  // crops the hands; a captured near-underfoot reach keeps full clearance.
  const proximity = Math.max(0, Math.min(1, (0.65 - Vector3.Distance(context.eye, target)) / 0.3));
  const clearance = close ? 1 : proximity * proximity * (3 - 2 * proximity);
  position
    .addInPlace(actorRight.scale(0.5 * clearance))
    .addInPlace(forward.scale(0.55 * clearance)).y += 0.2 * clearance;
  const direction = target.subtract(position).normalize();
  if (direction.lengthSquared() < 1e-8) direction.copyFrom(forward);
  let right = Vector3.Cross(Vector3.Up(), direction);
  if (right.lengthSquared() < 1e-8) right = actorRight;
  right.normalize();
  const up = Vector3.Cross(direction, right).normalize();
  right = Vector3.Cross(up, direction).normalize();
  const t = Math.max(0, Math.min(1, work));
  return {
    position,
    // Obstruction starts at the animated eye, never on the ground contact.
    // The look direction above still targets the captured working point.
    focus: context.eye.clone(),
    rotation: Quaternion.RotationQuaternionFromAxis(right, up, direction).normalize(),
    weight: t * t * (3 - 2 * t),
  };
}
