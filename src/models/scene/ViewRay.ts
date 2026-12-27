import { Camera, Ray, Vector3 } from '@babylonjs/core';

/** Reticle aim is a camera-space direction, independent of CSS pixels and render scaling. */
export function centerViewRay(camera: Camera, length: number, result?: Ray): Ray {
  return camera.getForwardRayToRef(result ?? new Ray(Vector3.Zero(), Vector3.Forward()), length);
}
