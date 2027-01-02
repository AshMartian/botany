import type { AbstractMesh } from '@babylonjs/core';

/** resetLocalMatrix bakes into children. Keep the loader mirror on Body,
 * outside the armature, exactly as the local player expects. Reversing these
 * steps bakes the mirror into SKELET and inverts the remote skinned body. */
export function resetCharacterRig(root: AbstractMesh, body: AbstractMesh) {
  body.rotationQuaternion = null;
  body.resetLocalMatrix();
  root.rotationQuaternion = null;
  root.resetLocalMatrix();
}
