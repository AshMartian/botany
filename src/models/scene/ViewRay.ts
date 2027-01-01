import { Camera, Ray, Vector3, type Node } from '@babylonjs/core';

/** The visible local body never occludes an action, including later-added attachments. */
export function isPlayerViewMesh(mesh: Node, playerId: string | undefined): boolean {
  if (!playerId) return false;
  for (let node: Node | null = mesh; node; node = node.parent) {
    if (
      node.id === 'characterRoot_' + playerId ||
      node.id === 'playerHead_' + playerId ||
      node.id === 'playerFoot_' + playerId
    )
      return true;
  }
  return false;
}

/** Reticle aim is a camera-space direction, independent of CSS pixels and render scaling. */
export function centerViewRay(camera: Camera, length: number, result?: Ray): Ray {
  return camera.getForwardRayToRef(result ?? new Ray(Vector3.Zero(), Vector3.Forward()), length);
}
